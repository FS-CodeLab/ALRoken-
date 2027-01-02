import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bumpAppVersion,
  compareAppVersions,
  evaluateAppVersionPolicy,
  normalizeHttpsReleaseUrl,
} from '../src/lib/appVersion.ts';
import {
  maskSecretTail,
  redactMessagingPayload,
  validateMessagingHttpsUrl,
} from '../src/lib/providers/smsProviderAdapter.ts';
import {
  assembleFullNameEn,
  detectTelecomOperatorFromPhone,
  validateEnglishNamePart,
} from '../src/lib/onboardingValidation.ts';

test('App version comparison, bumping, and HTTPS release URL normalization', () => {
  assert.equal(compareAppVersions('2026.2.0', '2026.2.0'), 0);
  assert.equal(compareAppVersions('2026.1.9', '2026.2.0'), -1);
  assert.equal(compareAppVersions('v2026.2.1', '2026.2.0'), 1);

  assert.equal(bumpAppVersion('2026.2.0', 'patch'), '2026.2.1');
  assert.equal(bumpAppVersion('2026.2.5', 'minor'), '2026.3.0');
  assert.equal(bumpAppVersion('2026.2.5', 'major'), '2027.0.0');

  assert.equal(
    normalizeHttpsReleaseUrl('https://github.com/FS-CodeLab/ALRoken-/releases/latest/download/AL-RUKN-Citizen-latest.apk'),
    'https://github.com/FS-CodeLab/ALRoken-/releases/latest/download/AL-RUKN-Citizen-latest.apk'
  );
  assert.equal(normalizeHttpsReleaseUrl('http://github.com/insecure.apk'), '');
  assert.equal(normalizeHttpsReleaseUrl('javascript:alert(1)'), '');
});

test('Mandatory app update policy blocks outdated builds and passes up-to-date builds', () => {
  const blocked = evaluateAppVersionPolicy(
    {
      latestAppVersion: '2026.2.1',
      minAppVersion: '2026.2.0',
      latestVersionCode: 3,
      minVersionCode: 2,
      forceUpdateEnabled: true,
    },
    '2026.1.9',
    1
  );
  assert.equal(blocked.mandatoryUpdateRequired, true);
  assert.equal(blocked.updateAvailable, true);

  const softUpdate = evaluateAppVersionPolicy(
    {
      latestAppVersion: '2026.2.1',
      minAppVersion: '2026.2.0',
      latestVersionCode: 3,
      minVersionCode: 2,
      forceUpdateEnabled: true,
    },
    '2026.2.0',
    2
  );
  assert.equal(softUpdate.mandatoryUpdateRequired, false);
  assert.equal(softUpdate.updateAvailable, true);

  const upToDate = evaluateAppVersionPolicy(
    {
      latestAppVersion: '2026.2.1',
      minAppVersion: '2026.2.0',
      latestVersionCode: 3,
      minVersionCode: 2,
      forceUpdateEnabled: true,
    },
    '2026.2.1',
    3
  );
  assert.equal(upToDate.mandatoryUpdateRequired, false);
  assert.equal(upToDate.updateAvailable, false);
});

test('Messaging provider SSRF HTTPS guard, secret masking, and payload redaction', () => {
  assert.equal(validateMessagingHttpsUrl('https://tweetsms.ps/api.php/').valid, true);
  assert.equal(validateMessagingHttpsUrl('https://tweetsms.ps/api.php/').normalized, 'https://tweetsms.ps/api.php');

  assert.equal(validateMessagingHttpsUrl('http://tweetsms.ps/api.php').valid, false);
  assert.equal(validateMessagingHttpsUrl('https://localhost:3000/sms').valid, false);
  assert.equal(validateMessagingHttpsUrl('https://127.0.0.1/sms').valid, false);
  assert.equal(validateMessagingHttpsUrl('https://192.168.1.10/sms').valid, false);
  assert.equal(validateMessagingHttpsUrl('https://10.0.0.2/sms').valid, false);
  assert.equal(validateMessagingHttpsUrl('https://172.16.0.5/sms').valid, false);

  assert.equal(maskSecretTail('live_key_998811'), '••••8811');
  assert.equal(maskSecretTail('abc'), '••••');
  assert.equal(maskSecretTail(''), '');

  const redacted = redactMessagingPayload({
    providerId: 'sms_custom_1',
    apiKey: 'secret-api-key',
    password: 'my-secret-password',
    bearerToken: 'Bearer xyz',
    otp: '654321',
    nested: { authHeader: 'Token 123', senderName: 'RUKN' },
  });

  assert.equal(redacted.providerId, 'sms_custom_1');
  assert.equal(redacted.apiKey, '[REDACTED]');
  assert.equal(redacted.password, '[REDACTED]');
  assert.equal(redacted.bearerToken, '[REDACTED]');
  assert.equal(redacted.otp, '[REDACTED]');
  assert.equal(redacted.nested.authHeader, '[REDACTED]');
  assert.equal(redacted.nested.senderName, 'RUKN');
});

test('Four-part English name validation forbids Arabic characters and assembles cleanly', () => {
  assert.equal(validateEnglishNamePart('Ahmad').valid, true);
  assert.equal(validateEnglishNamePart('Al-Khatib').valid, true);
  assert.equal(validateEnglishNamePart("O'Connor").valid, true);

  const arabicAttempt = validateEnglishNamePart('أحمد');
  assert.equal(arabicAttempt.valid, false);
  assert.equal(arabicAttempt.reason, 'ARABIC_NOT_ALLOWED');

  const mixedAttempt = validateEnglishNamePart('Ahmad محمد');
  assert.equal(mixedAttempt.valid, false);
  assert.equal(mixedAttempt.reason, 'ARABIC_NOT_ALLOWED');

  const invalidChars = validateEnglishNamePart('Ahmad123');
  assert.equal(invalidChars.valid, false);
  assert.equal(invalidChars.reason, 'INVALID_CHARS');

  const assembled = assembleFullNameEn({
    firstNameEn: '  Ahmad ',
    fatherNameEn: 'Mohammad ',
    grandfatherNameEn: 'Mahmoud',
    familyNameEn: 'Al-Khatib ',
  });
  assert.equal(assembled, 'Ahmad Mohammad Mahmoud Al-Khatib');

  assert.equal(detectTelecomOperatorFromPhone('0594344675'), 'JAWWAL');
  assert.equal(detectTelecomOperatorFromPhone('+970568123456'), 'OOREDOO');
  assert.equal(detectTelecomOperatorFromPhone('+962791234567'), 'OTHER');
});
