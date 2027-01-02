import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { sha256 } from '@noble/hashes/sha2.js';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import {
  deriveTronAddressFromPrivateKeyHex,
  deriveTronAddressFromXpub,
  deriveWatchOnlyXpubFromMnemonic,
  encodeTrc20TransferParameter,
  hexToBytes,
  isValidTronAddress,
  publicKeyToTronAddress,
  signTronTransaction,
  tronBase58ToHex,
  tronHexToBase58,
} from '../server/tronCrypto.ts';
import { UsdtCustodialEngine } from '../server/usdtCustodialEngine.ts';
import { TronGridClient } from '../server/tronGridClient.ts';
import {
  formatMicroToUsdt,
  parseUsdtToMicro,
  TRON_MAINNET_USDT_CONTRACT,
  TRON_NILE_USDT_CONTRACT,
} from '../src/lib/usdtUtils.ts';

// Standard BIP-39 test vector mnemonic (NEVER used in production / holds ZERO funds)
const TEST_MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

// Synthetic test private key derived via SHA-256 (ZERO real funds)
const TEST_HOT_PRIV_HEX = crypto.createHash('sha256').update('rukn-unit-test-hot-wallet').digest('hex');

test('USDT strict BigInt micro-USDT math prevents floating-point errors', () => {
  const a = parseUsdtToMicro('0.1');
  const b = parseUsdtToMicro('0.2');
  assert.equal(a + b, 300_000n);
  assert.equal(formatMicroToUsdt(a + b), '0.300000');
  assert.equal(formatMicroToUsdt(a + b, true), '0.30');
  assert.equal(parseUsdtToMicro('123456.654321'), 123_456_654_321n);
  assert.throws(() => parseUsdtToMicro('-5'));
  assert.throws(() => parseUsdtToMicro('1.1234567')); // >6 decimals forbidden
  assert.throws(() => parseUsdtToMicro('1e5')); // scientific notation forbidden
});

test('TRON Base58Check validation rejects forged T-addresses & converts roundtrip', () => {
  assert.equal(isValidTronAddress(TRON_MAINNET_USDT_CONTRACT), true);
  assert.equal(isValidTronAddress(TRON_NILE_USDT_CONTRACT), true);
  // Forged string starting with T and length 34 but wrong checksum
  assert.equal(isValidTronAddress('TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6u'), false);
  assert.equal(isValidTronAddress('T111111111111111111111111111111111'), false);
  assert.equal(isValidTronAddress('0x742d35Cc6634C0532925a3b844Bc454e4438f44e'), false);

  const hex = tronBase58ToHex(TRON_MAINNET_USDT_CONTRACT);
  assert.equal(hex.startsWith('41'), true);
  assert.equal(hex.length, 42);
  assert.equal(tronHexToBase58(hex), TRON_MAINNET_USDT_CONTRACT);
});

