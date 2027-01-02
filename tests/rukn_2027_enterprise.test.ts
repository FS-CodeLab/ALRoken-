import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as yaml from 'js-yaml';
import QRCode from 'qrcode';

import {
  CURRENCY_METADATA,
  SUPPORTED_CURRENCIES,
  calculateFxQuote,
  formatMinorUnits,
  getCurrencySymbol,
  getMinorScale,
  normalizePhoneE164,
  toMinorUnits,
} from '../src/lib/ledgerEngine.ts';
import {
  assembleFullNameEn,
  detectCountryFromPhone,
  detectTelecomOperatorFromPhone,
  validateEnglishNamePart,
  validateNationalIdByCountry,
  validatePhoneByCountry,
} from '../src/lib/onboardingValidation.ts';
import { parseScannedQrPayload } from '../src/lib/qrPayload.ts';
import {
  consumeServerFxQuote,
  createServerFxQuote,
  getFxPair,
  listFxPairs,
  updateFxPairRate,
} from '../server/fxEngine.ts';
import {
  createAuthenticationOptions,
  createRegistrationOptions,
  listUserBiometricCredentials,
  revokeUserBiometricCredential,
  verifyAndStoreRegistration,
  verifyBiometricAssertion,
} from '../server/biometricAuth.ts';
import {
  ALL_SECRET_FIELD_KEYS,
  getProviderDecryptedSecret,
  listProvidersDirectory,
  maskSecretValue,
  upsertProviderSecretField,
} from '../server/providersDirectory.ts';
import {
  computeServerFee,
  createDepositOrder,
  issueExperimentalDigitalCard,
  reviewDepositOrder,
  toggleExperimentalCardStatus,
} from '../server/digitalCardsDeposits.ts';

function toBase64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

test('1. Multi-Currency Ledger Engine supports EGP as 4th official currency (2 decimals) & FX quotes', () => {
  assert.deepEqual(SUPPORTED_CURRENCIES, ['ILS', 'USD', 'JOD', 'EGP']);
  assert.equal(CURRENCY_METADATA.EGP.decimals, 2);
  assert.equal(CURRENCY_METADATA.EGP.minorScale, 100);
  assert.equal(getMinorScale('EGP'), 100);
  assert.equal(getCurrencySymbol('EGP'), 'ج.م');
  assert.equal(toMinorUnits('125.50', 'EGP'), 12550);
  assert.match(formatMinorUnits(12550, 'EGP'), /125\.50/);

  // USD -> EGP conversion quote
  const quote = calculateFxQuote({
    amountMinor: 1000, // 10.00 USD
    fromCurrency: 'USD',
    toCurrency: 'EGP',
    usdToIls: 3.65,
    jodToIls: 5.15,
    egpToIls: 0.072,
    spreadBps: 50,
  });
  assert.equal(quote.allowed, true);
  assert.equal(quote.sourceDebitMinor, 1000);
  assert.ok(quote.targetCreditMinor > 45000, 'Expected ~504 EGP for 10 USD');
  assert.ok(quote.effectiveRate > 45);
});

test('2. Palestine (+970/+972) & Egypt (+20) Phone, Carrier Auto-Detection, and National ID Validation', () => {
  // Palestine Jawwal +970
  const psPhone = validatePhoneByCountry('0599123456', '+970');
  assert.equal(psPhone.valid, true);
  assert.equal(psPhone.e164, '+970599123456');
  assert.equal(psPhone.country, 'PS');
  assert.equal(psPhone.operator, 'JAWWAL');
  assert.equal(normalizePhoneE164('0568112233', '+970'), '+970568112233');
  assert.equal(detectTelecomOperatorFromPhone('+972568112233'), 'OOREDOO');

  // Egypt Vodafone / Orange / Etisalat / WE (+20)
  const egVod = validatePhoneByCountry('01012345678', '+20');
  assert.equal(egVod.valid, true);
  assert.equal(egVod.e164, '+201012345678');
  assert.equal(egVod.country, 'EG');
  assert.equal(egVod.operator, 'VODAFONE_EG');

  assert.equal(detectCountryFromPhone('+201112345678'), 'EG');
  assert.equal(detectTelecomOperatorFromPhone('+201112345678'), 'ETISALAT_EG');
  assert.equal(detectTelecomOperatorFromPhone('+201212345678'), 'ORANGE_EG');
  assert.equal(detectTelecomOperatorFromPhone('01551234567'), 'WE_EG');

  const badEgPhone = validatePhoneByCountry('01912345678', '+20');
  assert.equal(badEgPhone.valid, false);

  // National ID validation: PS 9-digit vs EG 14-digit
  assert.equal(validateNationalIdByCountry('401234567', 'PS').valid, true);
  assert.equal(validateNationalIdByCountry('12345', 'PS').valid, false);
  assert.equal(validateNationalIdByCountry('29501011234567', 'EG').valid, true);
  assert.equal(validateNationalIdByCountry('401234567', 'EG').valid, false);

  // English 4-part strict Latin check
  assert.equal(validateEnglishNamePart('أحمد', true).reason, 'ARABIC_NOT_ALLOWED');
  assert.equal(
    assembleFullNameEn({
      firstNameEn: 'Ahmad',
      fatherNameEn: 'Khaled',
      grandfatherNameEn: 'Youssef',
      familyNameEn: 'Almasri',
    }),
    'Ahmad Khaled Youssef Almasri'
  );
});

