import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { sha256 } from '@noble/hashes/sha2.js';
import { base58check } from '@scure/base';
import { HDKey } from '@scure/bip32';
import { mnemonicToSeedSync } from '@scure/bip39';
import {
  TRON_BIP44_BASE_PATH,
  deriveTronAddressFromXpub,
  deriveWatchOnlyXpubFromMnemonic,
  isValidTronAddress,
  validateTronXpub,
} from '../server/tronCrypto.ts';
import { UsdtCustodialEngine } from '../server/usdtCustodialEngine.ts';
import { createUsdtRouter } from '../server/usdtRouter.ts';
import { evaluateWithdrawalToggleState, WITHDRAWAL_LITERAL_MESSAGES } from '../server/services/withdrawals/withdrawal.policy.ts';
import { InstantWithdrawalEngine } from '../server/tron/instantWithdrawalEngine.ts';
import { getSignerHealth } from '../server/services/signer/signer.health.ts';
import express from 'express';

const TEST_TREASURY_ADDRESS = 'TCtv91EAqUUL2X7ktJmL6DygUaXudz7GYV';
const TEST_MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const b58check = base58check(sha256);

test('validateTronXpub rejects regular TRON T-address (21 bytes) cleanly without crashing', () => {
  assert.equal(isValidTronAddress(TEST_TREASURY_ADDRESS), true);
  const res = validateTronXpub(TEST_TREASURY_ADDRESS);
  assert.equal(res.valid, false);
  assert.equal(res.status, 'HD_WALLET_NOT_CONFIGURED');
  assert.equal(res.code, 'XPUB_IS_TRON_ADDRESS');
  assert.equal(res.decodedLength, 21);
  // Ensure the address itself isn't echoed as a raw secret in error codes
  assert.ok(!String(res.reasonAr || '').includes(TEST_TREASURY_ADDRESS));

  assert.throws(() => deriveTronAddressFromXpub(TEST_TREASURY_ADDRESS, 0));
});

test('validateTronXpub rejects extended private keys (xprv), bad checksum, and wrong length', () => {
  const seed = mnemonicToSeedSync(TEST_MNEMONIC);
  const branch = HDKey.fromMasterSeed(seed).derive(TRON_BIP44_BASE_PATH);
  const xprv = branch.privateExtendedKey;
  assert.ok(xprv.startsWith('xprv'));

  const prvRes = validateTronXpub(xprv);
  assert.equal(prvRes.valid, false);
  assert.equal(prvRes.status, 'HD_WALLET_NOT_CONFIGURED');
  assert.equal(prvRes.code, 'XPUB_IS_PRIVATE_KEY');

  const badCheck = validateTronXpub('xpubINVALIDCHECKSUM123456789');
  assert.equal(badCheck.valid, false);
  assert.equal(badCheck.status, 'HD_WALLET_NOT_CONFIGURED');
  assert.equal(badCheck.code, 'XPUB_INVALID_BASE58CHECK');

  // Valid Base58Check with 30 bytes (not 78 bytes)
  const shortEncoded = b58check.encode(new Uint8Array(30).fill(7));
  const lenRes = validateTronXpub(shortEncoded);
  assert.equal(lenRes.valid, false);
  assert.equal(lenRes.code, 'XPUB_INVALID_LENGTH');
  assert.equal(lenRes.decodedLength, 30);

  // Empty/missing
  const emptyRes = validateTronXpub('');
  assert.equal(emptyRes.valid, false);
  assert.equal(emptyRes.code, 'XPUB_MISSING');
});

test('validateTronXpub accepts valid 78-byte BIP-32 xpub and derives deterministic TRON addresses', () => {
  const xpub = deriveWatchOnlyXpubFromMnemonic(TEST_MNEMONIC);
  const res = validateTronXpub(xpub);
  assert.equal(res.valid, true);
  assert.equal(res.status, 'VALID_XPUB');
  assert.equal(res.decodedLength, 78);

  const d0 = deriveTronAddressFromXpub(xpub, 0);
  const d1 = deriveTronAddressFromXpub(xpub, 1);
  assert.equal(isValidTronAddress(d0.address), true);
  assert.equal(isValidTronAddress(d1.address), true);
  assert.notEqual(d0.address, d1.address);
  assert.equal(d0.derivationReference, "m/44'/195'/0'/0/0");
});