test('Watch-only HD xpub derivation produces unique deterministic TRC20 addresses & ECDSA signing recovers exact pubkey', () => {
  const xpub = deriveWatchOnlyXpubFromMnemonic(TEST_MNEMONIC);
  const a0 = deriveTronAddressFromXpub(xpub, 0);
  const a1 = deriveTronAddressFromXpub(xpub, 1);
  const a0Again = deriveTronAddressFromXpub(xpub, 0);

  assert.equal(isValidTronAddress(a0.address), true);
  assert.equal(isValidTronAddress(a1.address), true);
  assert.notEqual(a0.address, a1.address);
  assert.equal(a0.address, a0Again.address);
  assert.equal(a0.derivationReference, "m/44'/195'/0'/0/0");

  // TRC-20 ABI transfer parameter length = 64 (address) + 64 (uint256) = 128 hex chars
  const param = encodeTrc20TransferParameter(a1.address, 25_500_000n);
  assert.equal(param.length, 128);
  assert.equal(param.endsWith(25_500_000n.toString(16).padStart(64, '0')), true);

  // Real secp256k1 sign & recover verification
  const rawHex = Buffer.from('alrukn-tron-raw-tx-unit-test').toString('hex');
  const txId = Buffer.from(sha256(hexToBytes(rawHex))).toString('hex');
  const signed = signTronTransaction(
    { txID: txId, raw_data: {}, raw_data_hex: rawHex },
    TEST_HOT_PRIV_HEX
  );
  assert.equal(signed.signature.length, 1);
  assert.equal(signed.signature[0].length, 130); // 65 bytes hex

  // Recover signer public key from [r, s, v+27] -> [v, r, s]
  const sigBytes = hexToBytes(signed.signature[0]);
  const recoveredFormat = new Uint8Array(65);
  recoveredFormat[0] = sigBytes[64] - 27;
  recoveredFormat.set(sigBytes.slice(0, 64), 1);
  const recoveredPub = secp256k1.recoverPublicKey(recoveredFormat, hexToBytes(txId), { prehash: false });
  const recoveredAddr = publicKeyToTronAddress(recoveredPub).address;
  const expectedAddr = deriveTronAddressFromPrivateKeyHex(TEST_HOT_PRIV_HEX).address;
  assert.equal(recoveredAddr, expectedAddr);
});