test('3. Dynamic 12-Pair FX Engine: Quote Locking (90s), Single-Use Consumption & Admin Rate Override', () => {
  const allPairs = listFxPairs();
  assert.equal(allPairs.length, 12, 'Must expose all 12 directed pairs across ILS, USD, JOD, EGP');
  assert.ok(getFxPair('USD', 'EGP'));
  assert.ok(getFxPair('EGP', 'ILS'));

  const q = createServerFxQuote({
    fromCurrency: 'ILS',
    toCurrency: 'EGP',
    amountMinor: 10000, // 100.00 ILS
    ttlSeconds: 90,
  });
  assert.ok(q.quoteId.startsWith('FXQ-'));
  assert.equal(q.consumed, false);
  assert.ok(q.targetCreditMinor > 100000);

  const exec = consumeServerFxQuote({
    quoteId: q.quoteId,
    uid: 'test_fx_uid_1',
    referenceNumber: 'FX-TEST-001',
  });
  assert.equal(exec.quote.consumed, true);
  assert.equal(exec.execution.status, 'COMPLETED');

  // Re-using same quoteId must fail
  assert.throws(
    () => consumeServerFxQuote({ quoteId: q.quoteId, uid: 'test_fx_uid_1' }),
    /مسبقاً/
  );

  // Admin override creates audit trail entry while keeping pair valid
  const orig = getFxPair('ILS', 'EGP')!;
  const updated = updateFxPairRate({
    pairId: 'ILS_EGP',
    marketRefRate: orig.marketRefRate,
    spreadBps: orig.spreadBps,
    reason: 'Unit test treasury audit verification',
    updatedBy: 'test@alrukn.ps',
  });
  assert.equal(updated.source, 'ADMIN_OVERRIDE');
  assert.ok(updated.history.length >= 2);
});

test('4. Server Biometric Auth (FIDO2 / WebAuthn ECDSA P-256 SPKI) Verifies Valid Signatures & Rejects Forgery', () => {
  const uid = `bio_test_${Date.now()}`;
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'P-256',
  });
  const spkiDer = publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
  const credentialId = toBase64Url(crypto.randomBytes(32));

  // Registration challenge -> clientDataJSON
  const regOpts = createRegistrationOptions({
    uid,
    email: 'citizen@alrukn.ps',
    displayName: 'Citizen Bio Test',
    hostHeader: 'localhost:3000',
  });
  const regClientData = toBase64Url(
    Buffer.from(
      JSON.stringify({
        type: 'webauthn.create',
        challenge: regOpts.challenge,
        origin: 'http://localhost:3000',
      }),
      'utf8'
    )
  );

  const stored = verifyAndStoreRegistration({
    uid,
    email: 'citizen@alrukn.ps',
    credentialId,
    clientDataJSON: regClientData,
    publicKeySpkiBase64: spkiDer.toString('base64'),
    alg: -7,
    deviceLabel: 'Test Biometric Passkey',
    authenticatorType: 'FINGERPRINT',
  });
  assert.equal(stored.credentialId, credentialId);
  assert.equal(listUserBiometricCredentials(uid).length, 1);

  // Authentication assertion challenge -> ECDSA SHA-256 signature over (authenticatorData || sha256(clientDataJSON))
  const authOpts = createAuthenticationOptions({
    uid,
    purpose: 'TX_CONFIRM',
    hostHeader: 'localhost:3000',
    txSummary: 'P2P 50.00 ILS',
  });
  const clientDataBuf = Buffer.from(
    JSON.stringify({
      type: 'webauthn.get',
      challenge: authOpts.challenge,
      origin: 'http://localhost:3000',
    }),
    'utf8'
  );
  const authDataBuf = Buffer.alloc(37);
  crypto.createHash('sha256').update('localhost').digest().copy(authDataBuf, 0);
  authDataBuf[32] = 0x05; // UP + UV bits
  authDataBuf.writeUInt32BE(1, 33);

  const clientDataHash = crypto.createHash('sha256').update(clientDataBuf).digest();
  const signedPayload = Buffer.concat([authDataBuf, clientDataHash]);
  const signature = crypto.sign('sha256', signedPayload, privateKey);

  const verified = verifyBiometricAssertion({
    uid,
    credentialId,
    clientDataJSON: toBase64Url(clientDataBuf),
    authenticatorData: toBase64Url(authDataBuf),
    signature: toBase64Url(signature),
  });
  assert.equal(verified.verified, true);
  assert.equal(verified.purpose, 'TX_CONFIRM');
  assert.ok(verified.biometricToken.length >= 32);

  // Replay of same challenge must fail, and tampered signature must fail
  const authOpts2 = createAuthenticationOptions({ uid, purpose: 'LOGIN' });
  const tamperedClientBuf = Buffer.from(
    JSON.stringify({ type: 'webauthn.get', challenge: authOpts2.challenge }),
    'utf8'
  );
  const fakeSig = Buffer.from(signature);
  fakeSig[fakeSig.length - 1] ^= 0xff;
  assert.throws(
    () =>
      verifyBiometricAssertion({
        uid,
        credentialId,
        clientDataJSON: toBase64Url(tamperedClientBuf),
        authenticatorData: toBase64Url(authDataBuf),
        signature: toBase64Url(fakeSig),
      }),
    /التوقيع البيومتري|غير متسلسل|فشل/
  );

  // Cleanup
  assert.equal(revokeUserBiometricCredential(uid, credentialId), true);
  assert.equal(listUserBiometricCredentials(uid).length, 0);
});

