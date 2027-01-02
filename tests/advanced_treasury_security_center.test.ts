import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { SecureKeyVaultService } from '../server/services/vault/secureKeyVaultService.ts';
import { TronIntegrationFilesService } from '../server/services/vault/tronIntegrationFilesService.ts';
import { getTreasuryWalletConfig } from '../server/config/tron.config.ts';

function buildMinimalZipBuffer(entries: Array<{ name: string; content: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(0, 14);
    localHeader.writeUInt32LE(e.content.length, 18);
    localHeader.writeUInt32LE(e.content.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, e.content);

    const cdHeader = Buffer.alloc(46);
    cdHeader.writeUInt32LE(0x02014b50, 0);
    cdHeader.writeUInt16LE(20, 4);
    cdHeader.writeUInt16LE(20, 6);
    cdHeader.writeUInt16LE(0, 8);
    cdHeader.writeUInt16LE(0, 10);
    cdHeader.writeUInt16LE(0, 12);
    cdHeader.writeUInt16LE(0, 14);
    cdHeader.writeUInt32LE(0, 16);
    cdHeader.writeUInt32LE(e.content.length, 20);
    cdHeader.writeUInt32LE(e.content.length, 24);
    cdHeader.writeUInt16LE(nameBuf.length, 28);
    cdHeader.writeUInt16LE(0, 30);
    cdHeader.writeUInt16LE(0, 32);
    cdHeader.writeUInt16LE(0, 34);
    cdHeader.writeUInt16LE(0, 36);
    cdHeader.writeUInt32LE(0, 38);
    cdHeader.writeUInt32LE(offset, 42);

    cdParts.push(cdHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + e.content.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

test('Vault strictly rejects TRON_HD_MNEMONIC, TRON_HOT_WALLET_PRIVATE_KEY, raw hex private keys, and seed phrases', () => {
  const vault = new SecureKeyVaultService({ metaPath: ':memory:' });

  assert.throws(
    () => vault.saveSecrets({ TRON_HOT_WALLET_PRIVATE_KEY: 'a'.repeat(64) }, 'admin-1', 'SUPER_ADMIN'),
    /TRON_HOT_WALLET_PRIVATE_KEY/
  );
  assert.throws(
    () => vault.saveSecrets({ TRON_HD_MNEMONIC: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about' }, 'admin-1', 'SUPER_ADMIN'),
    /TRON_HD_MNEMONIC/
  );
  assert.throws(
    () => vault.saveSecrets({ TRONGRID_API_KEY: 'b'.repeat(64) }, 'admin-1', 'SUPER_ADMIN'),
    /مفتاح خاص/
  );
  assert.throws(
    () =>
      vault.saveSecrets(
        { TRON_SIGNER_SECRET: 'word1 word2 word3 word4 word5 word6 word7 word8 word9 word10 word11 word12' },
        'admin-1',
        'SUPER_ADMIN'
      ),
    /عبارة استرداد/
  );
});

test('Vault rejects T-address as TRON_HD_XPUB and never echoes secrets back', () => {
  const vault = new SecureKeyVaultService({ metaPath: ':memory:' });

  const initial = vault.getPublicVaultStatuses();
  const xpubRow = initial.find((s) => s.key === 'TRON_HD_XPUB')!;
  assert.equal(xpubRow.status, 'MISSING');
  assert.equal(xpubRow.errorCode, 'HD_WALLET_NOT_CONFIGURED');

  assert.throws(
    () => vault.saveSecrets({ TRON_HD_XPUB: 'TCtv91EAqUUL2X7ktJmL6DygUaXudz7GYV' }, 'admin-1', 'SUPER_ADMIN'),
    /HD_XPUB_INVALID_FORMAT/
  );

  const saved = vault.saveSecrets({ TRON_NILE_API_KEY: 'nile-secret-value-123456' }, 'admin-1', 'SUPER_ADMIN');
  assert.deepEqual(saved.savedKeys, ['TRON_NILE_API_KEY']);
  const serialized = JSON.stringify(saved.statuses);
  assert.equal(serialized.includes('nile-secret-value-123456'), false);
});

test('Signer probe returns all 7 SIGNER_* flags fail-closed and verifies real challenge payload', async () => {
  const vault = new SecureKeyVaultService({ metaPath: ':memory:' });

  const missingProbe = await vault.testSignerConnection('nile', 'admin-1', 'SUPER_ADMIN');
  assert.equal(missingProbe.SIGNER_PROVIDER_CONFIGURED, false);
  assert.equal(missingProbe.SIGNER_ENDPOINT_CONFIGURED, false);
  assert.equal(missingProbe.SIGNER_SECRET_CONFIGURED, false);
  assert.equal(missingProbe.SIGNER_CONNECTION_STATUS, 'NOT_CONFIGURED');
  assert.equal(missingProbe.SIGNER_PUBLIC_KEY_VERIFIED, false);
  assert.equal(missingProbe.SIGNER_NETWORK_MATCH, false);
  assert.equal(missingProbe.SIGNER_DISABLED, true);

  vault.saveSecrets(
    {
      TRON_SIGNER_PROVIDER: 'vault-mpc',
      TRON_SIGNER_ENDPOINT: 'https://signer.example.com/v1',
      TRON_SIGNER_SECRET: 'hmac-challenge-key-987654321',
    },
    'admin-1',
    'SUPER_ADMIN'
  );

  const treasuryAddr = getTreasuryWalletConfig('nile').treasuryWalletAddress;
  const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const hdrs = init?.headers as Record<string, string>;
    assert.ok(hdrs['X-Signer-Signature']);
    assert.equal(hdrs['X-Signer-Provider'], 'vault-mpc');
    const body = JSON.parse(String(init?.body)) as { type: string; network: string };
    assert.equal(body.type, 'NON_FINANCIAL_HEALTH_CHALLENGE');
    assert.equal(body.network, 'nile');
    return new Response(
      JSON.stringify({
        ok: true,
        network: 'nile',
        treasuryAddress: treasuryAddr,
        publicKeyVerified: true,
        signatureHex: 'ab'.repeat(65),
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  const verified = await vault.testSignerConnection('nile', 'admin-1', 'SUPER_ADMIN', mockFetch);
  assert.equal(verified.SIGNER_CONNECTION_STATUS, 'CONNECTED');
  assert.equal(verified.SIGNER_PUBLIC_KEY_VERIFIED, true);
  assert.equal(verified.SIGNER_NETWORK_MATCH, true);
  assert.equal(verified.SIGNER_DISABLED, false);
});

test('Readiness checks refuse COMPLETED status without stored evidence', () => {
  const vault = new SecureKeyVaultService({ metaPath: ':memory:' });
  vault.updateReadinessCheck('security_review', 'COMPLETED', null, 'admin-1');
  const check = vault.getReadinessChecks().find((c) => c.key === 'security_review')!;
  assert.equal(check.state, 'INCOMPLETE');

  vault.updateReadinessCheck('security_review', 'COMPLETED', 'reviewed-by-sec-team-ref-01', 'admin-1');
  const checkAfter = vault.getReadinessChecks().find((c) => c.key === 'security_review')!;
  assert.equal(checkAfter.state, 'COMPLETED');
  assert.equal(checkAfter.evidence, 'reviewed-by-sec-team-ref-01');
});

test('Integration files scanner blocks executables, ZIP Slip, secret leaks, and destructive SQL', () => {
  const svc = new TronIntegrationFilesService({ metaPath: ':memory:' });

  // 1. Blocked executable extension
  assert.throws(() =>
    svc.uploadFile({
      fileName: 'evil.exe',
      contentBase64: Buffer.from('test').toString('base64'),
      category: 'BACKEND_API',
      actorUid: 'u1',
      actorEmail: 'admin@rukn.io',
    })
  );

  // 2. Disguised PE executable magic bytes
  assert.throws(() =>
    svc.uploadFile({
      fileName: 'fake.txt',
      contentBase64: Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03]).toString('base64'),
      category: 'TESTS_DOCS',
      actorUid: 'u1',
      actorEmail: 'admin@rukn.io',
    })
  );

  // 3. ZIP Slip detection
  const badZip = buildMinimalZipBuffer([{ name: '../../etc/passwd', content: Buffer.from('x') }]);
  const zRec = svc.uploadFile({
    fileName: 'bundle.zip',
    contentBase64: badZip.toString('base64'),
    category: 'BACKEND_API',
    actorUid: 'u1',
    actorEmail: 'admin@rukn.io',
  });
  const zScan = svc.scanFile(zRec.id, 'u1', 'admin@rukn.io');
  assert.equal(zScan.status, 'SCAN_FAILED');
  assert.ok(zScan.versions[0].findings.some((f) => f.code === 'ZIP_SLIP_DETECTED'));
  assert.throws(() => svc.approveFile(zRec.id, 'u1', 'admin@rukn.io'));

  // 4. Secret leak scanner
  const leakRec = svc.uploadFile({
    fileName: 'leaked.env.example',
    contentBase64: Buffer.from(`TRON_HOT_WALLET_PRIVATE_KEY=${'f'.repeat(64)}`).toString('base64'),
    category: 'SECURE_SIGNER_HSM_MPC',
    actorUid: 'u1',
    actorEmail: 'admin@rukn.io',
  });
  const leakScan = svc.scanFile(leakRec.id, 'u1', 'admin@rukn.io');
  assert.equal(leakScan.status, 'SCAN_FAILED');
  assert.ok(leakScan.versions[0].findings.some((f) => f.code === 'RAW_HEX_PRIVATE_KEY_LEAK'));

  // 5. Destructive SQL detector
  const sqlRec = svc.uploadFile({
    fileName: 'bad.sql',
    contentBase64: Buffer.from('DROP TABLE users;').toString('base64'),
    category: 'SQL_DATABASE',
    actorUid: 'u1',
    actorEmail: 'admin@rukn.io',
  });
  const sqlScan = svc.scanFile(sqlRec.id, 'u1', 'admin@rukn.io');
  assert.equal(sqlScan.status, 'SCAN_FAILED');
  assert.ok(sqlScan.versions[0].findings.some((f) => f.code === 'SQL_DESTRUCTIVE_STATEMENT'));
});

test('Integration files support clean scan, reference approval, versioning, compare, rollback, and HMAC download', () => {
  const svc = new TronIntegrationFilesService({ metaPath: ':memory:' });

  const v1 = svc.uploadFile({
    fileName: 'notes.md',
    contentBase64: Buffer.from('# TRON Integration Notes v1').toString('base64'),
    category: 'TESTS_DOCS',
    actorUid: 'u1',
    actorEmail: 'admin@rukn.io',
  });
  assert.equal(v1.status, 'PENDING_SCAN');

  const scanned1 = svc.scanFile(v1.id, 'u1', 'admin@rukn.io');
  assert.equal(scanned1.status, 'PENDING_APPROVAL');

  const approved1 = svc.approveFile(v1.id, 'u1', 'admin@rukn.io');
  assert.equal(approved1.status, 'APPROVED');
  assert.equal(approved1.linkState, 'APPROVED_REFERENCE');

  // Upload v2
  const v2 = svc.uploadFile({
    fileName: 'notes.md',
    contentBase64: Buffer.from('# TRON Integration Notes v2 — updated').toString('base64'),
    category: 'TESTS_DOCS',
    actorUid: 'u1',
    actorEmail: 'admin@rukn.io',
  });
  assert.equal(v2.currentVersion, 2);

  const cmp = svc.compareLatestWithPrevious(v2.id);
  assert.equal(cmp.latestVersion, 2);
  assert.equal(cmp.previousVersion, 1);
  assert.equal(cmp.changed, true);

  // Rollback to v1 (creates non-destructive v3)
  const rolled = svc.rollbackToVersion(v2.id, 1, 'u1', 'admin@rukn.io');
  assert.equal(rolled.currentVersion, 3);
  assert.equal(rolled.status, 'APPROVED');

  // HMAC download token
  const tok = svc.issueDownloadToken(v2.id, 'u1', 'admin@rukn.io');
  const resolved = svc.resolveDownloadToken(tok.token);
  assert.equal(resolved.fileName, 'notes.md');
  assert.equal(resolved.buffer.toString('utf8'), '# TRON Integration Notes v1');

  assert.throws(() => svc.resolveDownloadToken(`${tok.token}tampered`));
});

test('Migration 010 is strictly additive and enables RLS on all new tables', () => {
  const sqlPath = path.resolve(process.cwd(), 'supabase/migrations/010_advanced_treasury_security_center.sql');
  const sql = fs.readFileSync(sqlPath, 'utf8');
  assert.equal(/\b(DROP\s+TABLE|TRUNCATE\s+TABLE|DELETE\s+FROM)\b/i.test(sql), false);
  for (const tbl of [
    'secure_vault_metadata',
    'tron_signer_status',
    'tron_readiness_checks',
    'tron_treasury_ownership',
    'external_withdrawal_settings',
    'external_withdrawal_audit_logs',
    'tron_integration_files',
    'tron_integration_file_versions',
    'tron_integration_file_audit_logs',
  ]) {
    assert.ok(sql.includes(`CREATE TABLE IF NOT EXISTS ${tbl}`), `Missing table ${tbl}`);
    assert.ok(sql.includes(`ALTER TABLE ${tbl} ENABLE ROW LEVEL SECURITY;`), `Missing RLS for ${tbl}`);
  }
});