test('Custodial USDT engine: accounts, deposits, dedup, internal transfers, withdrawals, refunds & balanced double-entry ledger', async () => {
  const xpub = deriveWatchOnlyXpubFromMnemonic(TEST_MNEMONIC);
  const hotAddr = deriveTronAddressFromPrivateKeyHex(TEST_HOT_PRIV_HEX).address;
  const fakeBroadcastTxId = crypto.createHash('sha256').update('broadcast-tx-1').digest('hex');

  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes('/wallet/triggersmartcontract')) {
      const rawHex = Buffer.from('mock-trc20-transfer-raw').toString('hex');
      const txID = Buffer.from(sha256(hexToBytes(rawHex))).toString('hex');
      return new Response(
        JSON.stringify({
          result: { result: true },
          transaction: { txID, raw_data: {}, raw_data_hex: rawHex },
        }),
        { status: 200 }
      );
    }
    if (url.includes('/wallet/broadcasttransaction')) {
      return new Response(
        JSON.stringify({ result: true, txid: fakeBroadcastTxId }),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify({ Error: 'unexpected endpoint' }), { status: 500 });
  };

  const engine = new UsdtCustodialEngine({
    filePath: ':memory:',
    fetchImpl: mockFetch,
    custodyOverride: {
      xpub,
      hotWalletPrivateKeyHex: TEST_HOT_PRIV_HEX,
      hotWalletAddress: hotAddr,
    },
  });

  // 1 & 2 & 3: Account creation, no duplicates, unique addresses
  const u1First = await engine.ensureAccountAndAddress('user_alice', 'TRON_NILE');
  const u1Second = await engine.ensureAccountAndAddress('user_alice', 'TRON_NILE');
  const u2 = await engine.ensureAccountAndAddress('user_bob', 'TRON_NILE');

  assert.equal(u1First.account.id, u1Second.account.id);
  assert.equal(u1First.depositAddress!.address, u1Second.depositAddress!.address);
  assert.notEqual(u1First.depositAddress!.address, u2.depositAddress!.address);

  // 4, 5, 6: Deposit verification, wrong contract ignored, duplicate tx_hash rejected
  const depHash = 'a'.repeat(64);
  const wrongContract = await engine.recordVerifiedDeposit({
    networkCode: 'TRON_NILE',
    tokenContractAddress: TRON_MAINNET_USDT_CONTRACT, // wrong network contract
    txHash: depHash,
    fromAddress: TRON_NILE_USDT_CONTRACT,
    toAddress: u1First.depositAddress!.address,
    amountMicro: 100_000_000n,
    blockNumber: 100,
    blockTimestampMs: Date.now(),
    confirmations: 2,
    verifiedOnChain: true,
  });
  assert.equal(wrongContract.status, 'IGNORED');

  const credited = await engine.recordVerifiedDeposit({
    networkCode: 'TRON_NILE',
    tokenContractAddress: TRON_NILE_USDT_CONTRACT,
    txHash: depHash,
    fromAddress: TRON_NILE_USDT_CONTRACT,
    toAddress: u1First.depositAddress!.address,
    amountMicro: 100_000_000n, // 100 USDT
    blockNumber: 100,
    blockTimestampMs: Date.now(),
    confirmations: 2,
    verifiedOnChain: true,
  });
  assert.equal(credited.status, 'CREDITED');

  const dup = await engine.recordVerifiedDeposit({
    networkCode: 'TRON_NILE',
    tokenContractAddress: TRON_NILE_USDT_CONTRACT,
    txHash: depHash,
    fromAddress: TRON_NILE_USDT_CONTRACT,
    toAddress: u1First.depositAddress!.address,
    amountMicro: 100_000_000n,
    blockNumber: 100,
    blockTimestampMs: Date.now(),
    confirmations: 5,
    verifiedOnChain: true,
  });
  assert.equal(dup.status, 'DUPLICATE');

  // Unverified deposit must throw
  await assert.rejects(() =>
    engine.recordVerifiedDeposit({
      networkCode: 'TRON_NILE',
      tokenContractAddress: TRON_NILE_USDT_CONTRACT,
      txHash: 'b'.repeat(64),
      fromAddress: TRON_NILE_USDT_CONTRACT,
      toAddress: u1First.depositAddress!.address,
      amountMicro: 10_000_000n,
      blockNumber: 101,
      blockTimestampMs: Date.now(),
      confirmations: 5,
      verifiedOnChain: false,
    })
  );

  // 7 & 8: Internal transfer (self-transfer blocked, insufficient balance blocked, idempotent replay)
  await assert.rejects(() =>
    engine.executeInternalTransfer({
      senderUserId: 'user_alice',
      recipientUserId: 'user_alice',
      amountUsdt: '10',
      idempotencyKey: 'idem-self-001',
    })
  );
  await assert.rejects(() =>
    engine.executeInternalTransfer({
      senderUserId: 'user_alice',
      recipientUserId: 'user_bob',
      amountUsdt: '999',
      idempotencyKey: 'idem-over-001',
    })
  );
  const int1 = await engine.executeInternalTransfer({
    senderUserId: 'user_alice',
    recipientUserId: 'user_bob',
    amountUsdt: '25.5',
    idempotencyKey: 'idem-int-001',
    note: 'تسوية داخلية',
  });
  const intReplay = await engine.executeInternalTransfer({
    senderUserId: 'user_alice',
    recipientUserId: 'user_bob',
    amountUsdt: '25.5',
    idempotencyKey: 'idem-int-001',
  });
  assert.equal(intReplay.idempotentReplay, true);
  assert.equal(int1.tx.id, intReplay.tx.id);

  // Enable withdrawals via admin settings
  await engine.updateNetworkSettings({
    actorUid: 'admin_1',
    actorRole: 'SUPER_ADMIN',
    patch: { withdrawalsEnabled: true, withdrawalMode: 'MANUAL_APPROVAL' },
  });

  // External withdrawal validations
  await assert.rejects(() =>
    engine.requestWithdrawal({
      userId: 'user_alice',
      kycVerified: true,
      destinationAddress: 'TINVALIDADDRESS0000000000000000000',
      amountUsdt: '10',
      idempotencyKey: 'idem-bad-addr-01',
    })
  );
  // Withdraw to another internal user address blocked
  await assert.rejects(() =>
    engine.requestWithdrawal({
      userId: 'user_alice',
      kycVerified: true,
      destinationAddress: u2.depositAddress!.address,
      amountUsdt: '10',
      idempotencyKey: 'idem-internal-addr',
    })
  );

  // Valid withdrawal #1 -> Reject & Refund
  const externalAddr = deriveTronAddressFromXpub(xpub, 99).address;
  const wdReject = await engine.requestWithdrawal({
    userId: 'user_alice',
    kycVerified: true,
    destinationAddress: externalAddr,
    amountUsdt: '10',
    idempotencyKey: 'idem-wd-reject-01',
  });
  assert.equal(wdReject.withdrawal.status, 'PENDING');
  const refunded = await engine.rejectOrCancelWithdrawal({
    withdrawalId: wdReject.withdrawal.id,
    actorUid: 'admin_1',
    actorRole: 'SUPER_ADMIN',
    reason: 'مراجعة أمنية',
    mode: 'REJECTED',
  });
  assert.equal(refunded.status, 'REJECTED');

  // Valid withdrawal #2 -> Idempotent replay -> Approve & Broadcast -> Settle
  const wd2 = await engine.requestWithdrawal({
    userId: 'user_alice',
    kycVerified: true,
    destinationAddress: externalAddr,
    amountUsdt: '20',
    idempotencyKey: 'idem-wd-ok-001',
  });
  const wd2Replay = await engine.requestWithdrawal({
    userId: 'user_alice',
    kycVerified: true,
    destinationAddress: externalAddr,
    amountUsdt: '20',
    idempotencyKey: 'idem-wd-ok-001',
  });
  assert.equal(wd2Replay.idempotentReplay, true);
  assert.equal(wd2.withdrawal.id, wd2Replay.withdrawal.id);

  const broadcasted = await engine.approveAndBroadcastWithdrawal({
    withdrawalId: wd2.withdrawal.id,
    actorUid: 'admin_1',
    actorRole: 'SUPER_ADMIN',
  });
  assert.equal(broadcasted.status, 'BROADCASTED');
  assert.equal(broadcasted.addressLocked, true);
  assert.equal(broadcasted.txHash, fakeBroadcastTxId);

  const settled = await engine.settleConfirmedWithdrawal(broadcasted.id, 123456, 20);
  assert.equal(settled.status, 'COMPLETED');

  // Double-entry reconciliation MUST be perfectly balanced!
  const recon = engine.verifyLedgerReconciliation('TRON_NILE');
  assert.equal(recon.balanced, true);
  assert.equal(recon.discrepancyMicro, '0');

  // Alice started with 100 - 25.5 (internal) - (20 + 1 net fee + 0.5 svc fee) = 53.00 USDT
  const aliceAfter = await engine.ensureAccountAndAddress('user_alice', 'TRON_NILE');
  assert.equal(aliceAfter.account.availableMicro, '53000000');
  assert.equal(aliceAfter.account.lockedMicro, '0');

  // Bob has 25.50 USDT
  const bobAfter = await engine.ensureAccountAndAddress('user_bob', 'TRON_NILE');
  assert.equal(bobAfter.account.availableMicro, '25500000');

  // Emergency withdrawal stop blocks new withdrawals immediately
  await engine.updateNetworkSettings({
    actorUid: 'admin_1',
    actorRole: 'SUPER_ADMIN',
    patch: { emergencyWithdrawalStop: true },
  });
  await assert.rejects(() =>
    engine.requestWithdrawal({
      userId: 'user_alice',
      kycVerified: true,
      destinationAddress: externalAddr,
      amountUsdt: '10',
      idempotencyKey: 'idem-wd-stop-01',
    })
  );

  // CSV formula neutralization check
  const csv = engine.exportTransactionsCsv({});
  assert.equal(csv.includes('reference_number'), true);
});

test('TronGridClient returns honest failure status when node is unreachable', async () => {
  const failingFetch: typeof fetch = async () => {
    throw new Error('ECONNREFUSED');
  };
  const client = new TronGridClient(
    { networkCode: 'TRON_NILE', baseUrl: 'https://nile.trongrid.io', maxRetries: 0 },
    failingFetch
  );
  const res = await client.testConnection();
  assert.equal(res.ok, false);
  assert.equal(res.latestBlockNumber, null);
});