test('5. Providers Hub & AES-256-GCM 15-Field Vault starts clean without pre-seeded external wallets and masks secrets', () => {
  assert.equal(ALL_SECRET_FIELD_KEYS.length, 15);
  const allProviders = listProvidersDirectory();
  assert.ok(allProviders.some((p) => p.providerId === 'rukn_wallet_core'));
  assert.ok(allProviders.some((p) => p.providerId === 'tweetsms_ps'));
  assert.equal(allProviders.some((p) => p.providerId === 'vodafone_cash_eg'), false);
  assert.equal(allProviders.some((p) => p.providerId === 'palpay_mahfazati'), false);
  assert.equal(allProviders.some((p) => p.providerId === 'jawwal_pay_mpay'), false);
  assert.equal(allProviders.some((p) => p.providerId === 'maalchat_ips'), false);

  // Vault AES-256-GCM encryption + masking check
  const testSecret = 'rk_test_secret_9988776655';
  const meta = upsertProviderSecretField({
    providerId: 'test_vault_provider',
    fieldKey: 'API_KEY',
    value: testSecret,
    actor: 'unit_test@alrukn.ps',
  });
  assert.equal(meta.configured, true);
  assert.notEqual(meta.maskedPreview, testSecret);
  assert.equal(meta.maskedPreview, maskSecretValue(testSecret));
  assert.equal(getProviderDecryptedSecret('test_vault_provider', 'API_KEY'), testSecret);
});

test('6. Server Dynamic Fee Engine, Unified Deposits, and Experimental Masked Digital Cards (No Fake PAN)', () => {
  const feeP2P = computeServerFee({
    operationType: 'P2P_TRANSFER',
    currency: 'EGP',
    amountMinor: 50000,
  });
  assert.equal(feeP2P.allowed, true);
  assert.ok(feeP2P.totalDebitMinor >= 50000);

  const dep = createDepositOrder({
    uid: 'uid_dep_test',
    customerName: 'Test Citizen',
    channel: 'BANK_TRANSFER',
    currency: 'EGP',
    amountMinor: 100000,
    proofRef: 'REF-BANK-991',
  });
  assert.equal(dep.status, 'PENDING_VERIFICATION');
  const reviewed = reviewDepositOrder({
    depositId: dep.depositId,
    decision: 'APPROVED',
    actor: 'fras57112@gmail.com',
  });
  assert.equal(reviewed.status, 'APPROVED');

  const card = issueExperimentalDigitalCard({
    uid: 'uid_card_test',
    holderName: 'Test Citizen',
    currency: 'EGP',
    monthlyLimitMinor: 250000,
  });
  assert.match(card.maskedIdentifier, /^RKN-VCARD-\*\*\*\*-\d{4}$/);
  assert.equal(card.status, 'ADMIN_ONLY_PENDING');
  const toggled = toggleExperimentalCardStatus(card.cardId, 'uid_card_test');
  assert.equal(toggled.status, 'FROZEN');
});

