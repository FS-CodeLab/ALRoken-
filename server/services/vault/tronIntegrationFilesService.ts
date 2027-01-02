import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { decryptAesGcmJson, encryptAesGcmJson, sanitizePlainText } from '../../securityEngine.ts';
import { OFFICIAL_MAINNET_USDT_CONTRACT } from '../../config/tron.config.ts';

export type IntegrationFileCategory =
  | 'TRONGRID_CONNECTION'
  | 'TRON_RPC'
  | 'USDT_TRC20_CONTRACT'
  | 'HD_WALLET_XPUB'
  | 'SECURE_SIGNER_HSM_MPC'
  | 'DEPOSIT_MONITOR'
  | 'EXTERNAL_WITHDRAWAL'
  | 'SQL_DATABASE'
  | 'BACKEND_API'
  | 'TESTS_DOCS';

export const INTEGRATION_FILE_CATEGORY_LABELS_AR: Record<IntegrationFileCategory, string> = {
  TRONGRID_CONNECTION: 'ملفات اتصال TronGrid',
  TRON_RPC: 'ملفات TRON RPC',
  USDT_TRC20_CONTRACT: 'ملفات عقد USDT TRC20',
  HD_WALLET_XPUB: 'ملفات HD Wallet وXPUB',
  SECURE_SIGNER_HSM_MPC: 'ملفات خدمة التوقيع الآمن HSM/MPC',
  DEPOSIT_MONITOR: 'ملفات الإيداع ومراقبة التحويلات',
  EXTERNAL_WITHDRAWAL: 'ملفات السحب الخارجي التلقائي',
  SQL_DATABASE: 'ملفات قاعدة البيانات SQL',
  BACKEND_API: 'ملفات Backend API',
  TESTS_DOCS: 'ملفات الاختبار والتوثيق',
};

export type IntegrationFileStatus =
  | 'PENDING_SCAN' // بانتظار الفحص
  | 'SCANNING' // قيد الفحص
  | 'SCAN_PASSED' // اجتاز الفحص
  | 'SCAN_FAILED' // فشل الفحص
  | 'PENDING_APPROVAL' // بانتظار الاعتماد
  | 'APPROVED' // معتمد
  | 'REJECTED' // مرفوض
  | 'ARCHIVED'; // مؤرشف

export const INTEGRATION_FILE_STATUS_LABELS_AR: Record<IntegrationFileStatus, string> = {
  PENDING_SCAN: 'بانتظار الفحص',
  SCANNING: 'قيد الفحص',
  SCAN_PASSED: 'اجتاز الفحص',
  SCAN_FAILED: 'فشل الفحص',
  PENDING_APPROVAL: 'بانتظار الاعتماد',
  APPROVED: 'معتمد',
  REJECTED: 'مرفوض',
  ARCHIVED: 'مؤرشف',
};

export interface SecurityScanFinding {
  severity: 'CRITICAL' | 'WARNING' | 'INFO';
  code: string;
  messageAr: string;
}

export interface IntegrationFileVersion {
  version: number;
  sha256: string;
  sizeBytes: number;
  storageKey: string;
  uploadedBy: string;
  uploadedByEmail: string;
  uploadedAt: string;
  status: IntegrationFileStatus;
  findings: SecurityScanFinding[];
  compatibilitySummaryAr?: string;
  changePlanItems?: string[];
  zipEntries?: string[];
}

export interface IntegrationFileRecord {
  id: string;
  fileName: string;
  extension: string;
  mimeType: string;
  category: IntegrationFileCategory;
  currentVersion: number;
  status: IntegrationFileStatus;
  linkState: 'QUARANTINED' | 'READY_TO_LINK' | 'APPROVED_REFERENCE' | 'NOT_LINKED';
  sizeBytes: number;
  sha256: string;
  uploadedBy: string;
  uploadedByEmail: string;
  uploadedAt: string;
  updatedAt: string;
  approvedBy?: string;
  approvedAt?: string;
  rejectionReason?: string;
  versions: IntegrationFileVersion[];
}