test('UsdtCustodialEngine handles invalid T-address XPUB gracefully with HD_WALLET_NOT_CONFIGURED', async () => {
  const engine = new UsdtCustodialEngine({
    filePath: ':memory:',
    custodyOverride: {
      xpub: TEST_TREASURY_ADDRESS,
    },
  });

  const status = engine.getPublicCustodyStatus();
  assert.equal(status.hdWalletStatus, 'HD_WALLET_NOT_CONFIGURED');
  assert.equal(status.custodyMode, 'HD_WALLET_NOT_CONFIGURED');
  assert.equal(status.hasDepositDerivation, false);
  assert.equal(status.hdWalletErrorCode, 'XPUB_IS_TRON_ADDRESS');

  // Must NOT crash when ensuring user account & deposit address
  const ensured = await engine.ensureAccountAndAddress('user-safe-test', 'TRON_NILE');
  assert.equal(ensured.depositAddress, null);
  assert.equal(ensured.custodyMode, 'HD_WALLET_NOT_CONFIGURED');
  assert.ok(ensured.derivationError);
});

test('POST /api/admin/usdt/custody-secrets rejects T-address as TRON_HD_XPUB with HTTP 400', async () => {
  const app = express();
  app.use(express.json());
  const engine = new UsdtCustodialEngine({ filePath: ':memory:' });
  app.use(
    '/api',
    createUsdtRouter({
      requireAuth: (req, _res, next) => {
        (req as express.Request & { authUser?: unknown }).authUser = {
          uid: 'admin1',
          email: 'admin@test.com',
          emailVerified: true,
          idToken: 'tok',
        };
        next();
      },
      requireAdmin: (req, _res, next) => {
        (req as express.Request & { authUser?: unknown }).authUser = {
          uid: 'admin1',
          email: 'admin@test.com',
          emailVerified: true,
          idToken: 'tok',
        };
        next();
      },
      resolveAdminRole: async () => 'SUPER_ADMIN',
      engine,
    })
  );

  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;
  try {
    const resp = await fetch(`http://127.0.0.1:${port}/api/admin/usdt/custody-secrets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ TRON_HD_XPUB: TEST_TREASURY_ADDRESS }),
    });
    assert.equal(resp.status, 400);
    const body = (await resp.json()) as { status?: string; code?: string };
    assert.equal(body.status, 'HD_WALLET_NOT_CONFIGURED');
    assert.equal(body.code, 'XPUB_IS_TRON_ADDRESS');
  } finally {
    server.close();
  }
});

test('Withdrawal toggle policy enforces BLOCKED_NOT_READY, EMERGENCY_STOP, and SIGNER_DISABLED=true', () => {
  const engine = new InstantWithdrawalEngine({
    filePath: ':memory:',
    initialConfig: { autoWithdrawalEnabled: false, emergencyStop: false, network: 'nile' },
  });
  const s1 = evaluateWithdrawalToggleState(engine);
  assert.equal(s1.buttonState, 'BLOCKED_NOT_READY');
  assert.equal(s1.messageAr, WITHDRAWAL_LITERAL_MESSAGES.NOT_READY);

  const signerHealth = getSignerHealth();
  assert.equal(signerHealth.SIGNER_DISABLED, true);

  const stopEngine = new InstantWithdrawalEngine({
    filePath: ':memory:',
    initialConfig: { autoWithdrawalEnabled: false, emergencyStop: true, network: 'nile' },
  });
  assert.equal(evaluateWithdrawalToggleState(stopEngine).buttonState, 'EMERGENCY_STOP');
});

test('Migration 008 contains all 11 required tables, RLS policies, and zero destructive statements', () => {
  const sql = fs.readFileSync('supabase/migrations/008_rukn_treasury_external_withdrawals.sql', 'utf8');
  const requiredTables = [
    'tron_network_settings',
    'tron_treasury_settings',
    'tron_contract_registry',
    'tron_signer_health',
    'tron_ownership_verifications',
    'external_withdrawal_settings',
    'external_withdrawal_limits',
    'external_withdrawal_requests',
    'external_withdrawal_events',
    'tron_transaction_monitoring',
    'tron_audit_logs',
  ];
  for (const t of requiredTables) {
    assert.ok(sql.includes(`CREATE TABLE IF NOT EXISTS public.${t}`), `Missing table ${t}`);
    assert.ok(sql.includes(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY`), `Missing RLS for ${t}`);
  }
  const sqlNoComments = sql.replace(/--.*$/gm, '');
  assert.ok(!/\bDROP\s+TABLE\b/i.test(sqlNoComments));
  assert.ok(!/\bTRUNCATE\b/i.test(sqlNoComments));
});