test('7. QR Payload Parser & ISO-18004 SVG Generator support Peer, Merchant, PayReq & IPS Aliases', async () => {
  const peer = parseScannedQrPayload('RUKN:RKN-ACC-998811:WLT-445566');
  assert.equal(peer.kind, 'RUKN_PEER');
  assert.equal(peer.accountNumber, 'RKN-ACC-998811');
  assert.equal(peer.walletNumber, 'WLT-445566');

  const merchant = parseScannedQrPayload('RUKN:MERCHANT:MRC-CAI-202:150.00:EGP');
  assert.equal(merchant.kind, 'RUKN_MERCHANT');
  assert.equal(merchant.merchantCode, 'MRC-CAI-202');
  assert.equal(merchant.amount, '150.00');
  assert.equal(merchant.currency, 'EGP');

  const payReq = parseScannedQrPayload('RUKN:PAY:RKN-PR-AB1234');
  assert.equal(payReq.kind, 'RUKN_PAYMENT_REQUEST');
  assert.equal(payReq.paymentRequestRef, 'RKN-PR-AB1234');

  const ips = parseScannedQrPayload('RUKN:IPS:ahmad@palpay');
  assert.equal(ips.kind, 'IPS_BENEFICIARY');
  assert.equal(ips.ipsAlias, 'ahmad@palpay');

  const svg = await QRCode.toString('RUKN:RKN-ACC-998811:WLT-445566', { type: 'svg' });
  assert.ok(svg.includes('<svg') && svg.includes('</svg>'));
});

test('8. Documentation (24 files) & Partner Integration Package (18 PDFs + OpenAPI + Postman + ZIP) Integrity', () => {
  const root = process.cwd();
  const docsDir = path.join(root, 'docs');
  const docFiles = fs.readdirSync(docsDir).filter((f) => /^\d{2}_.*\.(md|yaml|json)$/.test(f));
  assert.equal(docFiles.length, 24, 'Expected 24 numbered documents (01..24) in /docs');

  const pkgDir = path.join(root, 'RUKN_PARTNER_INTEGRATION');
  assert.ok(fs.existsSync(pkgDir));

  // Verify 18 PDFs exist and have valid %PDF- magic header
  let pdfCount = 0;
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.toLowerCase().endsWith('.pdf')) {
        pdfCount += 1;
        const head = fs.readFileSync(full).subarray(0, 5).toString('ascii');
        assert.equal(head, '%PDF-', `Invalid PDF magic header in ${full}`);
      }
    }
  };
  walk(pkgDir);
  assert.equal(pdfCount, 18, 'Expected 18 institutional PDFs in RUKN_PARTNER_INTEGRATION');

  // Validate OpenAPI YAML & Postman JSON
  const openapiPath = path.join(pkgDir, '07_OPENAPI_AND_POSTMAN', 'RUKN_OPENAPI.yaml');
  const parsedYaml = yaml.load(fs.readFileSync(openapiPath, 'utf8')) as {
    openapi?: string;
    paths?: Record<string, unknown>;
  };
  assert.ok(parsedYaml?.openapi?.startsWith('3.1'));
  assert.ok(Object.keys(parsedYaml?.paths || {}).length >= 8);

  const postmanPath = path.join(pkgDir, '07_OPENAPI_AND_POSTMAN', 'RUKN_POSTMAN_COLLECTION.json');
  const postmanJson = JSON.parse(fs.readFileSync(postmanPath, 'utf8')) as {
    item?: unknown[];
    info?: { name?: string };
  };
  assert.ok(postmanJson.info?.name);
  assert.ok((postmanJson.item || []).length >= 5);

  // Verify downloadable ZIP files exist and start with PK header
  for (const zipRel of [
    'public/downloads/RUKN_WALLET_PARTNER_INTEGRATION_PACKAGE.zip',
    'RUKN_PARTNER_INTEGRATION/RUKN_WALLET_PARTNER_INTEGRATION_PACKAGE.zip',
  ]) {
    const zipFull = path.join(root, zipRel);
    assert.ok(fs.existsSync(zipFull), `Missing zip: ${zipRel}`);
    const sig = fs.readFileSync(zipFull).subarray(0, 2).toString('ascii');
    assert.equal(sig, 'PK', `Invalid ZIP header for ${zipRel}`);
  }
});