export interface IntegrationFileAuditLog {
  id: string;
  fileId?: string;
  fileName?: string;
  actorUid: string;
  actorEmail: string;
  action: string;
  detailAr: string;
  createdAt: string;
}

interface PersistedFilesState {
  version: number;
  maxFileSizeBytes: number;
  files: IntegrationFileRecord[];
  auditLogs: IntegrationFileAuditLog[];
}

const DEFAULT_STORAGE_DIR = '/tmp/rukn_tron_integration_files_v1';
const DEFAULT_META_PATH = '/tmp/rukn_tron_integration_files_meta_v1.enc';
const DEFAULT_MAX_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

const ALLOWED_EXTENSIONS = new Set([
  '.zip',
  '.ts',
  '.js',
  '.json',
  '.sql',
  '.env.example',
  '.md',
  '.txt',
]);

const BLOCKED_EXTENSIONS = new Set([
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.bat',
  '.cmd',
  '.ps1',
  '.sh',
  '.bin',
  '.msi',
  '.apk',
  '.jar',
  '.php',
  '.py',
]);

function getNormalizedExtension(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.env.example')) return '.env.example';
  return path.extname(lower);
}

function sanitizeFileName(raw: string): string {
  const base = path.basename(String(raw || '').replace(/\\/g, '/')).replace(/[^a-zA-Z0-9._\-\u0600-\u06FF]/g, '_');
  return base.slice(0, 140) || 'integration_file.txt';
}

function isExecutableMagic(buf: Buffer): boolean {
  if (buf.length < 4) return false;
  // MZ (PE/EXE), ELF, Mach-O
  if (buf[0] === 0x4d && buf[1] === 0x5a) return true;
  if (buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) return true;
  if (
    (buf[0] === 0xfe && buf[1] === 0xed && buf[2] === 0xfa && buf[3] === 0xce) ||
    (buf[0] === 0xfe && buf[1] === 0xed && buf[2] === 0xfa && buf[3] === 0xcf) ||
    (buf[0] === 0xcf && buf[1] === 0xfa && buf[2] === 0xed && buf[3] === 0xfe)
  ) {
    return true;
  }
  return false;
}

/**
 * Pure Node.js ZIP Central Directory inspector (ZERO extraction to disk).
 * Detects ZIP Slip (../, leading /, drive letters, null bytes) & blocked inner extensions.
 */
function inspectZipEntries(buf: Buffer): { ok: boolean; entries: string[]; findings: SecurityScanFinding[] } {
  const findings: SecurityScanFinding[] = [];
  const entries: string[] = [];

  // Find End of Central Directory signature 0x06054b50
  let eocdOffset = -1;
  const searchStart = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= searchStart; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    findings.push({
      severity: 'CRITICAL',
      code: 'ZIP_CORRUPTED',
      messageAr: 'ملف ZIP غير صالح أو تالف (لم يُعثر على فهرس الملفات الداخلي).',
    });
    return { ok: false, entries, findings };
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (totalEntries > 500) {
    findings.push({
      severity: 'CRITICAL',
      code: 'ZIP_TOO_MANY_ENTRIES',
      messageAr: `عدد الملفات داخل ZIP مرتفع جداً (${totalEntries} ملف) — مرفوض لأسباب أمنية.`,
    });
    return { ok: false, entries, findings };
  }

  let ptr = cdOffset;
  for (let i = 0; i < totalEntries && ptr + 46 <= buf.length; i += 1) {
    if (buf.readUInt32LE(ptr) !== 0x02014b50) break;
    const compSize = buf.readUInt32LE(ptr + 20);
    const uncompSize = buf.readUInt32LE(ptr + 24);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const entryName = buf.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf8');
    entries.push(entryName);

    // ZIP Slip detection
    const normalized = entryName.replace(/\\/g, '/');
    if (
      normalized.includes('../') ||
      normalized.startsWith('/') ||
      /^[a-zA-Z]:/.test(normalized) ||
      entryName.includes('\0')
    ) {
      findings.push({
        severity: 'CRITICAL',
        code: 'ZIP_SLIP_DETECTED',
        messageAr: `تم اكتشاف محاولة ZIP Slip داخل الأرشيف: ${entryName}`,
      });
    }

    // Compression bomb ratio guard
    if (compSize > 0 && uncompSize / compSize > 100 && uncompSize > 10 * 1024 * 1024) {
      findings.push({
        severity: 'CRITICAL',
        code: 'ZIP_BOMB_SUSPECTED',
        messageAr: `نسبة ضغط خطرة (ZIP Bomb) للملف: ${entryName}`,
      });
    }

    // Blocked executable extensions inside archive
    const innerExt = path.extname(normalized.toLowerCase());
    if (BLOCKED_EXTENSIONS.has(innerExt)) {
      findings.push({
        severity: 'CRITICAL',
        code: 'ZIP_EXECUTABLE_BLOCKED',
        messageAr: `يحتوي الأرشيف على ملف تنفيذي محظور: ${entryName}`,
      });
    }

    ptr += 46 + nameLen + extraLen + commentLen;
  }

  return {
    ok: !findings.some((f) => f.severity === 'CRITICAL'),
    entries,
    findings,
  };
}

