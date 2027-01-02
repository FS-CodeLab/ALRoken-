export const CURRENT_APP_VERSION =
  (typeof import.meta !== 'undefined' &&
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_APP_VERSION) ||
  '2026.2.0';

export const CURRENT_VERSION_CODE = Number(
  (typeof import.meta !== 'undefined' &&
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_APP_VERSION_CODE) ||
    2
);

export const CITIZEN_APK_PACKAGE_ID = 'ps.alrukn.wallet.citizen';
export const DEFAULT_GITHUB_REPO_URL = 'https://github.com/FS-CodeLab/ALRoken-';

export interface AppReleasePolicy {
  latestAppVersion: string;
  minAppVersion: string;
  latestVersionCode: number;
  minVersionCode: number;
  forceUpdateEnabled: boolean;
  githubRepoUrl: string;
  githubReleaseTag: string;
  apkDownloadUrl: string;
  apkSha256?: string;
  releaseNotesAr?: string;
  releaseNotesEn?: string;
  updatedAtIso?: string;
}

export const DEFAULT_APP_RELEASE_POLICY: AppReleasePolicy = {
  latestAppVersion: CURRENT_APP_VERSION,
  minAppVersion: CURRENT_APP_VERSION,
  latestVersionCode: CURRENT_VERSION_CODE,
  minVersionCode: CURRENT_VERSION_CODE,
  forceUpdateEnabled: true,
  githubRepoUrl: DEFAULT_GITHUB_REPO_URL,
  githubReleaseTag: `v${CURRENT_APP_VERSION}`,
  apkDownloadUrl: `${DEFAULT_GITHUB_REPO_URL}/releases/latest/download/AL-RUKN-Citizen-latest.apk`,
  releaseNotesAr: 'الإصدار الرسمي لتطبيق المواطن – محفظة الركن 2026 مع دعم التحديثات الإلزامية والأمان المعزز.',
  releaseNotesEn: 'Official Citizen Android APK release of AL RUKN WALLET 2026 with mandatory release verification.',
};

/**
 * Compares dotted numeric version strings (e.g. "2026.2.0" vs "2026.2.1").
 * Returns -1 if a < b, 0 if equal, 1 if a > b.
 */
export function compareAppVersions(a: string, b: string): -1 | 0 | 1 {
  const partsA = String(a || '0')
    .replace(/^v/i, '')
    .split(/[^0-9]+/)
    .filter(Boolean)
    .map((n) => Number(n));
  const partsB = String(b || '0')
    .replace(/^v/i, '')
    .split(/[^0-9]+/)
    .filter(Boolean)
    .map((n) => Number(n));
  const len = Math.max(partsA.length, partsB.length, 3);
  for (let i = 0; i < len; i += 1) {
    const va = Number.isFinite(partsA[i]) ? partsA[i] : 0;
    const vb = Number.isFinite(partsB[i]) ? partsB[i] : 0;
    if (va < vb) return -1;
    if (va > vb) return 1;
  }
  return 0;
}

export interface VersionEvaluationResult {
  currentVersion: string;
  currentVersionCode: number;
  latestVersion: string;
  minVersion: string;
  latestVersionCode: number;
  minVersionCode: number;
  updateAvailable: boolean;
  mandatoryUpdateRequired: boolean;
}

export function evaluateAppVersionPolicy(
  policy: Partial<AppReleasePolicy> | null | undefined,
  currentVersion: string = CURRENT_APP_VERSION,
  currentVersionCode: number = CURRENT_VERSION_CODE
): VersionEvaluationResult {
  const latestVersion = (policy?.latestAppVersion || CURRENT_APP_VERSION).trim();
  const minVersion = (policy?.minAppVersion || CURRENT_APP_VERSION).trim();
  const latestVersionCode = Number.isFinite(Number(policy?.latestVersionCode))
    ? Number(policy?.latestVersionCode)
    : CURRENT_VERSION_CODE;
  const minVersionCode = Number.isFinite(Number(policy?.minVersionCode))
    ? Number(policy?.minVersionCode)
    : CURRENT_VERSION_CODE;
  const forceEnabled = policy?.forceUpdateEnabled !== false;

  const belowMinVersion = compareAppVersions(currentVersion, minVersion) < 0;
  const belowMinCode = currentVersionCode < minVersionCode;
  const belowLatestVersion = compareAppVersions(currentVersion, latestVersion) < 0;
  const belowLatestCode = currentVersionCode < latestVersionCode;

  const mandatoryUpdateRequired = forceEnabled && (belowMinVersion || belowMinCode);
  const updateAvailable = mandatoryUpdateRequired || belowLatestVersion || belowLatestCode;

  return {
    currentVersion,
    currentVersionCode,
    latestVersion,
    minVersion,
    latestVersionCode,
    minVersionCode,
    updateAvailable,
    mandatoryUpdateRequired,
  };
}

export function normalizeHttpsReleaseUrl(url: string): string {
  const trimmed = String(url || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

export function bumpAppVersion(version: string, kind: 'patch' | 'minor' | 'major'): string {
  const clean = String(version || '2026.2.0').replace(/^v/i, '');
  const nums = clean
    .split('.')
    .map((x) => Math.max(0, parseInt(x, 10) || 0));
  while (nums.length < 3) nums.push(0);
  if (kind === 'major') {
    return `${nums[0] + 1}.0.0`;
  }
  if (kind === 'minor') {
    return `${nums[0]}.${nums[1] + 1}.0`;
  }
  return `${nums[0]}.${nums[1]}.${nums[2] + 1}`;
}

export function isCitizenApkRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('mode') === 'citizen-apk' || urlParams.get('app') === 'citizen') {
      return true;
    }
    if (window.location.pathname.endsWith('/citizen.html')) {
      return true;
    }
    const envMode =
      typeof import.meta !== 'undefined' &&
      (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_CITIZEN_APK_ONLY;
    if (envMode === 'true') return true;

    const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    if (cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform()) {
      return true;
    }
  } catch {
    // ignore URL/Capacitor check errors
  }
  return false;
}