function scanTextContentForSecretsAndRisks(
  text: string,
  extension: string,
  category: IntegrationFileCategory
): SecurityScanFinding[] {
  const findings: SecurityScanFinding[] = [];

  // 1. Private keys / mnemonics / exposed secrets
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/i.test(text)) {
    findings.push({
      severity: 'CRITICAL',
      code: 'PRIVATE_KEY_LEAK',
      messageAr: 'تم اكتشاف مفتاح خاص (PEM Private Key) داخل الملف — مرفوض نهائياً.',
    });
  }
  if (/(TRON_HOT_WALLET_PRIVATE_KEY|PRIVATE_KEY)\s*[:=]\s*["']?(0x)?[0-9a-fA-F]{64}["']?/i.test(text)) {
    findings.push({
      severity: 'CRITICAL',
      code: 'RAW_HEX_PRIVATE_KEY_LEAK',
      messageAr: 'تم اكتشاف مفتاح خاص سداسي عشري مكشوف داخل الملف — مرفوض نهائياً.',
    });
  }
  if (/(TRON_HD_MNEMONIC|SEED_PHRASE|MNEMONIC)\s*[:=]\s*["']?[a-z]+(\s+[a-z]+){11,23}["']?/i.test(text)) {
    findings.push({
      severity: 'CRITICAL',
      code: 'MNEMONIC_SEED_LEAK',
      messageAr: 'تم اكتشاف عبارة استرداد (Seed Phrase / Mnemonic) داخل الملف — مرفوض نهائياً.',
    });
  }
  if (/(TRON_PRO_API_KEY|TRON_NILE_API_KEY|TRON_MAINNET_API_KEY|TRONGRID_API_KEY|TRON_SIGNER_SECRET)\s*[:=]\s*["']?[a-f0-9-]{20,}["']?/i.test(text)) {
    findings.push({
      severity: 'CRITICAL',
      code: 'EXPOSED_API_SECRET',
      messageAr: 'تم اكتشاف مفتاح API أو سر توقيع مكشوف داخل الملف. أزل الأسرار قبل الرفع.',
    });
  }

  // 2. Destructive SQL detection
  if (extension === '.sql') {
    const stripped = text.replace(/--.*$/gm, '');
    if (/\b(DROP\s+TABLE|DROP\s+DATABASE|TRUNCATE\s+TABLE|DELETE\s+FROM)\b/i.test(stripped)) {
      findings.push({
        severity: 'CRITICAL',
        code: 'SQL_DESTRUCTIVE_STATEMENT',
        messageAr: 'يحتوي ملف SQL على أوامر حذف خطرة (DROP/DELETE/TRUNCATE) — لن يُنفذ تلقائياً.',
      });
    } else {
      findings.push({
        severity: 'INFO',
        code: 'SQL_ADDITIVE_ONLY',
        messageAr: 'تم فحص ملف SQL — لا يحتوي على أوامر حذف خطرة (يبقى قيد المراجعة ولا يُنفذ تلقائياً).',
      });
    }
  }

  // 3. Network/Contract cross-contamination check
  if (text.includes('nile.trongrid.io') && text.includes(OFFICIAL_MAINNET_USDT_CONTRACT)) {
    findings.push({
      severity: 'WARNING',
      code: 'MAINNET_CONTRACT_NEAR_NILE',
      messageAr: 'تحذير: يحتوي الملف على رابط Nile مع عنوان عقد USDT الرسمي لـ Mainnet — تأكد من عدم خلط الشبكتين.',
    });
  }

  if (category === 'SECURE_SIGNER_HSM_MPC' && /SIGNER_DISABLED\s*[:=]\s*false/i.test(text)) {
    findings.push({
      severity: 'WARNING',
      code: 'SIGNER_ENABLE_FLAG_FOUND',
      messageAr: 'ملاحظة: يحتوي الملف على SIGNER_DISABLED=false — لن يُفعَّل تلقائياً دون استكمال اختبارات التوقيع.',
    });
  }

  return findings;
}

export class TronIntegrationFilesService {
  private readonly storageDir: string;
  private readonly metaPath: string;
  private readonly memoryOnly: boolean;
  private readonly memoryBlobs = new Map<string, Buffer>();
  private readonly downloadTokenSecret: string;
  private state: PersistedFilesState;

  constructor(options?: { storageDir?: string; metaPath?: string; maxFileSizeBytes?: number }) {
    this.storageDir = options?.storageDir ?? DEFAULT_STORAGE_DIR;
    this.metaPath = options?.metaPath ?? DEFAULT_META_PATH;
    this.memoryOnly = this.metaPath === ':memory:';
    this.downloadTokenSecret = process.env.RUKN_HMAC_SECRET || crypto.randomBytes(32).toString('hex');
    this.state = this.loadState(options?.maxFileSizeBytes ?? DEFAULT_MAX_SIZE_BYTES);
    if (!this.memoryOnly && !fs.existsSync(this.storageDir)) {
      fs.mkdirSync(this.storageDir, { recursive: true, mode: 0o700 });
    }
  }

  private loadState(defaultMax: number): PersistedFilesState {
    if (this.memoryOnly) {
      return { version: 1, maxFileSizeBytes: defaultMax, files: [], auditLogs: [] };
    }
    try {
      if (!fs.existsSync(this.metaPath)) {
        return { version: 1, maxFileSizeBytes: defaultMax, files: [], auditLogs: [] };
      }
      const raw = fs.readFileSync(this.metaPath, 'utf8').trim();
      if (!raw) return { version: 1, maxFileSizeBytes: defaultMax, files: [], auditLogs: [] };
      const parsed = decryptAesGcmJson<PersistedFilesState>(raw);
      if (!parsed || !Array.isArray(parsed.files)) {
        return { version: 1, maxFileSizeBytes: defaultMax, files: [], auditLogs: [] };
      }
      return {
        version: 1,
        maxFileSizeBytes: parsed.maxFileSizeBytes || defaultMax,
        files: parsed.files,
        auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
      };
    } catch {
      return { version: 1, maxFileSizeBytes: defaultMax, files: [], auditLogs: [] };
    }
  }

  private saveState(): void {
    if (this.memoryOnly) return;
    try {
      const sealed = encryptAesGcmJson(this.state);
      const tmp = `${this.metaPath}.tmp`;
      fs.writeFileSync(tmp, sealed, { mode: 0o600 });
      fs.renameSync(tmp, this.metaPath);
    } catch {
      // Keep memory consistent
    }
  }

  private writeBlob(storageKey: string, buf: Buffer): void {
    if (this.memoryOnly) {
      this.memoryBlobs.set(storageKey, buf);
      return;
    }
    const baseDir = path.resolve(this.storageDir);
    const target = path.resolve(baseDir, path.basename(storageKey));
    if (!target.startsWith(baseDir + path.sep)) {
      throw new Error('مسار تخزين غير آمن');
    }
    fs.writeFileSync(target, buf, { mode: 0o600 });
  }

  private readBlob(storageKey: string): Buffer | null {
    if (this.memoryOnly) {
      return this.memoryBlobs.get(storageKey) || null;
    }
    const baseDir = path.resolve(this.storageDir);
    const target = path.resolve(baseDir, path.basename(storageKey));
    if (!target.startsWith(baseDir + path.sep) || !fs.existsSync(target)) {
      return null;
    }
    return fs.readFileSync(target);
  }

  private addAudit(
    actorUid: string,
    actorEmail: string,
    action: string,
    detailAr: string,
    file?: { id: string; fileName: string }
  ): void {
    this.state.auditLogs.unshift({
      id: crypto.randomUUID(),
      fileId: file?.id,
      fileName: file?.fileName,
      actorUid,
      actorEmail,
      action,
      detailAr,
      createdAt: new Date().toISOString(),
    });
    if (this.state.auditLogs.length > 600) this.state.auditLogs.length = 600;
    this.saveState();
  }

  getOverview() {
    return {
      maxFileSizeBytes: this.state.maxFileSizeBytes,
      allowedExtensions: Array.from(ALLOWED_EXTENSIONS),
      categories: Object.entries(INTEGRATION_FILE_CATEGORY_LABELS_AR).map(([code, labelAr]) => ({
        code,
        labelAr,
      })),
      files: this.state.files.map((f) => ({
        ...f,
        statusLabelAr: INTEGRATION_FILE_STATUS_LABELS_AR[f.status],
        categoryLabelAr: INTEGRATION_FILE_CATEGORY_LABELS_AR[f.category],
      })),
      auditLogs: this.state.auditLogs.slice(0, 80),
      securityNoticeAr:
        'رفع ملفات الربط أو اعتمادها لا يعني أن الخدمة أصبحت متصلة أو أن السحب أصبح مفعلاً — يظل SIGNER_DISABLED=true وTRON_WITHDRAWALS_ENABLED=false حتى اجتياز جميع بوابات الجاهزية.',
    };
  }

  uploadFile(params: {
    fileName: string;
    mimeType?: string;
    contentBase64: string;
    category: IntegrationFileCategory;
    actorUid: string;
    actorEmail: string;
  }): IntegrationFileRecord {
    const cleanName = sanitizeFileName(params.fileName);
    const ext = getNormalizedExtension(cleanName);
    if (BLOCKED_EXTENSIONS.has(ext) || !ALLOWED_EXTENSIONS.has(ext)) {
      throw new Error(`نوع الملف (${ext || 'غير معروف'}) غير مسموح به. الأنواع المسموحة: ZIP, TS, JS, JSON, SQL, ENV.example, MD, TXT.`);
    }

    const buf = Buffer.from(String(params.contentBase64 || ''), 'base64');
    if (buf.length === 0) {
      throw new Error('محتوى الملف فارغ');
    }
    if (buf.length > this.state.maxFileSizeBytes) {
      throw new Error(`حجم الملف يتجاوز الحد الأقصى المسموح (${Math.round(this.state.maxFileSizeBytes / (1024 * 1024))} MB).`);
    }
    if (isExecutableMagic(buf)) {
      this.addAudit(params.actorUid, params.actorEmail, 'FILE_EXECUTABLE_BLOCKED', `تم حظر ملف تنفيذي مموه: ${cleanName}`);
      throw new Error('تم اكتشاف بصمة ملف تنفيذي خطرة — تم حظر الرفع.');
    }

    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    const now = new Date().toISOString();
    const existing = this.state.files.find(
      (f) => f.fileName === cleanName && f.category === params.category && f.status !== 'ARCHIVED'
    );
    const nextVersion = existing ? existing.currentVersion + 1 : 1;
    const storageKey = `${crypto.randomUUID()}_v${nextVersion}${ext === '.env.example' ? '.txt' : ext}`;
    this.writeBlob(storageKey, buf);

    const ver: IntegrationFileVersion = {
      version: nextVersion,
      sha256,
      sizeBytes: buf.length,
      storageKey,
      uploadedBy: params.actorUid,
      uploadedByEmail: params.actorEmail,
      uploadedAt: now,
      status: 'PENDING_SCAN',
      findings: [],
    };

    if (existing) {
      existing.versions.unshift(ver);
      existing.currentVersion = nextVersion;
      existing.sizeBytes = buf.length;
      existing.sha256 = sha256;
      existing.status = 'PENDING_SCAN';
      existing.linkState = 'QUARANTINED';
      existing.uploadedBy = params.actorUid;
      existing.uploadedByEmail = params.actorEmail;
      existing.updatedAt = now;
      this.addAudit(
        params.actorUid,
        params.actorEmail,
        'FILE_VERSION_UPLOADED',
        `تم رفع الإصدار v${nextVersion} إلى منطقة الحجر بانتظار الفحص.`,
        { id: existing.id, fileName: cleanName }
      );
      return { ...existing };
    }

    const record: IntegrationFileRecord = {
      id: `tif_${crypto.randomBytes(8).toString('hex')}`,
      fileName: cleanName,
      extension: ext,
      mimeType: sanitizePlainText(params.mimeType || 'application/octet-stream', 100),
      category: params.category,
      currentVersion: 1,
      status: 'PENDING_SCAN',
      linkState: 'QUARANTINED',
      sizeBytes: buf.length,
      sha256,
      uploadedBy: params.actorUid,
      uploadedByEmail: params.actorEmail,
      uploadedAt: now,
      updatedAt: now,
      versions: [ver],
    };
    this.state.files.unshift(record);
    this.addAudit(
      params.actorUid,
      params.actorEmail,
      'FILE_UPLOADED_QUARANTINED',
      `تم رفع الملف إلى منطقة الحجر الأمني (بانتظار الفحص).`,
      { id: record.id, fileName: record.fileName }
    );
    return { ...record };
  }

  /**
   * Performs security + compatibility scan on quarantined file.
   * NEVER executes uploaded code or SQL!
   */
  scanFile(fileId: string, actorUid: string, actorEmail: string): IntegrationFileRecord {
    const file = this.state.files.find((f) => f.id === fileId);
    if (!file) throw new Error('الملف غير موجود');
    const latestVer = file.versions[0];
    const buf = this.readBlob(latestVer.storageKey);
    if (!buf) throw new Error('تعذر قراءة نسخة الملف من منطقة الحجر');

    file.status = 'SCANNING';
    latestVer.status = 'SCANNING';

    let findings: SecurityScanFinding[] = [];
    let zipEntries: string[] | undefined;

    if (file.extension === '.zip') {
      const z = inspectZipEntries(buf);
      zipEntries = z.entries;
      findings = findings.concat(z.findings);
    } else {
      const text = buf.toString('utf8');
      findings = findings.concat(scanTextContentForSecretsAndRisks(text, file.extension, file.category));
    }

    const hasCritical = findings.some((f) => f.severity === 'CRITICAL');
    const changePlanItems: string[] = [];
    if (!hasCritical) {
      changePlanItems.push(`فحص توافق التصنيف: ${INTEGRATION_FILE_CATEGORY_LABELS_AR[file.category]}`);
      changePlanItems.push('لن يتم استبدال أي ملف إنتاج تلقائياً — يُحفظ كمرجع معتمد للمراجعة.');
      if (file.extension === '.sql') {
        changePlanItems.push('مراجعة ترحيل SQL في بيئة منفصلة (Staging) قبل أي تنفيذ.');
      }
      if (file.category === 'SECURE_SIGNER_HSM_MPC') {
        changePlanItems.push('التحقق المستمر من بقاء SIGNER_DISABLED=true حتى اختبار الاتصال الفعلي.');
      }
    }

    latestVer.findings = findings;
    latestVer.zipEntries = zipEntries;
    latestVer.changePlanItems = changePlanItems;
    latestVer.compatibilitySummaryAr = hasCritical
      ? 'فشل الفحص الأمني — تم إيقاف الاعتماد تلقائياً حتى إزالة المخاطر الحرجة.'
      : 'اجتاز الفحص الأمني الأولي ولا توجد أسرار مكشوفة أو أوامر خطرة.';

    file.status = hasCritical ? 'SCAN_FAILED' : 'PENDING_APPROVAL';
    latestVer.status = file.status;
    file.linkState = hasCritical ? 'QUARANTINED' : 'READY_TO_LINK';
    file.updatedAt = new Date().toISOString();

    this.addAudit(
      actorUid,
      actorEmail,
      hasCritical ? 'FILE_SCAN_FAILED' : 'FILE_SCAN_PASSED',
      latestVer.compatibilitySummaryAr,
      { id: file.id, fileName: file.fileName }
    );
    return { ...file };
  }

  approveFile(fileId: string, actorUid: string, actorEmail: string): IntegrationFileRecord {
    const file = this.state.files.find((f) => f.id === fileId);
    if (!file) throw new Error('الملف غير موجود');
    if (file.status !== 'PENDING_APPROVAL' && file.status !== 'SCAN_PASSED') {
      throw new Error('لا يمكن اعتماد ملف لم يجتز الفحص الأمني بعد.');
    }
    const now = new Date().toISOString();
    file.status = 'APPROVED';
    file.linkState = 'APPROVED_REFERENCE';
    file.approvedBy = actorEmail;
    file.approvedAt = now;
    file.updatedAt = now;
    file.versions[0].status = 'APPROVED';
    this.addAudit(
      actorUid,
      actorEmail,
      'FILE_APPROVED',
      `تم اعتماد الإصدار v${file.currentVersion} كمرجع تكامل دون تعديل ملفات الإنتاج أو تشغيل SQL تلقائياً.`,
      { id: file.id, fileName: file.fileName }
    );
    return { ...file };
  }

  rejectFile(fileId: string, reason: string, actorUid: string, actorEmail: string): IntegrationFileRecord {
    const file = this.state.files.find((f) => f.id === fileId);
    if (!file) throw new Error('الملف غير موجود');
    file.status = 'REJECTED';
    file.linkState = 'NOT_LINKED';
    file.rejectionReason = sanitizePlainText(reason || 'مرفوض أمنياً من الإدارة', 240);
    file.updatedAt = new Date().toISOString();
    file.versions[0].status = 'REJECTED';
    this.addAudit(actorUid, actorEmail, 'FILE_REJECTED', file.rejectionReason, {
      id: file.id,
      fileName: file.fileName,
    });
    return { ...file };
  }

  archiveFile(fileId: string, actorUid: string, actorEmail: string): IntegrationFileRecord {
    const file = this.state.files.find((f) => f.id === fileId);
    if (!file) throw new Error('الملف غير موجود');
    file.status = 'ARCHIVED';
    file.linkState = 'NOT_LINKED';
    file.updatedAt = new Date().toISOString();
    this.addAudit(actorUid, actorEmail, 'FILE_ARCHIVED', 'تمت أرشفة الملف وإزالته من قائمة الملفات المعتمدة دون حذف السجل.', {
      id: file.id,
      fileName: file.fileName,
    });
    return { ...file };
  }

  rollbackToVersion(fileId: string, targetVersion: number, actorUid: string, actorEmail: string): IntegrationFileRecord {
    const file = this.state.files.find((f) => f.id === fileId);
    if (!file) throw new Error('الملف غير موجود');
    const found = file.versions.find((v) => v.version === targetVersion);
    if (!found) throw new Error(`الإصدار v${targetVersion} غير موجود`);
    if (found.status === 'SCAN_FAILED' || found.status === 'REJECTED') {
      throw new Error('لا يمكن الرجوع إلى إصدار فشل في الفحص الأمني أو مرفوض.');
    }
    const now = new Date().toISOString();
    // Create non-destructive pointer copy as new current version
    const rolled: IntegrationFileVersion = {
      ...found,
      version: file.currentVersion + 1,
      uploadedAt: now,
      uploadedBy: actorUid,
      uploadedByEmail: actorEmail,
      compatibilitySummaryAr: `تم الرجوع إلى محتوى الإصدار v${targetVersion}.`,
    };
    file.versions.unshift(rolled);
    file.currentVersion = rolled.version;
    file.sha256 = rolled.sha256;
    file.sizeBytes = rolled.sizeBytes;
    file.status = rolled.status;
    file.updatedAt = now;
    this.addAudit(actorUid, actorEmail, 'FILE_ROLLED_BACK', `تم الرجوع إلى الإصدار السابق v${targetVersion} (كإصدار v${rolled.version}).`, {
      id: file.id,
      fileName: file.fileName,
    });
    return { ...file };
  }

  compareLatestWithPrevious(fileId: string) {
    const file = this.state.files.find((f) => f.id === fileId);
    if (!file) throw new Error('الملف غير موجود');
    const latest = file.versions[0];
    const prev = file.versions[1] || null;
    return {
      fileName: file.fileName,
      latestVersion: latest.version,
      previousVersion: prev ? prev.version : null,
      changed: prev ? latest.sha256 !== prev.sha256 : true,
      latestSha256: latest.sha256,
      previousSha256: prev ? prev.sha256 : null,
      sizeDeltaBytes: prev ? latest.sizeBytes - prev.sizeBytes : latest.sizeBytes,
    };
  }

  issueDownloadToken(fileId: string, actorUid: string, actorEmail: string): { token: string; expiresAtIso: string } {
    const file = this.state.files.find((f) => f.id === fileId);
    if (!file) throw new Error('الملف غير موجود');
    const exp = Date.now() + 5 * 60 * 1000;
    const payload = Buffer.from(JSON.stringify({ fileId, version: file.currentVersion, exp, actorUid })).toString('base64url');
    const sig = crypto.createHmac('sha256', this.downloadTokenSecret).update(payload).digest('base64url');
    this.addAudit(actorUid, actorEmail, 'FILE_DOWNLOAD_TOKEN_ISSUED', 'إصدار رابط تنزيل مؤقت (صلاحية 5 دقائق).', {
      id: file.id,
      fileName: file.fileName,
    });
    return { token: `${payload}.${sig}`, expiresAtIso: new Date(exp).toISOString() };
  }

  resolveDownloadToken(token: string): { fileName: string; buffer: Buffer; mimeType: string } {
    const parts = String(token || '').split('.');
    if (parts.length !== 2) throw new Error('رمز التنزيل غير صالح');
    const [payload, sig] = parts;
    const expected = crypto.createHmac('sha256', this.downloadTokenSecret).update(payload).digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      throw new Error('توقيع رابط التنزيل غير صالح');
    }
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      fileId: string;
      version: number;
      exp: number;
    };
    if (!parsed.exp || Date.now() > parsed.exp) {
      throw new Error('انتهت صلاحية رابط التنزيل المؤقت');
    }
    const file = this.state.files.find((f) => f.id === parsed.fileId);
    if (!file) throw new Error('الملف غير موجود');
    const ver = file.versions.find((v) => v.version === parsed.version) || file.versions[0];
    const buf = this.readBlob(ver.storageKey);
    if (!buf) throw new Error('نسخة الملف غير متوفرة');
    return { fileName: file.fileName, buffer: buf, mimeType: file.mimeType };
  }
}

export const defaultTronIntegrationFilesService = new TronIntegrationFilesService();
