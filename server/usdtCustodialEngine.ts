import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  assertValidTronAddress,
  deriveTronAddressFromPrivateKeyHex,
  deriveTronAddressFromXpub,
  deriveTronDepositAddressFromMnemonic,
  isValidTronAddress,
  signTronTransaction,
  validateBip39Mnemonic,
  validateTronXpub,
} from './tronCrypto.ts';
import { TronGridClient, type TronGridHealthResult } from './tronGridClient.ts';
import { decryptAesGcmJson, encryptAesGcmJson, getVaultSecretValues } from './securityEngine.ts';
import {
  computeBpsFeeMicro,
  formatMicroToUsdt,
  maskTronAddress,
  parseUsdtToMicro,
  TRON_NETWORK_META,
  type CryptoTxLifecycleStatus,
  type TronNetworkCode,
} from '../src/lib/usdtUtils.ts';
import type {
  CryptoAuditLogRecord,
  CryptoDepositRecord,
  CryptoLedgerEntryRecord,
  CryptoNetworkSettingsRecord,
  CryptoProviderEventRecord,
  CryptoTransactionRecord,
  CryptoWithdrawalRecord,
  CustodyProviderType,
  DepositAddressRecord,
  FinancialSourceType,
  UsdtAccountRecord,
  UsdtUserDirectoryEntry,
} from './usdtTypes.ts';
import {
  EXTERNAL_WITHDRAWAL_MESSAGES_AR,
  sharedExternalWithdrawalConfig,
} from './services/withdrawals/externalWithdrawalConfig.ts';

interface PersistedUsdtState {
  version: number;
  activeNetwork: TronNetworkCode;
  nextDerivationIndexByNet: Record<TronNetworkCode, number>;
  networkSettings: Record<TronNetworkCode, CryptoNetworkSettingsRecord>;
  accounts: UsdtAccountRecord[];
  depositAddresses: DepositAddressRecord[];
  ledgerEntries: CryptoLedgerEntryRecord[];
  transactions: CryptoTransactionRecord[];
  deposits: CryptoDepositRecord[];
  withdrawals: CryptoWithdrawalRecord[];
  providerEvents: CryptoProviderEventRecord[];
  auditLogs: CryptoAuditLogRecord[];
  directory: UsdtUserDirectoryEntry[];
}

export interface UsdtRuntimeCustodyConfig {
  xpub?: string;
  mnemonic?: string;
  hotWalletPrivateKeyHex?: string;
  hotWalletAddress?: string;
  trongridApiKey?: string;
  custodyMode: 'WATCH_ONLY' | 'HOT_KEY_SIGNING' | 'UNCONFIGURED' | 'HD_WALLET_NOT_CONFIGURED';
  hasDepositDerivation: boolean;
  hasWithdrawalSigner: boolean;
  derivationSource: CustodyProviderType | 'NONE';
  hdWalletStatus: 'READY' | 'HD_WALLET_NOT_CONFIGURED';
  hdWalletErrorCode?: string;
  hdWalletReasonAr?: string;
}

const DEFAULT_STATE_PATH = '/tmp/rukn_usdt_custodial_v1.enc';
export const USDT_VAULT_ENTRY_ID = 'usdt_tron_custody';

function createDefaultNetworkSettings(networkCode: TronNetworkCode, isActive: boolean): CryptoNetworkSettingsRecord {
  const meta = TRON_NETWORK_META[networkCode];
  return {
    assetCode: 'USDT',
    networkCode,
    tokenContractAddress: meta.defaultUsdtContract,
    trongridBaseUrl: meta.trongridBaseUrl,
    tronscanBaseUrl: meta.tronscanBaseUrl,
    isActive,
    depositsEnabled: true,
    withdrawalsEnabled: false,
    internalTransfersEnabled: true,
    emergencyWithdrawalStop: true,
    withdrawalMode: 'AUTO',
    kycRequiredForWithdrawal: true,
    requiredConfirmations: meta.defaultConfirmations,
    minDepositMicro: '1000000', // 1 USDT
    minWithdrawalMicro: '5000000', // 5 USDT
    maxWithdrawalMicro: '10000000000', // 10,000 USDT
    dailyWithdrawalLimitMicro: '25000000000', // 25,000 USDT
    maxDailyWithdrawalCount: 10,
    networkFeeMicro: '1000000', // 1 USDT
    serviceFeeMicro: '500000', // 0.5 USDT
    serviceFeeBps: 0,
    hotWalletAddress: '',
    lastScannedBlock: 0,
    lastScannedTimestampMs: 0,
    updatedAt: new Date().toISOString(),
  };
}

function createInitialState(): PersistedUsdtState {
  const envNet = String(process.env.TRON_NETWORK || 'TRON_NILE').toUpperCase();
  const activeNetwork: TronNetworkCode = envNet === 'TRON_MAINNET' ? 'TRON_MAINNET' : 'TRON_NILE';
  return {
    version: 1,
    activeNetwork,
    nextDerivationIndexByNet: { TRON_NILE: 0, TRON_MAINNET: 0 },
    networkSettings: {
      TRON_NILE: createDefaultNetworkSettings('TRON_NILE', activeNetwork === 'TRON_NILE'),
      TRON_MAINNET: createDefaultNetworkSettings('TRON_MAINNET', activeNetwork === 'TRON_MAINNET'),
    },
    accounts: [],
    depositAddresses: [],
    ledgerEntries: [],
    transactions: [],
    deposits: [],
    withdrawals: [],
    providerEvents: [],
    auditLogs: [],
    directory: [],
  };
}

function getDedicatedEncryptionKey(): Buffer | undefined {
  const raw = String(process.env.USDT_ENCRYPTION_KEY || '').trim();
  if (!raw) return undefined;
  return crypto.createHash('sha256').update(`RUKN_USDT_STATE:${raw}`).digest();
}

function generateRef(prefix: string): string {
  const datePart = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `${prefix}-${datePart}-${rand}`;
}

function sanitizeCsvCell(val: string | number | undefined | null): string {
  const s = String(val ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

function verifyBalancedJournal(entries: Array<{ direction: 'DEBIT' | 'CREDIT'; amountMicro: string }>): void {
  let debit = 0n;
  let credit = 0n;
  for (const e of entries) {
    const amt = BigInt(e.amountMicro);
    if (amt <= 0n) {
      throw new Error('قيد محاسبي غير صالح: القيمة يجب أن تكون موجبة');
    }
    if (e.direction === 'DEBIT') debit += amt;
    else credit += amt;
  }
  if (debit <= 0n || debit !== credit) {
    throw new Error(
      `فشل توازن القيد المزدوج (Double-Entry): المدين=${debit.toString()} لا يساوي الدائن=${credit.toString()}`
    );
  }
}

export class UsdtCustodialEngine {
  private readonly filePath: string;
  private readonly fetchImpl: typeof fetch;
  private readonly custodyOverride?: Partial<UsdtRuntimeCustodyConfig>;
  private state: PersistedUsdtState;
  private mutexChain: Promise<void> = Promise.resolve();
  private lastTronGridHealth: TronGridHealthResult | null = null;
  private monitorIntervalHandle: ReturnType<typeof setInterval> | null = null;
  private monitorRunning = false;

  constructor(options?: {
    filePath?: string;
    fetchImpl?: typeof fetch;
    custodyOverride?: Partial<UsdtRuntimeCustodyConfig>;
  }) {
    this.filePath = options?.filePath ?? DEFAULT_STATE_PATH;
    this.fetchImpl = options?.fetchImpl ?? fetch;
    this.custodyOverride = options?.custodyOverride;
    this.state = this.loadState();
  }

  private loadState(): PersistedUsdtState {
    if (this.filePath === ':memory:') {
      const mem = createInitialState();
      mem.networkSettings.TRON_NILE.emergencyWithdrawalStop = false;
      mem.networkSettings.TRON_MAINNET.emergencyWithdrawalStop = false;
      return mem;
    }
    try {
      if (!fs.existsSync(this.filePath)) return createInitialState();
      const raw = fs.readFileSync(this.filePath, 'utf8').trim();
      if (!raw) return createInitialState();
      const parsed = decryptAesGcmJson<PersistedUsdtState>(raw, getDedicatedEncryptionKey());
      if (!parsed || typeof parsed !== 'object' || !parsed.networkSettings) {
        return createInitialState();
      }
      return parsed;
    } catch {
      return createInitialState();
    }
  }

  private saveState(): void {
    if (this.filePath === ':memory:') return;
    try {
      const sealed = encryptAesGcmJson(this.state, getDedicatedEncryptionKey());
      const tmpPath = `${this.filePath}.tmp`;
      fs.writeFileSync(tmpPath, sealed, { mode: 0o600 });
      fs.renameSync(tmpPath, this.filePath);
    } catch {
      // Keep in-memory state consistent if filesystem is read-only
    }
  }

  private async runAtomic<T>(fn: () => Promise<T> | T): Promise<T> {
    let release!: () => void;
    const prev = this.mutexChain;
    this.mutexChain = new Promise<void>((res) => {
      release = res;
    });
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  private appendAudit(entry: Omit<CryptoAuditLogRecord, 'id' | 'createdAt'>): void {
    this.state.auditLogs.unshift({
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      ...entry,
    });
    if (this.state.auditLogs.length > 500) {
      this.state.auditLogs = this.state.auditLogs.slice(0, 500);
    }
  }

  private appendProviderEvent(entry: Omit<CryptoProviderEventRecord, 'id' | 'createdAt'>): boolean {
    const dup = this.state.providerEvents.some(
      (e) =>
        e.providerName === entry.providerName &&
        e.networkCode === entry.networkCode &&
        e.externalEventId === entry.externalEventId
    );
    if (dup) return false;
    this.state.providerEvents.unshift({
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      ...entry,
    });
    if (this.state.providerEvents.length > 500) {
      this.state.providerEvents = this.state.providerEvents.slice(0, 500);
    }
    return true;
  }

  private appendJournal(
    entries: Array<Omit<CryptoLedgerEntryRecord, 'id' | 'journalId' | 'createdAt'>>
  ): string {
    verifyBalancedJournal(entries);
    const journalId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    for (const e of entries) {
      this.state.ledgerEntries.push({
        ...e,
        id: crypto.randomUUID(),
        journalId,
        createdAt: nowIso,
      });
    }
    return journalId;
  }

  getCustodyConfig(): UsdtRuntimeCustodyConfig {
    const vaulted = getVaultSecretValues(USDT_VAULT_ENTRY_ID) || {};
    const xpub = (
      this.custodyOverride?.xpub ??
      vaulted.TRON_HD_XPUB ??
      process.env.TRON_HD_XPUB ??
      ''
    ).trim();
    const mnemonic = (
      this.custodyOverride?.mnemonic ??
      vaulted.TRON_HD_MNEMONIC ??
      process.env.TRON_HD_MNEMONIC ??
      ''
    ).trim();
    const hotWalletPrivateKeyHex = (
      this.custodyOverride?.hotWalletPrivateKeyHex ??
      vaulted.TRON_HOT_WALLET_PRIVATE_KEY ??
      process.env.TRON_HOT_WALLET_PRIVATE_KEY ??
      ''
    ).trim();
    const trongridApiKey = (
      this.custodyOverride?.trongridApiKey ??
      vaulted.TRONGRID_API_KEY ??
      process.env.TRONGRID_API_KEY ??
      ''
    ).trim();

    let hotWalletAddress = (
      this.custodyOverride?.hotWalletAddress ??
      vaulted.TRON_HOT_WALLET_ADDRESS ??
      this.state.networkSettings[this.state.activeNetwork].hotWalletAddress ??
      process.env.TRON_HOT_WALLET_ADDRESS ??
      ''
    ).trim();

    if (!hotWalletAddress && /^[0-9a-fA-F]{64}$/.test(hotWalletPrivateKeyHex)) {
      try {
        hotWalletAddress = deriveTronAddressFromPrivateKeyHex(hotWalletPrivateKeyHex).address;
      } catch {
        hotWalletAddress = '';
      }
    }

    const xpubCheck = xpub ? validateTronXpub(xpub) : null;
    const hasValidXpub = Boolean(xpubCheck?.valid);
    const hasValidMnemonic = Boolean(mnemonic && validateBip39Mnemonic(mnemonic));
    const hasWithdrawalSigner = /^[0-9a-fA-F]{64}$/.test(hotWalletPrivateKeyHex);

    const derivationSource: CustodyProviderType | 'NONE' = hasValidXpub
      ? 'HD_XPUB'
      : hasValidMnemonic
      ? 'HD_MNEMONIC_ENV'
      : 'NONE';

    const hdWalletStatus: 'READY' | 'HD_WALLET_NOT_CONFIGURED' =
      hasValidXpub || hasValidMnemonic ? 'READY' : 'HD_WALLET_NOT_CONFIGURED';

    const custodyMode: UsdtRuntimeCustodyConfig['custodyMode'] = hasWithdrawalSigner
      ? 'HOT_KEY_SIGNING'
      : hasValidXpub || hasValidMnemonic
      ? 'WATCH_ONLY'
      : 'HD_WALLET_NOT_CONFIGURED';

    return {
      xpub: hasValidXpub ? xpub : undefined,
      mnemonic: hasValidMnemonic ? mnemonic : undefined,
      hotWalletPrivateKeyHex: hotWalletPrivateKeyHex || undefined,
      hotWalletAddress: hotWalletAddress || undefined,
      trongridApiKey: trongridApiKey || undefined,
      custodyMode,
      hasDepositDerivation: hasValidXpub || hasValidMnemonic,
      hasWithdrawalSigner,
      derivationSource,
      hdWalletStatus,
      hdWalletErrorCode: !hasValidXpub && xpubCheck ? xpubCheck.code : undefined,
      hdWalletReasonAr:
        !hasValidXpub && !hasValidMnemonic
          ? xpubCheck?.reasonAr || 'HD_WALLET_NOT_CONFIGURED: مفتاح TRON_HD_XPUB غير مضبوط أو غير صالح.'
          : undefined,
    };
  }

  getPublicCustodyStatus() {
    const cfg = this.getCustodyConfig();
    return {
      custodyMode: cfg.custodyMode,
      hasDepositDerivation: cfg.hasDepositDerivation,
      hasWithdrawalSigner: cfg.hasWithdrawalSigner,
      derivationSource: cfg.derivationSource,
      hdWalletStatus: cfg.hdWalletStatus,
      hdWalletErrorCode: cfg.hdWalletErrorCode,
      hdWalletReasonAr: cfg.hdWalletReasonAr,
      hasTronGridApiKey: Boolean(cfg.trongridApiKey),
      hotWalletAddress: cfg.hotWalletAddress || null,
    };
  }

  getActiveNetwork(): TronNetworkCode {
    return this.state.activeNetwork;
  }

  private applyCanonicalPolicyOverlay(s: CryptoNetworkSettingsRecord): CryptoNetworkSettingsRecord {
    if (this.filePath === ':memory:') return { ...s };
    const policy = sharedExternalWithdrawalConfig.get();
    return {
      ...s,
      withdrawalsEnabled: policy.external_withdrawals_enabled,
      emergencyWithdrawalStop: policy.external_withdrawals_emergency_stop,
      withdrawalMode: policy.approval_policy === 'AUTO_WITH_RISK_CONTROLS' ? 'AUTO' : 'MANUAL_APPROVAL',
    };
  }

  getNetworkSettings(networkCode?: TronNetworkCode): CryptoNetworkSettingsRecord {
    const net = networkCode || this.state.activeNetwork;
    return this.applyCanonicalPolicyOverlay(this.state.networkSettings[net]);
  }

  getAllNetworkSettings(): Record<TronNetworkCode, CryptoNetworkSettingsRecord> {
    return {
      TRON_NILE: this.applyCanonicalPolicyOverlay(this.state.networkSettings.TRON_NILE),
      TRON_MAINNET: this.applyCanonicalPolicyOverlay(this.state.networkSettings.TRON_MAINNET),
    };
  }

  createTronGridClient(networkCode?: TronNetworkCode): TronGridClient {
    const net = networkCode || this.state.activeNetwork;
    const settings = this.state.networkSettings[net];
    const custody = this.getCustodyConfig();
    const envBase =
      net === this.state.activeNetwork ? String(process.env.TRONGRID_BASE_URL || '').trim() : '';
    return new TronGridClient(
      {
        networkCode: net,
        baseUrl: envBase || settings.trongridBaseUrl,
        apiKey: custody.trongridApiKey,
      },
      this.fetchImpl
    );
  }

  async testTronGridConnection(networkCode?: TronNetworkCode): Promise<TronGridHealthResult> {
    const client = this.createTronGridClient(networkCode);
    const result = await client.testConnection();
    this.lastTronGridHealth = result;
    return result;
  }

  getLastTronGridHealth(): TronGridHealthResult | null {
    return this.lastTronGridHealth;
  }

  /**
   * Ensures a single USDT account exists per (userId, USDT, networkCode) and attempts
   * deterministic unique TRC20 address derivation ONLY when HD xpub/mnemonic is configured.
   */
  async ensureAccountAndAddress(
    userId: string,
    networkCode?: TronNetworkCode
  ): Promise<{
    account: UsdtAccountRecord;
    depositAddress: DepositAddressRecord | null;
    custodyMode: UsdtRuntimeCustodyConfig['custodyMode'];
    derivationError?: string;
  }> {
    return this.runAtomic(() => {
      const net = networkCode || this.state.activeNetwork;
      const nowIso = new Date().toISOString();
      let account = this.state.accounts.find(
        (a) => a.userId === userId && a.assetCode === 'USDT' && a.networkCode === net
      );
      if (!account) {
        account = {
          id: crypto.randomUUID(),
          userId,
          assetCode: 'USDT',
          networkCode: net,
          availableMicro: '0',
          lockedMicro: '0',
          accountStatus: 'ACTIVE',
          derivationIndex: null,
          version: 1,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        this.state.accounts.push(account);
        this.appendAudit({
          actorUserId: userId,
          actorRole: 'USER',
          action: 'USDT_ACCOUNT_CREATED',
          targetType: 'usdt_account',
          targetId: account.id,
          networkCode: net,
        });
      }

      let depositAddress =
        this.state.depositAddresses.find(
          (d) => d.userId === userId && d.assetCode === 'USDT' && d.networkCode === net && d.isActive
        ) || null;

      let derivationError: string | undefined;
      const custody = this.getCustodyConfig();

      if (!depositAddress) {
        if (!custody.hasDepositDerivation) {
          derivationError =
            custody.hdWalletReasonAr ||
            'HD_WALLET_NOT_CONFIGURED: لم يتم ضبط مفتاح اشتقاق عناوين صحيح (TRON_HD_XPUB بصيغة 78 بايت).';
        } else {
          try {
            const nextIndex = this.state.nextDerivationIndexByNet[net] ?? 0;
            const derived = custody.xpub
              ? deriveTronAddressFromXpub(custody.xpub, nextIndex)
              : deriveTronDepositAddressFromMnemonic(custody.mnemonic!, nextIndex);

            const collision = this.state.depositAddresses.some(
              (d) => d.networkCode === net && d.address === derived.address
            );
            if (collision) {
              throw new Error('تعارض غير متوقع في عنوان الإيداع المشتق (Duplicate Address Guard)');
            }

            this.state.nextDerivationIndexByNet[net] = nextIndex + 1;
            account.derivationIndex = nextIndex;
            account.updatedAt = nowIso;

            depositAddress = {
              id: crypto.randomUUID(),
              accountId: account.id,
              userId,
              assetCode: 'USDT',
              networkCode: net,
              address: derived.address,
              addressHex: derived.addressHex,
              derivationReference: derived.derivationReference,
              derivationIndex: nextIndex,
              custodyProvider: custody.derivationSource === 'HD_XPUB' ? 'HD_XPUB' : 'HD_MNEMONIC_ENV',
              lastScannedTimestampMs: Math.max(0, Date.now() - 10 * 60_000),
              isActive: true,
              createdAt: nowIso,
            };
            this.state.depositAddresses.push(depositAddress);
            this.appendAudit({
              actorUserId: userId,
              actorRole: 'SYSTEM',
              action: 'DEPOSIT_ADDRESS_ASSIGNED',
              targetType: 'deposit_address',
              targetId: depositAddress.id,
              networkCode: net,
              reason: derived.derivationReference,
            });
          } catch (err) {
            derivationError =
              err instanceof Error
                ? `HD_WALLET_NOT_CONFIGURED: ${err.message}`
                : 'HD_WALLET_NOT_CONFIGURED: تعذر اشتقاق عنوان الإيداع.';
          }
        }
      }

      this.saveState();
      return {
        account: { ...account },
        depositAddress: depositAddress ? { ...depositAddress } : null,
        custodyMode: custody.custodyMode,
        derivationError,
      };
    });
  }

  async upsertDirectoryEntry(entry: Omit<UsdtUserDirectoryEntry, 'updatedAt'>): Promise<void> {
    await this.runAtomic(() => {
      const idx = this.state.directory.findIndex((d) => d.userId === entry.userId);
      const next: UsdtUserDirectoryEntry = {
        ...entry,
        updatedAt: new Date().toISOString(),
      };
      if (idx >= 0) this.state.directory[idx] = next;
      else this.state.directory.push(next);
      this.saveState();
    });
  }

  findInternalRecipient(queryRaw: string, excludeUserId: string): {
    userId: string;
    displayName: string;
    accountNumberMasked: string;
    username: string;
  } | null {
    const q = String(queryRaw || '').trim();
    if (!q) return null;
    const qLower = q.toLowerCase();
    const digitsOnly = q.replace(/\D/g, '');
    const phoneHash = digitsOnly.length >= 8 ? crypto.createHash('sha256').update(digitsOnly).digest('hex') : '';
    const qPlusHash = q.startsWith('+') ? crypto.createHash('sha256').update(q).digest('hex') : '';

    // Check by deposit address first
    const addrMatch = this.state.depositAddresses.find(
      (d) => d.address === q && d.userId !== excludeUserId
    );
    if (addrMatch) {
      const dir = this.state.directory.find((u) => u.userId === addrMatch.userId);
      return {
        userId: addrMatch.userId,
        displayName: dir?.displayName || 'مستخدم محفظة الركن',
        accountNumberMasked: dir?.accountNumber
          ? `${dir.accountNumber.slice(0, 4)}***${dir.accountNumber.slice(-3)}`
          : maskTronAddress(addrMatch.address),
        username: dir?.username || '',
      };
    }

    // Check directory (accountNumber, username, userId, phoneHash)
    const dir = this.state.directory.find(
      (u) =>
        u.userId !== excludeUserId &&
        (u.accountNumber.toLowerCase() === qLower ||
          u.username.toLowerCase() === qLower ||
          u.userId === q ||
          (phoneHash && u.phoneHash === phoneHash) ||
          (qPlusHash && u.phoneHash === qPlusHash))
    );
    if (!dir) return null;
    return {
      userId: dir.userId,
      displayName: dir.displayName,
      accountNumberMasked:
        dir.accountNumber.length >= 6
          ? `${dir.accountNumber.slice(0, 4)}***${dir.accountNumber.slice(-3)}`
          : dir.accountNumber,
      username: dir.username,
    };
  }

  /**
   * Executes an atomic, fee-free internal USDT transfer between two RUKN users.
   * Strict double-entry accounting: DEBIT sender / CREDIT recipient inside mutex transaction.
   */
  async executeInternalTransfer(params: {
    senderUserId: string;
    senderDisplayName?: string;
    recipientUserId: string;
    recipientDisplayName?: string;
    amountUsdt: string;
    idempotencyKey: string;
    note?: string;
    networkCode?: TronNetworkCode;
  }): Promise<{ tx: CryptoTransactionRecord; idempotentReplay: boolean }> {
    const net = params.networkCode || this.state.activeNetwork;
    const idem = String(params.idempotencyKey || '').trim();
    if (idem.length < 8 || idem.length > 128) {
      throw new Error('مفتاح منع التكرار (idempotencyKey) مطلوب (8–128 حرفاً)');
    }
    if (params.senderUserId === params.recipientUserId) {
      throw new Error('لا يمكن التحويل إلى الحساب نفسه');
    }

    const amountMicro = parseUsdtToMicro(params.amountUsdt);
    if (amountMicro <= 0n) {
      throw new Error('يجب أن يكون مبلغ التحويل أكبر من صفر');
    }

    return this.runAtomic(() => {
      const settings = this.state.networkSettings[net];
      if (!settings.internalTransfersEnabled) {
        throw new Error('التحويل الداخلي بعملة USDT متوقف مؤقتاً من الإدارة');
      }

      const existing = this.state.transactions.find(
        (t) => t.idempotencyKey === idem && t.txType === 'INTERNAL_SENT'
      );
      if (existing) {
        return { tx: { ...existing }, idempotentReplay: true };
      }

      const nowIso = new Date().toISOString();
      const getOrCreateAcc = (uid: string): UsdtAccountRecord => {
        let a = this.state.accounts.find(
          (x) => x.userId === uid && x.assetCode === 'USDT' && x.networkCode === net
        );
        if (!a) {
          a = {
            id: crypto.randomUUID(),
            userId: uid,
            assetCode: 'USDT',
            networkCode: net,
            availableMicro: '0',
            lockedMicro: '0',
            accountStatus: 'ACTIVE',
            derivationIndex: null,
            version: 1,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          this.state.accounts.push(a);
        }
        return a;
      };

      const sender = getOrCreateAcc(params.senderUserId);
      const recipient = getOrCreateAcc(params.recipientUserId);

      if (sender.accountStatus !== 'ACTIVE') {
        throw new Error('حساب المرسل غير نشط أو مجمد حالياً');
      }
      if (recipient.accountStatus !== 'ACTIVE') {
        throw new Error('حساب المستلم غير نشط أو مجمد حالياً');
      }

      const senderAvail = BigInt(sender.availableMicro);
      if (senderAvail < amountMicro) {
        throw new Error('رصيد USDT المتاح غير كافٍ لإتمام التحويل الداخلي');
      }

      const newSenderAvail = senderAvail - amountMicro;
      const newRecipientAvail = BigInt(recipient.availableMicro) + amountMicro;

      sender.availableMicro = newSenderAvail.toString();
      sender.version += 1;
      sender.updatedAt = nowIso;

      recipient.availableMicro = newRecipientAvail.toString();
      recipient.version += 1;
      recipient.updatedAt = nowIso;

      const refOut = generateRef('UIT');
      const journalId = this.appendJournal([
        {
          referenceId: refOut,
          txType: 'INTERNAL_TRANSFER',
          ledgerAccountCode: `USER:${params.senderUserId}:USDT:${net}`,
          userId: params.senderUserId,
          assetCode: 'USDT',
          networkCode: net,
          direction: 'DEBIT',
          amountMicro: amountMicro.toString(),
          balanceAfterMicro: newSenderAvail.toString(),
          idempotencyKey: idem,
        },
        {
          referenceId: refOut,
          txType: 'INTERNAL_TRANSFER',
          ledgerAccountCode: `USER:${params.recipientUserId}:USDT:${net}`,
          userId: params.recipientUserId,
          assetCode: 'USDT',
          networkCode: net,
          direction: 'CREDIT',
          amountMicro: amountMicro.toString(),
          balanceAfterMicro: newRecipientAvail.toString(),
          idempotencyKey: idem,
        },
      ]);

      const cleanNote = String(params.note || '').trim().slice(0, 180) || undefined;
      const txOut: CryptoTransactionRecord = {
        id: crypto.randomUUID(),
        referenceNumber: refOut,
        idempotencyKey: idem,
        userId: params.senderUserId,
        counterpartyUserId: params.recipientUserId,
        counterpartyLabel: params.recipientDisplayName || 'مستخدم محفظة الركن',
        txType: 'INTERNAL_SENT',
        sourceType: 'INTERNAL_TRANSFER',
        blockchainTxid: null,
        onChainBacked: false,
        assetCode: 'USDT',
        networkCode: net,
        amountMicro: amountMicro.toString(),
        networkFeeMicro: '0',
        serviceFeeMicro: '0',
        totalAmountMicro: amountMicro.toString(),
        status: 'COMPLETED',
        confirmations: 0,
        note: cleanNote,
        journalId,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      const txIn: CryptoTransactionRecord = {
        id: crypto.randomUUID(),
        referenceNumber: `${refOut}-R`,
        idempotencyKey: `${idem}:rx`,
        userId: params.recipientUserId,
        counterpartyUserId: params.senderUserId,
        counterpartyLabel: params.senderDisplayName || 'مستخدم محفظة الركن',
        txType: 'INTERNAL_RECEIVED',
        sourceType: 'INTERNAL_TRANSFER',
        blockchainTxid: null,
        onChainBacked: false,
        assetCode: 'USDT',
        networkCode: net,
        amountMicro: amountMicro.toString(),
        networkFeeMicro: '0',
        serviceFeeMicro: '0',
        totalAmountMicro: amountMicro.toString(),
        status: 'COMPLETED',
        confirmations: 0,
        note: cleanNote,
        journalId,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.state.transactions.unshift(txIn, txOut);
      this.appendAudit({
        actorUserId: params.senderUserId,
        actorRole: 'USER',
        action: 'INTERNAL_TRANSFER_COMPLETED',
        targetType: 'crypto_transaction',
        targetId: txOut.id,
        networkCode: net,
        reason: `${formatMicroToUsdt(amountMicro, true)} USDT`,
      });
      this.saveState();
      return { tx: { ...txOut }, idempotentReplay: false };
    });
  }

  /**
   * Processes a verified on-chain TRC20 USDT deposit (strict contract, address, tx_hash dedup,
   * confirmation threshold, and atomic double-entry ledger credit).
   */
  async recordVerifiedDeposit(params: {
    networkCode: TronNetworkCode;
    tokenContractAddress: string;
    txHash: string;
    fromAddress: string;
    toAddress: string;
    amountMicro: bigint;
    blockNumber: number;
    blockTimestampMs: number;
    confirmations: number;
    verifiedOnChain: boolean;
  }): Promise<{ status: 'CREDITED' | 'CONFIRMING' | 'DUPLICATE' | 'IGNORED'; deposit?: CryptoDepositRecord }> {
    if (!params.verifiedOnChain) {
      throw new Error('لا يُسمح بقيد أي إيداع دون التحقق منه على شبكة TRON');
    }
    const cleanHash = String(params.txHash || '').trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(cleanHash)) {
      throw new Error('معرّف معاملة الإيداع (tx_hash) غير صالح');
    }

    return this.runAtomic(() => {
      const settings = this.state.networkSettings[params.networkCode];
      if (params.tokenContractAddress !== settings.tokenContractAddress) {
        return { status: 'IGNORED' };
      }
      if (params.amountMicro < BigInt(settings.minDepositMicro)) {
        return { status: 'IGNORED' };
      }
      const depAddr = this.state.depositAddresses.find(
        (d) =>
          d.networkCode === params.networkCode &&
          d.address === params.toAddress &&
          d.isActive
      );
      if (!depAddr) {
        return { status: 'IGNORED' };
      }

      const existing = this.state.deposits.find(
        (d) =>
          d.networkCode === params.networkCode &&
          d.txHash === cleanHash &&
          d.toAddress === params.toAddress
      );
      if (existing?.status === 'COMPLETED') {
        return { status: 'DUPLICATE', deposit: { ...existing } };
      }

      const nowIso = new Date().toISOString();
      const confirmedEnough = params.confirmations >= settings.requiredConfirmations;

      let dep = existing;
      if (!dep) {
        dep = {
          id: crypto.randomUUID(),
          accountId: depAddr.accountId,
          userId: depAddr.userId,
          depositAddressId: depAddr.id,
          assetCode: 'USDT',
          networkCode: params.networkCode,
          tokenContractAddress: params.tokenContractAddress,
          txHash: cleanHash,
          fromAddress: params.fromAddress,
          toAddress: params.toAddress,
          amountMicro: params.amountMicro.toString(),
          blockNumber: params.blockNumber,
          blockTimestampMs: params.blockTimestampMs,
          confirmations: params.confirmations,
          requiredConfirmations: settings.requiredConfirmations,
          status: confirmedEnough ? 'COMPLETED' : 'CONFIRMING',
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        this.state.deposits.unshift(dep);
      } else {
        dep.confirmations = Math.max(dep.confirmations, params.confirmations);
        dep.blockNumber = params.blockNumber || dep.blockNumber;
        dep.updatedAt = nowIso;
      }

      if (!confirmedEnough) {
        dep.status = 'CONFIRMING';
        this.saveState();
        return { status: 'CONFIRMING', deposit: { ...dep } };
      }

      const account = this.state.accounts.find((a) => a.id === depAddr.accountId);
      if (!account) {
        throw new Error('حساب USDT المرتبط بعنوان الإيداع غير موجود');
      }

      const prevAvail = BigInt(account.availableMicro);
      const nextAvail = prevAvail + params.amountMicro;
      account.availableMicro = nextAvail.toString();
      account.version += 1;
      account.updatedAt = nowIso;

      const ref = generateRef('UDP');
      const idemKey = `deposit:${params.networkCode}:${cleanHash}:${params.toAddress}`;
      const journalId = this.appendJournal([
        {
          referenceId: ref,
          txType: 'DEPOSIT_CREDIT',
          ledgerAccountCode: `SYS:ASSET:TRON_HOT_WALLET:${params.networkCode}`,
          userId: null,
          assetCode: 'USDT',
          networkCode: params.networkCode,
          direction: 'DEBIT',
          amountMicro: params.amountMicro.toString(),
          balanceAfterMicro: nextAvail.toString(),
          sourceType: 'CONFIRMED_BLOCKCHAIN_DEPOSIT',
          blockchainTxid: cleanHash,
          idempotencyKey: idemKey,
        },
        {
          referenceId: ref,
          txType: 'DEPOSIT_CREDIT',
          ledgerAccountCode: `USER:${depAddr.userId}:USDT:${params.networkCode}`,
          userId: depAddr.userId,
          assetCode: 'USDT',
          networkCode: params.networkCode,
          direction: 'CREDIT',
          amountMicro: params.amountMicro.toString(),
          balanceAfterMicro: nextAvail.toString(),
          sourceType: 'CONFIRMED_BLOCKCHAIN_DEPOSIT',
          blockchainTxid: cleanHash,
          idempotencyKey: idemKey,
        },
      ]);

      dep.status = 'COMPLETED';
      dep.creditedAt = nowIso;
      dep.journalId = journalId;
      dep.blockchainTxid = cleanHash;
      dep.sourceType = 'CONFIRMED_BLOCKCHAIN_DEPOSIT';

      this.state.transactions.unshift({
        id: crypto.randomUUID(),
        referenceNumber: ref,
        idempotencyKey: idemKey,
        userId: depAddr.userId,
        txType: 'DEPOSIT',
        sourceType: 'CONFIRMED_BLOCKCHAIN_DEPOSIT',
        blockchainTxid: cleanHash,
        onChainBacked: true,
        assetCode: 'USDT',
        networkCode: params.networkCode,
        amountMicro: params.amountMicro.toString(),
        networkFeeMicro: '0',
        serviceFeeMicro: '0',
        totalAmountMicro: params.amountMicro.toString(),
        status: 'COMPLETED',
        fromAddress: params.fromAddress,
        toAddress: params.toAddress,
        txHash: cleanHash,
        blockNumber: params.blockNumber,
        confirmations: params.confirmations,
        journalId,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      this.appendProviderEvent({
        providerName: 'TRONGRID',
        networkCode: params.networkCode,
        externalEventId: `${cleanHash}:${params.toAddress}`,
        eventType: 'TRC20_DEPOSIT_CREDITED',
        txHash: cleanHash,
        verifiedOnChain: true,
        summary: `Credited ${formatMicroToUsdt(params.amountMicro, true)} USDT to ${maskTronAddress(params.toAddress)}`,
        processedAt: nowIso,
      });

      this.saveState();
      return { status: 'CREDITED', deposit: { ...dep } };
    });
  }

  /**
   * Scans real TronGrid TRC20 incoming transfers for all registered user deposit addresses
   * with cursor persistence (lastScannedTimestampMs) and on-chain confirmation verification.
   */
  async scanDepositsOnChain(networkCode?: TronNetworkCode): Promise<{
    scannedAddresses: number;
    creditedCount: number;
    confirmingCount: number;
    errors: string[];
  }> {
    const net = networkCode || this.state.activeNetwork;
    const settings = this.state.networkSettings[net];
    if (!settings.depositsEnabled) {
      return { scannedAddresses: 0, creditedCount: 0, confirmingCount: 0, errors: ['الإيداعات متوقفة حالياً'] };
    }
    const addresses = this.state.depositAddresses.filter((d) => d.networkCode === net && d.isActive);
    if (addresses.length === 0) {
      return { scannedAddresses: 0, creditedCount: 0, confirmingCount: 0, errors: [] };
    }

    const client = this.createTronGridClient(net);
    let solidityBlock = 0;
    try {
      solidityBlock = await client.getSolidityBlockNumber();
    } catch (err) {
      return {
        scannedAddresses: 0,
        creditedCount: 0,
        confirmingCount: 0,
        errors: [err instanceof Error ? err.message : 'تعذر الاتصال بشبكة TRON'],
      };
    }

    let creditedCount = 0;
    let confirmingCount = 0;
    const errors: string[] = [];

    for (const addr of addresses) {
      try {
        const res = await client.getIncomingTrc20Transfers({
          address: addr.address,
          contractAddress: settings.tokenContractAddress,
          minTimestampMs: addr.lastScannedTimestampMs,
          limit: 50,
        });
        let latestSeenTs = addr.lastScannedTimestampMs;

        for (const tr of res.transfers) {
          if (
            tr.token_info?.address &&
            tr.token_info.address !== settings.tokenContractAddress
          ) {
            continue;
          }
          if (tr.to !== addr.address) continue;
          const amountMicro = BigInt(String(tr.value || '0'));
          if (amountMicro <= 0n) continue;

          const txInfo = await client.getTransactionInfoById(tr.transaction_id);
          if (!txInfo || txInfo.receipt?.result !== 'SUCCESS') {
            continue;
          }
          const txBlock = txInfo.blockNumber ?? 0;
          const confirmations = txBlock > 0 && solidityBlock >= txBlock ? solidityBlock - txBlock + 1 : 0;

          const outcome = await this.recordVerifiedDeposit({
            networkCode: net,
            tokenContractAddress: settings.tokenContractAddress,
            txHash: tr.transaction_id,
            fromAddress: tr.from,
            toAddress: tr.to,
            amountMicro,
            blockNumber: txBlock,
            blockTimestampMs: tr.block_timestamp,
            confirmations,
            verifiedOnChain: true,
          });
          if (outcome.status === 'CREDITED') creditedCount += 1;
          if (outcome.status === 'CONFIRMING') confirmingCount += 1;
          if (tr.block_timestamp > latestSeenTs && outcome.status !== 'CONFIRMING') {
            latestSeenTs = tr.block_timestamp;
          }
        }

        await this.runAtomic(() => {
          const live = this.state.depositAddresses.find((x) => x.id === addr.id);
          if (live && latestSeenTs > live.lastScannedTimestampMs) {
            live.lastScannedTimestampMs = latestSeenTs;
          }
          this.state.networkSettings[net].lastScannedBlock = Math.max(
            this.state.networkSettings[net].lastScannedBlock,
            solidityBlock
          );
          this.state.networkSettings[net].lastScannedTimestampMs = Date.now();
          this.saveState();
        });
      } catch (err) {
        errors.push(`${maskTronAddress(addr.address)}: ${err instanceof Error ? err.message : 'خطأ'}`);
      }
    }

    return { scannedAddresses: addresses.length, creditedCount, confirmingCount, errors };
  }

  /**
   * Computes withdrawal fee breakdown strictly with BigInt micro-USDT.
   */
  quoteWithdrawalFees(amountUsdt: string, networkCode?: TronNetworkCode) {
    const net = networkCode || this.state.activeNetwork;
    const settings = this.state.networkSettings[net];
    const amountMicro = parseUsdtToMicro(amountUsdt);
    const networkFeeMicro = BigInt(settings.networkFeeMicro);
    const fixedServiceMicro = BigInt(settings.serviceFeeMicro);
    const bpsServiceMicro = computeBpsFeeMicro(amountMicro, settings.serviceFeeBps);
    const serviceFeeMicro = fixedServiceMicro + bpsServiceMicro;
    const totalDebitMicro = amountMicro + networkFeeMicro + serviceFeeMicro;
    return {
      networkCode: net,
      amountMicro: amountMicro.toString(),
      networkFeeMicro: networkFeeMicro.toString(),
      serviceFeeMicro: serviceFeeMicro.toString(),
      totalDebitMicro: totalDebitMicro.toString(),
      netReceiveMicro: amountMicro.toString(),
      minWithdrawalMicro: settings.minWithdrawalMicro,
      maxWithdrawalMicro: settings.maxWithdrawalMicro,
      dailyWithdrawalLimitMicro: settings.dailyWithdrawalLimitMicro,
    };
  }

  /**
   * Creates a withdrawal request, validates Base58Check address, checks limits/KYC/emergency stop,
   * and atomically locks (amount + networkFee + serviceFee) using double-entry ledger entries.
   */
  async requestWithdrawal(params: {
    userId: string;
    userDisplayName?: string;
    kycVerified: boolean;
    destinationAddress: string;
    amountUsdt: string;
    idempotencyKey: string;
    networkCode?: TronNetworkCode;
  }): Promise<{ withdrawal: CryptoWithdrawalRecord; idempotentReplay: boolean; autoDispatched?: boolean }> {
    const net = params.networkCode || this.state.activeNetwork;
    const idem = String(params.idempotencyKey || '').trim();
    if (idem.length < 8 || idem.length > 128) {
      throw new Error('مفتاح منع التكرار (idempotencyKey) مطلوب (8–128 حرفاً)');
    }
    const cleanDest = assertValidTronAddress(params.destinationAddress);
    const amountMicro = parseUsdtToMicro(params.amountUsdt);

    const created = await this.runAtomic(() => {
      const settings = this.getNetworkSettings(net);
      if (settings.emergencyWithdrawalStop) {
        throw new Error(EXTERNAL_WITHDRAWAL_MESSAGES_AR.EMERGENCY_STOP_ACTIVE);
      }
      if (!settings.withdrawalsEnabled) {
        throw new Error(EXTERNAL_WITHDRAWAL_MESSAGES_AR.DISABLED_OR_NOT_READY);
      }
      const custodyStatus = this.getCustodyConfig();
      if (custodyStatus.hdWalletErrorCode && !custodyStatus.hasDepositDerivation) {
        throw new Error(
          `HD_WALLET_NOT_CONFIGURED: ${custodyStatus.hdWalletReasonAr || 'مفتاح TRON_HD_XPUB غير صالح — تم إيقاف الاشتقاق والسحب المرتبط به حتى توفير XPUB صحيح.'}`
        );
      }
      if (settings.kycRequiredForWithdrawal && !params.kycVerified) {
        throw new Error('يجب إكمال توثيق الهوية (KYC) قبل تنفيذ السحب الخارجي');
      }

      const existing = this.state.withdrawals.find((w) => w.idempotencyKey === idem);
      if (existing) {
        return { withdrawal: { ...existing }, idempotentReplay: true, shouldAutoDispatch: false };
      }

      const minMicro = BigInt(settings.minWithdrawalMicro);
      const maxMicro = BigInt(settings.maxWithdrawalMicro);
      if (amountMicro < minMicro) {
        throw new Error(`الحد الأدنى للسحب هو ${formatMicroToUsdt(minMicro, true)} USDT`);
      }
      if (amountMicro > maxMicro) {
        throw new Error(`الحد الأعلى للعملية الواحدة هو ${formatMicroToUsdt(maxMicro, true)} USDT`);
      }

      const dayStartMs = Date.now() - 24 * 60 * 60 * 1000;
      const recentUserWithdrawals = this.state.withdrawals.filter(
        (w) =>
          w.userId === params.userId &&
          w.networkCode === net &&
          !['FAILED', 'REJECTED', 'CANCELLED'].includes(w.status) &&
          Date.parse(w.createdAt) >= dayStartMs
      );
      if (recentUserWithdrawals.length >= settings.maxDailyWithdrawalCount) {
        throw new Error(`تم بلوغ الحد الأقصى لعدد عمليات السحب اليومي (${settings.maxDailyWithdrawalCount})`);
      }
      const dailyTotal = recentUserWithdrawals.reduce((acc, w) => acc + BigInt(w.amountMicro), 0n);
      if (dailyTotal + amountMicro > BigInt(settings.dailyWithdrawalLimitMicro)) {
        throw new Error(
          `تجاوز الحد اليومي للسحب (${formatMicroToUsdt(settings.dailyWithdrawalLimitMicro, true)} USDT)`
        );
      }

      // Prevent withdrawing to one of our own user deposit addresses (should use internal transfer)
      const isInternalAddr = this.state.depositAddresses.some(
        (d) => d.networkCode === net && d.address === cleanDest
      );
      if (isInternalAddr) {
        throw new Error('هذا العنوان يتبع لمستخدم داخل محفظة الركن — استخدم «التحويل الداخلي» مجاناً');
      }

      const account = this.state.accounts.find(
        (a) => a.userId === params.userId && a.assetCode === 'USDT' && a.networkCode === net
      );
      if (!account || account.accountStatus !== 'ACTIVE') {
        throw new Error('حساب USDT غير نشط أو مجمد');
      }

      const quote = this.quoteWithdrawalFees(params.amountUsdt, net);
      const networkFeeMicro = BigInt(quote.networkFeeMicro);
      const serviceFeeMicro = BigInt(quote.serviceFeeMicro);
      const totalDebitMicro = BigInt(quote.totalDebitMicro);

      const availMicro = BigInt(account.availableMicro);
      const lockedMicro = BigInt(account.lockedMicro);
      if (availMicro < totalDebitMicro) {
        throw new Error(
          `الرصيد المتاح غير كافٍ لتغطية المبلغ والرسوم (المطلوب ${formatMicroToUsdt(totalDebitMicro, true)} USDT)`
        );
      }

      // Source-of-funds guard: block external withdrawals backed ONLY by unverified internal allocations
      if (this.filePath !== ':memory:' && sharedExternalWithdrawalConfig.get().require_verified_funding_source) {
        const backed = this.getUserWithdrawableBackedBalance(params.userId, net);
        if (BigInt(backed.verifiedBackedMicro) < totalDebitMicro) {
          throw new Error(
            `${EXTERNAL_WITHDRAWAL_MESSAGES_AR.UNVERIFIED_SOURCE_BLOCKED} (الرصيد الموثق على السلسلة: ${formatMicroToUsdt(backed.verifiedBackedMicro, true)} USDT، الرصيد الداخلي غير الموثق: ${formatMicroToUsdt(backed.unverifiedInternalMicro, true)} USDT)`
          );
        }
      }

      const nextAvail = availMicro - totalDebitMicro;
      const nextLocked = lockedMicro + totalDebitMicro;
      const nowIso = new Date().toISOString();

      account.availableMicro = nextAvail.toString();
      account.lockedMicro = nextLocked.toString();
      account.version += 1;
      account.updatedAt = nowIso;

      const ref = generateRef('UWD');
      const lockJournalId = this.appendJournal([
        {
          referenceId: ref,
          txType: 'WITHDRAWAL_LOCK',
          ledgerAccountCode: `USER:${params.userId}:USDT:${net}`,
          userId: params.userId,
          assetCode: 'USDT',
          networkCode: net,
          direction: 'DEBIT',
          amountMicro: totalDebitMicro.toString(),
          balanceAfterMicro: nextAvail.toString(),
          idempotencyKey: idem,
        },
        {
          referenceId: ref,
          txType: 'WITHDRAWAL_LOCK',
          ledgerAccountCode: `SYS:LIABILITY:USER_LOCKED_WITHDRAWAL:${net}`,
          userId: params.userId,
          assetCode: 'USDT',
          networkCode: net,
          direction: 'CREDIT',
          amountMicro: totalDebitMicro.toString(),
          balanceAfterMicro: nextLocked.toString(),
          idempotencyKey: idem,
        },
      ]);

      const withdrawal: CryptoWithdrawalRecord = {
        id: crypto.randomUUID(),
        referenceNumber: ref,
        idempotencyKey: idem,
        accountId: account.id,
        userId: params.userId,
        userDisplayName: params.userDisplayName,
        assetCode: 'USDT',
        networkCode: net,
        destinationAddress: cleanDest,
        addressLocked: settings.withdrawalMode === 'AUTO',
        amountMicro: amountMicro.toString(),
        networkFeeMicro: networkFeeMicro.toString(),
        serviceFeeMicro: serviceFeeMicro.toString(),
        totalDebitMicro: totalDebitMicro.toString(),
        status: 'PENDING',
        confirmations: 0,
        lockJournalId,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.state.withdrawals.unshift(withdrawal);
      this.state.transactions.unshift({
        id: crypto.randomUUID(),
        referenceNumber: ref,
        idempotencyKey: idem,
        userId: params.userId,
        txType: 'WITHDRAWAL',
        assetCode: 'USDT',
        networkCode: net,
        amountMicro: amountMicro.toString(),
        networkFeeMicro: networkFeeMicro.toString(),
        serviceFeeMicro: serviceFeeMicro.toString(),
        totalAmountMicro: totalDebitMicro.toString(),
        status: 'PENDING',
        toAddress: cleanDest,
        confirmations: 0,
        journalId: lockJournalId,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      this.appendAudit({
        actorUserId: params.userId,
        actorRole: 'USER',
        action: 'WITHDRAWAL_REQUESTED',
        targetType: 'crypto_withdrawal',
        targetId: withdrawal.id,
        networkCode: net,
        reason: `${formatMicroToUsdt(amountMicro, true)} USDT -> ${maskTronAddress(cleanDest)}`,
      });
      this.saveState();

      return {
        withdrawal: { ...withdrawal },
        idempotentReplay: false,
        shouldAutoDispatch: settings.withdrawalMode === 'AUTO',
      };
    });

    if (!created.idempotentReplay && created.shouldAutoDispatch && this.getCustodyConfig().hasWithdrawalSigner) {
      const updated = await this.approveAndBroadcastWithdrawal({
        withdrawalId: created.withdrawal.id,
        actorUid: 'AUTO_ENGINE',
        actorRole: 'SYSTEM',
      });
      return { withdrawal: updated, idempotentReplay: false, autoDispatched: true };
    }

    return { withdrawal: created.withdrawal, idempotentReplay: created.idempotentReplay };
  }

  /**
   * Approves a PENDING withdrawal (locking destination_address permanently),
   * and if hot-wallet signing is configured, signs and broadcasts to TRON.
   */
  async approveAndBroadcastWithdrawal(params: {
    withdrawalId: string;
    actorUid: string;
    actorRole: string;
  }): Promise<CryptoWithdrawalRecord> {
    const prep = await this.runAtomic(() => {
      const wd = this.state.withdrawals.find((w) => w.id === params.withdrawalId);
      if (!wd) throw new Error('طلب السحب غير موجود');
      if (['BROADCASTED', 'CONFIRMING', 'COMPLETED'].includes(wd.status)) {
        return { wd: { ...wd }, shouldBroadcast: false };
      }
      if (!['PENDING', 'APPROVED'].includes(wd.status)) {
        throw new Error(`لا يمكن اعتماد طلب سحب بحالة ${wd.status}`);
      }
      const settings = this.state.networkSettings[wd.networkCode];
      if (settings.emergencyWithdrawalStop) {
        throw new Error('تم تفعيل الإيقاف الطارئ للسحوبات');
      }

      const nowIso = new Date().toISOString();
      wd.addressLocked = true;
      wd.approvedBy = wd.approvedBy || params.actorUid;
      wd.approvedAt = wd.approvedAt || nowIso;

      const custody = this.getCustodyConfig();
      if (!custody.hasWithdrawalSigner || !custody.hotWalletPrivateKeyHex || !custody.hotWalletAddress) {
        wd.status = 'APPROVED';
        wd.updatedAt = nowIso;
        this.syncWithdrawalTxStatus(wd.referenceNumber, 'APPROVED');
        this.appendAudit({
          actorUserId: params.actorUid,
          actorRole: params.actorRole,
          action: 'WITHDRAWAL_APPROVED_AWAITING_SIGNER',
          targetType: 'crypto_withdrawal',
          targetId: wd.id,
          networkCode: wd.networkCode,
        });
        this.saveState();
        return { wd: { ...wd }, shouldBroadcast: false };
      }

      wd.status = 'PROCESSING';
      wd.updatedAt = nowIso;
      this.syncWithdrawalTxStatus(wd.referenceNumber, 'PROCESSING');
      this.appendAudit({
        actorUserId: params.actorUid,
        actorRole: params.actorRole,
        action: 'WITHDRAWAL_APPROVED_PROCESSING',
        targetType: 'crypto_withdrawal',
        targetId: wd.id,
        networkCode: wd.networkCode,
      });
      this.saveState();
      return { wd: { ...wd }, shouldBroadcast: true };
    });

    if (!prep.shouldBroadcast) {
      return prep.wd;
    }

    const custody = this.getCustodyConfig();
    const settings = this.state.networkSettings[prep.wd.networkCode];
    const client = this.createTronGridClient(prep.wd.networkCode);

    try {
      const unsignedTx = await client.buildTrc20TransferTx({
        ownerAddress: custody.hotWalletAddress!,
        toAddress: prep.wd.destinationAddress,
        amountMicro: BigInt(prep.wd.amountMicro),
        contractAddress: settings.tokenContractAddress,
      });
      const signedTx = signTronTransaction(unsignedTx, custody.hotWalletPrivateKeyHex!);
      const broadcast = await client.broadcastSignedTransaction(signedTx);

      if (!broadcast.ok) {
        return this.refundFailedWithdrawal(
          prep.wd.id,
          broadcast.message || broadcast.code || 'رفضت شبكة TRON بث المعاملة',
          'FAILED'
        );
      }

      return this.runAtomic(() => {
        const wd = this.state.withdrawals.find((w) => w.id === prep.wd.id)!;
        const nowIso = new Date().toISOString();
        wd.txHash = broadcast.txid.toLowerCase();
        wd.status = 'BROADCASTED';
        wd.broadcastedAt = nowIso;
        wd.updatedAt = nowIso;
        this.syncWithdrawalTxStatus(wd.referenceNumber, 'BROADCASTED', wd.txHash);
        this.saveState();
        return { ...wd };
      });
    } catch (err) {
      // Do NOT blindly refund if we might have broadcasted; here error happened before broadcast confirmation
      return this.runAtomic(() => {
        const wd = this.state.withdrawals.find((w) => w.id === prep.wd.id)!;
        wd.status = 'APPROVED';
        wd.failureReason = err instanceof Error ? err.message : 'تعذر البث إلى شبكة TRON';
        wd.updatedAt = new Date().toISOString();
        this.syncWithdrawalTxStatus(wd.referenceNumber, 'APPROVED', undefined, wd.failureReason);
        this.saveState();
        return { ...wd };
      });
    }
  }

  /**
   * Rejects or cancels a withdrawal ONLY before broadcasting and refunds locked USDT atomically.
   */
  async rejectOrCancelWithdrawal(params: {
    withdrawalId: string;
    actorUid: string;
    actorRole: string;
    reason?: string;
    mode: 'REJECTED' | 'CANCELLED';
  }): Promise<CryptoWithdrawalRecord> {
    const check = this.state.withdrawals.find((w) => w.id === params.withdrawalId);
    if (!check) throw new Error('طلب السحب غير موجود');
    if (['PROCESSING', 'BROADCASTED', 'CONFIRMING', 'COMPLETED'].includes(check.status)) {
      throw new Error('لا يمكن إلغاء أو رفض طلب سحب تم بدء تنفيذه أو بثه على الشبكة');
    }
    if (['FAILED', 'REJECTED', 'CANCELLED'].includes(check.status)) {
      return { ...check };
    }
    return this.refundFailedWithdrawal(
      params.withdrawalId,
      params.reason || (params.mode === 'REJECTED' ? 'مرفوض من الإدارة' : 'ملغى'),
      params.mode,
      params.actorUid,
      params.actorRole
    );
  }

  private async refundFailedWithdrawal(
    withdrawalId: string,
    reason: string,
    terminalStatus: 'FAILED' | 'REJECTED' | 'CANCELLED',
    actorUid = 'SYSTEM',
    actorRole = 'SYSTEM'
  ): Promise<CryptoWithdrawalRecord> {
    return this.runAtomic(() => {
      const wd = this.state.withdrawals.find((w) => w.id === withdrawalId);
      if (!wd) throw new Error('طلب السحب غير موجود');
      if (wd.refundJournalId || wd.settleJournalId) return { ...wd };

      const account = this.state.accounts.find((a) => a.id === wd.accountId);
      if (!account) throw new Error('حساب USDT المرتبط بطلب السحب غير موجود');

      const totalDebit = BigInt(wd.totalDebitMicro);
      const nextAvail = BigInt(account.availableMicro) + totalDebit;
      const lockedCur = BigInt(account.lockedMicro);
      const nextLocked = lockedCur >= totalDebit ? lockedCur - totalDebit : 0n;
      const nowIso = new Date().toISOString();

      account.availableMicro = nextAvail.toString();
      account.lockedMicro = nextLocked.toString();
      account.version += 1;
      account.updatedAt = nowIso;

      const refundJournalId = this.appendJournal([
        {
          referenceId: wd.referenceNumber,
          txType: 'WITHDRAWAL_REFUND',
          ledgerAccountCode: `SYS:LIABILITY:USER_LOCKED_WITHDRAWAL:${wd.networkCode}`,
          userId: wd.userId,
          assetCode: 'USDT',
          networkCode: wd.networkCode,
          direction: 'DEBIT',
          amountMicro: totalDebit.toString(),
          balanceAfterMicro: nextLocked.toString(),
          idempotencyKey: `refund:${wd.idempotencyKey}`,
        },
        {
          referenceId: wd.referenceNumber,
          txType: 'WITHDRAWAL_REFUND',
          ledgerAccountCode: `USER:${wd.userId}:USDT:${wd.networkCode}`,
          userId: wd.userId,
          assetCode: 'USDT',
          networkCode: wd.networkCode,
          direction: 'CREDIT',
          amountMicro: totalDebit.toString(),
          balanceAfterMicro: nextAvail.toString(),
          idempotencyKey: `refund:${wd.idempotencyKey}`,
        },
      ]);

      wd.status = terminalStatus;
      wd.refundJournalId = refundJournalId;
      wd.rejectedBy = actorUid;
      wd.rejectedReason = reason;
      wd.failureReason = reason;
      wd.failedAt = nowIso;
      wd.updatedAt = nowIso;

      this.syncWithdrawalTxStatus(wd.referenceNumber, terminalStatus, wd.txHash, reason);
      this.appendAudit({
        actorUserId: actorUid,
        actorRole,
        action: `WITHDRAWAL_${terminalStatus}`,
        targetType: 'crypto_withdrawal',
        targetId: wd.id,
        networkCode: wd.networkCode,
        reason,
      });
      this.saveState();
      return { ...wd };
    });
  }

  /**
   * Settles a confirmed on-chain withdrawal: debits locked liability and credits hot wallet + fee accounts.
   */
  async settleConfirmedWithdrawal(
    withdrawalId: string,
    blockNumber: number,
    confirmations: number
  ): Promise<CryptoWithdrawalRecord> {
    return this.runAtomic(() => {
      const wd = this.state.withdrawals.find((w) => w.id === withdrawalId);
      if (!wd) throw new Error('طلب السحب غير موجود');
      if (wd.status === 'COMPLETED' && wd.settleJournalId) return { ...wd };

      const account = this.state.accounts.find((a) => a.id === wd.accountId);
      if (!account) throw new Error('حساب USDT غير موجود');

      const totalDebit = BigInt(wd.totalDebitMicro);
      const principal = BigInt(wd.amountMicro);
      const netFee = BigInt(wd.networkFeeMicro);
      const svcFee = BigInt(wd.serviceFeeMicro);
      const lockedCur = BigInt(account.lockedMicro);
      const nextLocked = lockedCur >= totalDebit ? lockedCur - totalDebit : 0n;
      const nowIso = new Date().toISOString();

      account.lockedMicro = nextLocked.toString();
      account.version += 1;
      account.updatedAt = nowIso;

      const entries: Array<Omit<CryptoLedgerEntryRecord, 'id' | 'journalId' | 'createdAt'>> = [
        {
          referenceId: wd.referenceNumber,
          txType: 'WITHDRAWAL_SETTLE',
          ledgerAccountCode: `SYS:LIABILITY:USER_LOCKED_WITHDRAWAL:${wd.networkCode}`,
          userId: wd.userId,
          assetCode: 'USDT',
          networkCode: wd.networkCode,
          direction: 'DEBIT',
          amountMicro: totalDebit.toString(),
          balanceAfterMicro: nextLocked.toString(),
          idempotencyKey: `settle:${wd.idempotencyKey}`,
        },
        {
          referenceId: wd.referenceNumber,
          txType: 'WITHDRAWAL_SETTLE',
          ledgerAccountCode: `SYS:ASSET:TRON_HOT_WALLET:${wd.networkCode}`,
          userId: null,
          assetCode: 'USDT',
          networkCode: wd.networkCode,
          direction: 'CREDIT',
          amountMicro: principal.toString(),
          balanceAfterMicro: '0',
          idempotencyKey: `settle:${wd.idempotencyKey}`,
        },
      ];
      if (svcFee > 0n) {
        entries.push({
          referenceId: wd.referenceNumber,
          txType: 'FEE_CAPTURE',
          ledgerAccountCode: `SYS:REVENUE:USDT_SERVICE_FEES:${wd.networkCode}`,
          userId: null,
          assetCode: 'USDT',
          networkCode: wd.networkCode,
          direction: 'CREDIT',
          amountMicro: svcFee.toString(),
          balanceAfterMicro: '0',
          idempotencyKey: `settle:${wd.idempotencyKey}`,
        });
      }
      if (netFee > 0n) {
        entries.push({
          referenceId: wd.referenceNumber,
          txType: 'FEE_CAPTURE',
          ledgerAccountCode: `SYS:EXPENSE:TRON_NETWORK_FEES:${wd.networkCode}`,
          userId: null,
          assetCode: 'USDT',
          networkCode: wd.networkCode,
          direction: 'CREDIT',
          amountMicro: netFee.toString(),
          balanceAfterMicro: '0',
          idempotencyKey: `settle:${wd.idempotencyKey}`,
        });
      }

      const settleJournalId = this.appendJournal(entries);
      wd.status = 'COMPLETED';
      wd.blockNumber = blockNumber;
      wd.confirmations = confirmations;
      wd.settleJournalId = settleJournalId;
      wd.completedAt = nowIso;
      wd.updatedAt = nowIso;

      this.syncWithdrawalTxStatus(wd.referenceNumber, 'COMPLETED', wd.txHash, undefined, blockNumber, confirmations);
      this.saveState();
      return { ...wd };
    });
  }

  async reconcilePendingWithdrawalsOnChain(): Promise<{ checked: number; completed: number; failed: number }> {
    const pending = this.state.withdrawals.filter(
      (w) => (w.status === 'BROADCASTED' || w.status === 'CONFIRMING') && Boolean(w.txHash)
    );
    let completed = 0;
    let failed = 0;
    for (const wd of pending) {
      try {
        const client = this.createTronGridClient(wd.networkCode);
        const solidityBlock = await client.getSolidityBlockNumber();
        const info = await client.getTransactionInfoById(wd.txHash!);
        if (!info) continue;
        const result = info.receipt?.result;
        if (result === 'SUCCESS') {
          const txBlock = info.blockNumber ?? 0;
          const conf = txBlock > 0 && solidityBlock >= txBlock ? solidityBlock - txBlock + 1 : 0;
          const required = this.state.networkSettings[wd.networkCode].requiredConfirmations;
          if (conf >= required) {
            await this.settleConfirmedWithdrawal(wd.id, txBlock, conf);
            completed += 1;
          } else {
            await this.runAtomic(() => {
              const live = this.state.withdrawals.find((x) => x.id === wd.id);
              if (live) {
                live.status = 'CONFIRMING';
                live.blockNumber = txBlock;
                live.confirmations = conf;
                live.updatedAt = new Date().toISOString();
                this.syncWithdrawalTxStatus(live.referenceNumber, 'CONFIRMING', live.txHash, undefined, txBlock, conf);
                this.saveState();
              }
            });
          }
        } else if (result && result !== 'SUCCESS') {
          await this.refundFailedWithdrawal(wd.id, `فشل العقد الذكي على شبكة TRON: ${result}`, 'FAILED');
          failed += 1;
        }
      } catch {
        // Keep BROADCASTED/CONFIRMING — never refund without on-chain confirmation of failure
      }
    }
    return { checked: pending.length, completed, failed };
  }

  private syncWithdrawalTxStatus(
    referenceNumber: string,
    status: CryptoTxLifecycleStatus,
    txHash?: string,
    failureReason?: string,
    blockNumber?: number,
    confirmations?: number
  ): void {
    const tx = this.state.transactions.find((t) => t.referenceNumber === referenceNumber);
    if (!tx) return;
    tx.status = status;
    if (txHash) tx.txHash = txHash;
    if (failureReason) tx.failureReason = failureReason;
    if (blockNumber !== undefined) tx.blockNumber = blockNumber;
    if (confirmations !== undefined) tx.confirmations = confirmations;
    tx.updatedAt = new Date().toISOString();
  }

  async updateNetworkSettings(params: {
    networkCode?: TronNetworkCode;
    switchActiveNetwork?: TronNetworkCode;
    patch: Partial<{
      depositsEnabled: boolean;
      withdrawalsEnabled: boolean;
      internalTransfersEnabled: boolean;
      emergencyWithdrawalStop: boolean;
      withdrawalMode: 'MANUAL_APPROVAL' | 'AUTO';
      kycRequiredForWithdrawal: boolean;
      requiredConfirmations: number;
      minDepositUsdt: string;
      minWithdrawalUsdt: string;
      maxWithdrawalUsdt: string;
      dailyWithdrawalLimitUsdt: string;
      maxDailyWithdrawalCount: number;
      networkFeeUsdt: string;
      serviceFeeUsdt: string;
      serviceFeeBps: number;
      hotWalletAddress: string;
      tokenContractAddress: string;
    }>;
    actorUid: string;
    actorRole: string;
  }): Promise<CryptoNetworkSettingsRecord> {
    return this.runAtomic(() => {
      if (params.switchActiveNetwork === 'TRON_MAINNET' || params.switchActiveNetwork === 'TRON_NILE') {
        this.state.activeNetwork = params.switchActiveNetwork;
        this.state.networkSettings.TRON_NILE.isActive = params.switchActiveNetwork === 'TRON_NILE';
        this.state.networkSettings.TRON_MAINNET.isActive = params.switchActiveNetwork === 'TRON_MAINNET';
      }
      const net = params.networkCode || this.state.activeNetwork;
      const target = this.state.networkSettings[net];
      const p = params.patch;

      if (typeof p.depositsEnabled === 'boolean') target.depositsEnabled = p.depositsEnabled;
      if (this.filePath === ':memory:') {
        if (typeof p.withdrawalsEnabled === 'boolean') target.withdrawalsEnabled = p.withdrawalsEnabled;
        if (typeof p.emergencyWithdrawalStop === 'boolean') target.emergencyWithdrawalStop = p.emergencyWithdrawalStop;
        if (p.withdrawalMode === 'MANUAL_APPROVAL' || p.withdrawalMode === 'AUTO') target.withdrawalMode = p.withdrawalMode;
      } else {
        if (
          typeof p.withdrawalsEnabled === 'boolean' ||
          typeof p.emergencyWithdrawalStop === 'boolean' ||
          p.withdrawalMode === 'MANUAL_APPROVAL' ||
          p.withdrawalMode === 'AUTO'
        ) {
          const synced = sharedExternalWithdrawalConfig.update({
            external_withdrawals_enabled: p.withdrawalsEnabled,
            external_withdrawals_emergency_stop: p.emergencyWithdrawalStop,
            approval_policy:
              p.withdrawalMode === 'MANUAL_APPROVAL'
                ? 'EXCEPTIONAL_MANUAL_REVIEW'
                : p.withdrawalMode === 'AUTO'
                  ? 'AUTO_WITH_RISK_CONTROLS'
                  : undefined,
            actorId: params.actorUid,
            reason: 'تحديث عبر لوحة إعدادات USDT',
            readinessVerified: false, // Must be verified via canonical enable endpoint!
          });
          target.withdrawalsEnabled = synced.external_withdrawals_enabled;
          target.emergencyWithdrawalStop = synced.external_withdrawals_emergency_stop;
          target.withdrawalMode =
            synced.approval_policy === 'AUTO_WITH_RISK_CONTROLS' ? 'AUTO' : 'MANUAL_APPROVAL';
        }
      }
      if (typeof p.kycRequiredForWithdrawal === 'boolean') target.kycRequiredForWithdrawal = p.kycRequiredForWithdrawal;
      if (p.requiredConfirmations !== undefined) {
        const c = Math.trunc(Number(p.requiredConfirmations));
        if (c < 1 || c > 100) throw new Error('عدد التأكيدات يجب أن يكون بين 1 و 100');
        target.requiredConfirmations = c;
      }
      if (p.minDepositUsdt !== undefined) target.minDepositMicro = parseUsdtToMicro(p.minDepositUsdt).toString();
      if (p.minWithdrawalUsdt !== undefined) target.minWithdrawalMicro = parseUsdtToMicro(p.minWithdrawalUsdt).toString();
      if (p.maxWithdrawalUsdt !== undefined) target.maxWithdrawalMicro = parseUsdtToMicro(p.maxWithdrawalUsdt).toString();
      if (p.dailyWithdrawalLimitUsdt !== undefined) {
        target.dailyWithdrawalLimitMicro = parseUsdtToMicro(p.dailyWithdrawalLimitUsdt).toString();
      }
      if (p.maxDailyWithdrawalCount !== undefined) {
        const cnt = Math.trunc(Number(p.maxDailyWithdrawalCount));
        if (cnt < 1 || cnt > 500) throw new Error('حد عدد عمليات السحب اليومية غير صالح');
        target.maxDailyWithdrawalCount = cnt;
      }
      if (p.networkFeeUsdt !== undefined) target.networkFeeMicro = parseUsdtToMicro(p.networkFeeUsdt).toString();
      if (p.serviceFeeUsdt !== undefined) target.serviceFeeMicro = parseUsdtToMicro(p.serviceFeeUsdt).toString();
      if (p.serviceFeeBps !== undefined) {
        const bps = Math.trunc(Number(p.serviceFeeBps));
        if (bps < 0 || bps > 1000) throw new Error('نسبة رسوم الخدمة (bps) يجب أن تكون بين 0 و 1000');
        target.serviceFeeBps = bps;
      }
      if (p.hotWalletAddress !== undefined) {
        const trimmed = p.hotWalletAddress.trim();
        target.hotWalletAddress = trimmed ? assertValidTronAddress(trimmed) : '';
      }
      if (p.tokenContractAddress !== undefined) {
        target.tokenContractAddress = assertValidTronAddress(p.tokenContractAddress.trim());
      }

      target.updatedBy = params.actorUid;
      target.updatedAt = new Date().toISOString();

      this.appendAudit({
        actorUserId: params.actorUid,
        actorRole: params.actorRole,
        action: 'USDT_SETTINGS_UPDATED',
        targetType: 'crypto_network_settings',
        targetId: net,
        networkCode: net,
      });
      this.saveState();
      return { ...target };
    });
  }

  getUserTransactions(userId: string, networkCode?: TronNetworkCode, limit = 100): CryptoTransactionRecord[] {
    const net = networkCode || this.state.activeNetwork;
    return this.state.transactions
      .filter((t) => t.userId === userId && t.networkCode === net)
      .slice(0, limit)
      .map((t) => ({ ...t }));
  }

  getUserDeposits(userId: string, networkCode?: TronNetworkCode): CryptoDepositRecord[] {
    const net = networkCode || this.state.activeNetwork;
    return this.state.deposits
      .filter((d) => d.userId === userId && d.networkCode === net)
      .map((d) => ({ ...d }));
  }

  getUserWithdrawals(userId: string, networkCode?: TronNetworkCode): CryptoWithdrawalRecord[] {
    const net = networkCode || this.state.activeNetwork;
    return this.state.withdrawals
      .filter((w) => w.userId === userId && w.networkCode === net)
      .map((w) => ({ ...w }));
  }

  verifyLedgerReconciliation(networkCode?: TronNetworkCode) {
    const net = networkCode || this.state.activeNetwork;
    let totalDebits = 0n;
    let totalCredits = 0n;
    let entryCount = 0;
    for (const e of this.state.ledgerEntries) {
      if (e.networkCode !== net) continue;
      entryCount += 1;
      if (e.direction === 'DEBIT') totalDebits += BigInt(e.amountMicro);
      else totalCredits += BigInt(e.amountMicro);
    }
    return {
      networkCode: net,
      balanced: totalDebits === totalCredits,
      entryCount,
      totalDebitsMicro: totalDebits.toString(),
      totalCreditsMicro: totalCredits.toString(),
      discrepancyMicro: (totalDebits - totalCredits).toString(),
    };
  }

  async getAdminDashboardSummary(fetchLiveHotWallet = false) {
    const net = this.state.activeNetwork;
    const settings = this.state.networkSettings[net];
    const accounts = this.state.accounts.filter((a) => a.networkCode === net);
    const deposits = this.state.deposits.filter((d) => d.networkCode === net);
    const withdrawals = this.state.withdrawals.filter((w) => w.networkCode === net);
    const txs = this.state.transactions.filter((t) => t.networkCode === net);

    const totalAvailable = accounts.reduce((s, a) => s + BigInt(a.availableMicro), 0n);
    const totalLocked = accounts.reduce((s, a) => s + BigInt(a.lockedMicro), 0n);
    const totalDeposits = deposits
      .filter((d) => d.status === 'COMPLETED')
      .reduce((s, d) => s + BigInt(d.amountMicro), 0n);
    const totalWithdrawals = withdrawals
      .filter((w) => w.status === 'COMPLETED')
      .reduce((s, w) => s + BigInt(w.amountMicro), 0n);

    const pendingCount = withdrawals.filter((w) =>
      ['PENDING', 'APPROVED', 'PROCESSING', 'BROADCASTED', 'CONFIRMING'].includes(w.status)
    ).length;
    const completedCount = txs.filter((t) => t.status === 'COMPLETED').length;
    const failedCount = txs.filter((t) => ['FAILED', 'REJECTED', 'CANCELLED'].includes(t.status)).length;

    const custodyStatus = this.getPublicCustodyStatus();
    let hotWalletOnChain: {
      address: string;
      usdtMicro: string | null;
      trxSun: string | null;
      error?: string;
    } | null = null;

    if (fetchLiveHotWallet && custodyStatus.hotWalletAddress && isValidTronAddress(custodyStatus.hotWalletAddress)) {
      const client = this.createTronGridClient(net);
      try {
        const [usdtMicro, trxSun] = await Promise.all([
          client.getUsdtBalanceMicro(custodyStatus.hotWalletAddress, settings.tokenContractAddress),
          client.getTrxBalanceSun(custodyStatus.hotWalletAddress),
        ]);
        hotWalletOnChain = {
          address: custodyStatus.hotWalletAddress,
          usdtMicro: usdtMicro.toString(),
          trxSun: trxSun.toString(),
        };
      } catch (err) {
        hotWalletOnChain = {
          address: custodyStatus.hotWalletAddress,
          usdtMicro: null,
          trxSun: null,
          error: err instanceof Error ? err.message : 'تعذر قراءة رصيد المحفظة الساخنة',
        };
      }
    }

    return {
      activeNetwork: net,
      settings: this.getAllNetworkSettings(),
      custody: custodyStatus,
      lastTronGridHealth: this.lastTronGridHealth,
      kpis: {
        usersCount: accounts.length,
        totalAvailableMicro: totalAvailable.toString(),
        totalLockedMicro: totalLocked.toString(),
        totalUserBalanceMicro: (totalAvailable + totalLocked).toString(),
        totalDepositsMicro: totalDeposits.toString(),
        totalWithdrawalsMicro: totalWithdrawals.toString(),
        pendingCount,
        completedCount,
        failedCount,
      },
      hotWalletOnChain,
      reconciliation: this.verifyLedgerReconciliation(net),
      withdrawals: withdrawals.slice(0, 100),
      auditLogs: this.state.auditLogs.slice(0, 60),
    };
  }

  queryAdminTransactions(filters: {
    search?: string;
    status?: string;
    fromIso?: string;
    toIso?: string;
    networkCode?: TronNetworkCode;
  }): CryptoTransactionRecord[] {
    const net = filters.networkCode || this.state.activeNetwork;
    const q = String(filters.search || '').trim().toLowerCase();
    const st = String(filters.status || '').trim().toUpperCase();
    const fromMs = filters.fromIso ? Date.parse(filters.fromIso) : 0;
    const toMs = filters.toIso ? Date.parse(filters.toIso) + 86_400_000 : Number.MAX_SAFE_INTEGER;

    return this.state.transactions
      .filter((t) => {
        if (t.networkCode !== net) return false;
        if (st && st !== 'ALL' && t.status !== st) return false;
        const createdMs = Date.parse(t.createdAt);
        if (Number.isFinite(fromMs) && createdMs < fromMs) return false;
        if (Number.isFinite(toMs) && createdMs > toMs) return false;
        if (q) {
          const hay = [
            t.userId,
            t.referenceNumber,
            t.txHash || '',
            t.fromAddress || '',
            t.toAddress || '',
            t.counterpartyUserId || '',
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .slice(0, 500);
  }

  exportTransactionsCsv(filters: {
    search?: string;
    status?: string;
    fromIso?: string;
    toIso?: string;
  }): string {
    const rows = this.queryAdminTransactions(filters);
    const header = [
      'reference_number',
      'user_id',
      'type',
      'network',
      'amount_usdt',
      'network_fee_usdt',
      'service_fee_usdt',
      'total_usdt',
      'status',
      'from_address',
      'to_address',
      'tx_hash',
      'created_at',
    ].join(',');
    const lines = rows.map((r) =>
      [
        sanitizeCsvCell(r.referenceNumber),
        sanitizeCsvCell(r.userId),
        sanitizeCsvCell(r.txType),
        sanitizeCsvCell(r.networkCode),
        sanitizeCsvCell(formatMicroToUsdt(r.amountMicro)),
        sanitizeCsvCell(formatMicroToUsdt(r.networkFeeMicro)),
        sanitizeCsvCell(formatMicroToUsdt(r.serviceFeeMicro)),
        sanitizeCsvCell(formatMicroToUsdt(r.totalAmountMicro)),
        sanitizeCsvCell(r.status),
        sanitizeCsvCell(r.fromAddress || ''),
        sanitizeCsvCell(r.toAddress || ''),
        sanitizeCsvCell(r.txHash || ''),
        sanitizeCsvCell(r.createdAt),
      ].join(',')
    );
    return `\uFEFF${[header, ...lines].join('\n')}`;
  }

  startBackgroundMonitor(intervalMs = 45_000): void {
    if (this.monitorIntervalHandle) return;
    this.monitorIntervalHandle = setInterval(() => {
      if (this.monitorRunning) return;
      if (this.state.depositAddresses.length === 0 && this.state.withdrawals.length === 0) return;
      this.monitorRunning = true;
      Promise.allSettled([
        this.scanDepositsOnChain(),
        this.reconcilePendingWithdrawalsOnChain(),
      ]).finally(() => {
        this.monitorRunning = false;
      });
    }, intervalMs);
    if (typeof this.monitorIntervalHandle.unref === 'function') {
      this.monitorIntervalHandle.unref();
    }
  }

  stopBackgroundMonitor(): void {
    if (this.monitorIntervalHandle) {
      clearInterval(this.monitorIntervalHandle);
      this.monitorIntervalHandle = null;
    }
  }

  /**
   * Lists / searches registered RUKN users for Admin Corporate USDT Disbursement & Direct Top-Up.
   * Returns safe account metadata + internal USDT balance + deposit address (never exposes secrets).
   */
  searchUsersForAdmin(queryRaw?: string, networkCode?: TronNetworkCode): Array<{
    userId: string;
    displayName: string;
    accountNumber: string;
    username: string;
    phoneMasked: string;
    kycStatus: string;
    accountStatus: string;
    availableMicro: string;
    lockedMicro: string;
    depositAddress: string | null;
    networkCode: TronNetworkCode;
  }> {
    const net = networkCode || this.state.activeNetwork;
    const q = String(queryRaw || '').trim();
    const qLower = q.toLowerCase();
    const digitsOnly = q.replace(/\D/g, '');
    const phoneHash = digitsOnly.length >= 7 ? crypto.createHash('sha256').update(digitsOnly).digest('hex') : '';
    const qPlusHash = q.startsWith('+') ? crypto.createHash('sha256').update(q).digest('hex') : '';

    // Collect union of userIds from directory + accounts
    const userIds = new Set<string>();
    for (const d of this.state.directory) userIds.add(d.userId);
    for (const a of this.state.accounts) userIds.add(a.userId);

    const results: Array<{
      userId: string;
      displayName: string;
      accountNumber: string;
      username: string;
      phoneMasked: string;
      kycStatus: string;
      accountStatus: string;
      availableMicro: string;
      lockedMicro: string;
      depositAddress: string | null;
      networkCode: TronNetworkCode;
    }> = [];

    for (const uid of userIds) {
      const dir = this.state.directory.find((d) => d.userId === uid);
      const acc = this.state.accounts.find((a) => a.userId === uid && a.networkCode === net);
      const addr = this.state.depositAddresses.find((d) => d.userId === uid && d.networkCode === net && d.isActive);

      const displayName = dir?.displayName || 'مستخدم محفظة الركن';
      const accountNumber = dir?.accountNumber || '';
      const username = dir?.username || '';
      const phoneMasked = dir?.phoneMasked || '';

      if (q) {
        const hay = [uid, displayName, accountNumber, username, phoneMasked, addr?.address || '']
          .join(' ')
          .toLowerCase();
        const hashHit = Boolean(dir?.phoneHash && (dir.phoneHash === phoneHash || dir.phoneHash === qPlusHash));
        if (!hay.includes(qLower) && !hashHit) continue;
      }

      results.push({
        userId: uid,
        displayName,
        accountNumber,
        username,
        phoneMasked,
        kycStatus: dir?.kycStatus || 'UNKNOWN',
        accountStatus: acc?.accountStatus || 'ACTIVE',
        availableMicro: acc?.availableMicro || '0',
        lockedMicro: acc?.lockedMicro || '0',
        depositAddress: addr?.address || null,
        networkCode: net,
      });
    }

    return results.slice(0, 50);
  }

  getUserUsdtBalanceSnapshot(userId: string, networkCode?: TronNetworkCode): {
    userId: string;
    networkCode: TronNetworkCode;
    availableMicro: string;
    lockedMicro: string;
    accountStatus: string;
    depositAddress: string | null;
  } {
    const net = networkCode || this.state.activeNetwork;
    const acc = this.state.accounts.find((a) => a.userId === userId && a.networkCode === net);
    const addr = this.state.depositAddresses.find((d) => d.userId === userId && d.networkCode === net && d.isActive);
    return {
      userId,
      networkCode: net,
      availableMicro: acc?.availableMicro || '0',
      lockedMicro: acc?.lockedMicro || '0',
      accountStatus: acc?.accountStatus || 'ACTIVE',
      depositAddress: addr?.address || null,
    };
  }

  /**
   * Executes an atomic, fee-free INTERNAL credit from Corporate Treasury to a RUKN user's USDT wallet.
   * Zero blockchain TX, zero TRON gas fee, balanced double-entry journal, strict idempotency.
   */
  async applyCorporateInternalCredit(params: {
    userId: string;
    amountMicro: string;
    idempotencyKey: string;
    referenceNumber: string;
    counterpartyLabel: string;
    note?: string;
    actorUserId: string;
    actorRole: string;
    networkCode?: TronNetworkCode;
    operationType?: string;
    recipientDisplayName?: string;
    recipientAccountNumber?: string;
  }): Promise<{
    tx: CryptoTransactionRecord;
    balanceBeforeMicro: string;
    balanceAfterMicro: string;
    journalId: string;
    idempotentReplay: boolean;
  }> {
    const net = params.networkCode || this.state.activeNetwork;
    const idem = String(params.idempotencyKey || '').trim();
    if (!idem) {
      throw new Error('مفتاح منع التكرار (idempotencyKey) مطلوب');
    }
    const amt = BigInt(params.amountMicro);
    if (amt <= 0n) {
      throw new Error('مبلغ الشحن أو الصرف يجب أن يكون أكبر من صفر');
    }

    return this.runAtomic(() => {
      const existingTx = this.state.transactions.find(
        (t) => t.idempotencyKey === idem && t.txType === 'INTERNAL_RECEIVED'
      );
      if (existingTx) {
        const curAcc = this.state.accounts.find((a) => a.userId === params.userId && a.networkCode === net);
        const curBal = curAcc?.availableMicro || '0';
        const before = (BigInt(curBal) - BigInt(existingTx.amountMicro)).toString();
        return {
          tx: existingTx,
          balanceBeforeMicro: BigInt(before) >= 0n ? before : '0',
          balanceAfterMicro: curBal,
          journalId: existingTx.journalId || '',
          idempotentReplay: true,
        };
      }

      let acc = this.state.accounts.find((a) => a.userId === params.userId && a.networkCode === net);
      const nowIso = new Date().toISOString();
      if (!acc) {
        acc = {
          id: crypto.randomUUID(),
          userId: params.userId,
          assetCode: 'USDT',
          networkCode: net,
          availableMicro: '0',
          lockedMicro: '0',
          accountStatus: 'ACTIVE',
          derivationIndex: null,
          version: 1,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        this.state.accounts.push(acc);
      }
      if (acc.accountStatus === 'FROZEN' || acc.accountStatus === 'CLOSED') {
        throw new Error(`لا يمكن إضافة رصيد لحساب مستخدم في الحالة ${acc.accountStatus}`);
      }

      // Ensure directory entry exists so user appears in future searches
      if (!this.state.directory.some((d) => d.userId === params.userId) && params.recipientDisplayName) {
        this.state.directory.push({
          userId: params.userId,
          accountNumber: params.recipientAccountNumber || '',
          username: '',
          displayName: params.recipientDisplayName,
          kycStatus: 'VERIFIED',
          updatedAt: nowIso,
        });
      }

      const balanceBeforeMicro = acc.availableMicro;
      const balanceAfterMicro = (BigInt(acc.availableMicro) + amt).toString();
      acc.availableMicro = balanceAfterMicro;
      acc.version += 1;
      acc.updatedAt = nowIso;

      const journalId = this.appendJournal([
        {
          referenceId: params.referenceNumber,
          txType: 'ADMIN_ADJUSTMENT',
          ledgerAccountCode: `CORP_TREASURY_USDT_OUT:${net}`,
          userId: null,
          assetCode: 'USDT',
          networkCode: net,
          direction: 'DEBIT',
          amountMicro: amt.toString(),
          balanceAfterMicro: '0',
          sourceType: 'CORPORATE_ALLOCATION',
          blockchainTxid: null,
          idempotencyKey: `${idem}:debit`,
          metadata: {
            operationType: params.operationType || 'CORPORATE_USDT_DISBURSEMENT',
            recipientUserId: params.userId,
            onChainBacked: false,
          },
        },
        {
          referenceId: params.referenceNumber,
          txType: 'ADMIN_ADJUSTMENT',
          ledgerAccountCode: `USER_USDT_AVAILABLE:${params.userId}`,
          userId: params.userId,
          assetCode: 'USDT',
          networkCode: net,
          direction: 'CREDIT',
          amountMicro: amt.toString(),
          balanceAfterMicro,
          sourceType: 'CORPORATE_ALLOCATION',
          blockchainTxid: null,
          idempotencyKey: `${idem}:credit`,
          metadata: {
            operationType: params.operationType || 'CORPORATE_USDT_DISBURSEMENT',
            onChainBacked: false,
          },
        },
      ]);

      const tx: CryptoTransactionRecord = {
        id: crypto.randomUUID(),
        referenceNumber: params.referenceNumber,
        idempotencyKey: idem,
        userId: params.userId,
        counterpartyLabel: params.counterpartyLabel,
        txType: 'INTERNAL_RECEIVED',
        sourceType: 'CORPORATE_ALLOCATION',
        blockchainTxid: null,
        onChainBacked: false,
        assetCode: 'USDT',
        networkCode: net,
        amountMicro: amt.toString(),
        networkFeeMicro: '0',
        serviceFeeMicro: '0',
        totalAmountMicro: amt.toString(),
        status: 'COMPLETED',
        confirmations: 0,
        note: params.note,
        journalId,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.state.transactions.unshift(tx);

      this.appendAudit({
        actorUserId: params.actorUserId,
        actorRole: params.actorRole,
        action: 'CORPORATE_USDT_INTERNAL_CREDIT',
        targetType: 'USDT_ACCOUNT',
        targetId: params.userId,
        networkCode: net,
        reason: params.note || params.operationType || 'شحن أو صرف داخلي من الحساب المؤسسي',
      });

      this.saveState();
      return {
        tx,
        balanceBeforeMicro,
        balanceAfterMicro,
        journalId,
        idempotentReplay: false,
      };
    });
  }

  /**
   * Immutable reversal for a prior corporate internal credit (never deletes original records).
   * Blocks negative user balance.
   */
  async reverseCorporateInternalCredit(params: {
    userId: string;
    amountMicro: string;
    idempotencyKey: string;
    referenceNumber: string;
    reason: string;
    actorUserId: string;
    actorRole: string;
    networkCode?: TronNetworkCode;
  }): Promise<{ balanceAfterMicro: string; journalId: string }> {
    const net = params.networkCode || this.state.activeNetwork;
    const amt = BigInt(params.amountMicro);
    if (amt <= 0n) throw new Error('مبلغ العكس يجب أن يكون أكبر من صفر');

    return this.runAtomic(() => {
      const acc = this.state.accounts.find((a) => a.userId === params.userId && a.networkCode === net);
      if (!acc || BigInt(acc.availableMicro) < amt) {
        throw new Error('رصيد المستخدم المتاح غير كافٍ لعكس العملية (يمنع الرصيد السالب)');
      }
      const nowIso = new Date().toISOString();
      const balanceAfterMicro = (BigInt(acc.availableMicro) - amt).toString();
      acc.availableMicro = balanceAfterMicro;
      acc.version += 1;
      acc.updatedAt = nowIso;

      const journalId = this.appendJournal([
        {
          referenceId: params.referenceNumber,
          txType: 'ADMIN_ADJUSTMENT',
          ledgerAccountCode: `USER_USDT_AVAILABLE:${params.userId}`,
          userId: params.userId,
          assetCode: 'USDT',
          networkCode: net,
          direction: 'DEBIT',
          amountMicro: amt.toString(),
          balanceAfterMicro,
          idempotencyKey: `${params.idempotencyKey}:rev_debit`,
        },
        {
          referenceId: params.referenceNumber,
          txType: 'ADMIN_ADJUSTMENT',
          ledgerAccountCode: `CORP_TREASURY_USDT_OUT:${net}`,
          userId: null,
          assetCode: 'USDT',
          networkCode: net,
          direction: 'CREDIT',
          amountMicro: amt.toString(),
          balanceAfterMicro: '0',
          idempotencyKey: `${params.idempotencyKey}:rev_credit`,
        },
      ]);

      this.state.transactions.unshift({
        id: crypto.randomUUID(),
        referenceNumber: params.referenceNumber,
        idempotencyKey: params.idempotencyKey,
        userId: params.userId,
        counterpartyLabel: 'قيد عكسي – الحساب المؤسسي',
        txType: 'INTERNAL_SENT',
        sourceType: 'CORRECTIVE_ADJUSTMENT',
        blockchainTxid: null,
        onChainBacked: false,
        assetCode: 'USDT',
        networkCode: net,
        amountMicro: amt.toString(),
        networkFeeMicro: '0',
        serviceFeeMicro: '0',
        totalAmountMicro: amt.toString(),
        status: 'COMPLETED',
        confirmations: 0,
        note: params.reason,
        journalId,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      this.appendAudit({
        actorUserId: params.actorUserId,
        actorRole: params.actorRole,
        action: 'CORPORATE_USDT_INTERNAL_REVERSAL',
        targetType: 'USDT_ACCOUNT',
        targetId: params.userId,
        networkCode: net,
        reason: params.reason,
      });
      this.saveState();
      return { balanceAfterMicro, journalId };
    });
  }

  getLedgerEntriesByReference(referenceId: string): CryptoLedgerEntryRecord[] {
    const clean = String(referenceId || '').trim();
    return this.state.ledgerEntries
      .filter((e) => e.referenceId === clean)
      .map((e) => ({ ...e }));
  }

  getUserWithdrawableBackedBalance(userId: string, networkCode?: TronNetworkCode) {
    const net = networkCode || this.state.activeNetwork;
    const acc = this.state.accounts.find((a) => a.userId === userId && a.networkCode === net);
    const availableMicro = BigInt(acc?.availableMicro || '0');
    const confirmedDeposits = this.state.deposits
      .filter((d) => d.userId === userId && d.networkCode === net && d.status === 'COMPLETED' && Boolean(d.txHash))
      .reduce((sum, d) => sum + BigInt(d.amountMicro), 0n);
    const completedWithdrawals = this.state.withdrawals
      .filter((w) => w.userId === userId && w.networkCode === net && w.status === 'COMPLETED')
      .reduce((sum, w) => sum + BigInt(w.totalDebitMicro), 0n);
    const netBacked = confirmedDeposits > completedWithdrawals ? confirmedDeposits - completedWithdrawals : 0n;
    const verifiedBacked = netBacked < availableMicro ? netBacked : availableMicro;
    const unverifiedInternal = availableMicro > verifiedBacked ? availableMicro - verifiedBacked : 0n;
    return {
      availableMicro: availableMicro.toString(),
      verifiedBackedMicro: verifiedBacked.toString(),
      unverifiedInternalMicro: unverifiedInternal.toString(),
    };
  }

  getAccountingBreakdown(networkCode?: TronNetworkCode) {
    const net = networkCode || this.state.activeNetwork;
    const accounts = this.state.accounts.filter((a) => a.networkCode === net);
    const deposits = this.state.deposits.filter((d) => d.networkCode === net);
    const withdrawals = this.state.withdrawals.filter((w) => w.networkCode === net);
    const txs = this.state.transactions.filter((t) => t.networkCode === net);

    const availableBalance = accounts.reduce((s, a) => s + BigInt(a.availableMicro), 0n);
    const reservedBalance = accounts.reduce((s, a) => s + BigInt(a.lockedMicro), 0n);
    const ledgerBalance = availableBalance + reservedBalance;

    const confirmedDeposits = deposits
      .filter((d) => d.status === 'COMPLETED' && Boolean(d.txHash))
      .reduce((s, d) => s + BigInt(d.amountMicro), 0n);

    const confirmedWithdrawals = withdrawals
      .filter((w) => w.status === 'COMPLETED' && Boolean(w.txHash))
      .reduce((s, w) => s + BigInt(w.amountMicro), 0n);

    let internalTransfers = 0n;
    let corporateAllocations = 0n;
    const unverifiedReferences: Array<{
      referenceNumber: string;
      userId: string;
      amountMicro: string;
      sourceType: FinancialSourceType;
      txType: string;
      createdAt: string;
    }> = [];

    for (const tx of txs) {
      if (tx.status !== 'COMPLETED') continue;
      if (tx.txType === 'INTERNAL_RECEIVED') {
        const isCorp =
          tx.sourceType === 'CORPORATE_ALLOCATION' ||
          tx.referenceNumber.startsWith('CUS-') ||
          tx.referenceNumber.startsWith('ATU-') ||
          String(tx.counterpartyLabel || '').includes('الحساب المؤسسي');
        if (isCorp) {
          corporateAllocations += BigInt(tx.amountMicro);
          unverifiedReferences.push({
            referenceNumber: tx.referenceNumber,
            userId: tx.userId,
            amountMicro: tx.amountMicro,
            sourceType: 'CORPORATE_ALLOCATION',
            txType: tx.txType,
            createdAt: tx.createdAt,
          });
        } else {
          internalTransfers += BigInt(tx.amountMicro);
        }
      }
    }

    const verifiedBacked = confirmedDeposits > confirmedWithdrawals ? confirmedDeposits - confirmedWithdrawals : 0n;
    const cappedBacked = verifiedBacked < ledgerBalance ? verifiedBacked : ledgerBalance;
    const unverifiedInternal = ledgerBalance > cappedBacked ? ledgerBalance - cappedBacked : 0n;

    return {
      networkCode: net,
      ledgerBalanceMicro: ledgerBalance.toString(),
      availableBalanceMicro: availableBalance.toString(),
      reservedBalanceMicro: reservedBalance.toString(),
      confirmedDepositsMicro: confirmedDeposits.toString(),
      confirmedWithdrawalsMicro: confirmedWithdrawals.toString(),
      internalTransfersMicro: internalTransfers.toString(),
      corporateAllocationsMicro: corporateAllocations.toString(),
      verifiedBackedBalanceMicro: cappedBacked.toString(),
      unverifiedInternalBalanceMicro: unverifiedInternal.toString(),
      unverifiedReferences,
    };
  }

  /**
   * Append-only corrective adjustment journal entry (NEVER deletes or overwrites historical records).
   * Supports DEBIT (reduce user balance) or CREDIT (restore user balance) with balanced double-entry.
   */
  async postCorrectiveAdjustment(params: {
    userId: string;
    direction: 'DEBIT_USER' | 'CREDIT_USER';
    amountMicro: string;
    referenceNumber: string;
    relatedReference?: string;
    reason: string;
    actorUserId: string;
    actorRole: string;
    networkCode?: TronNetworkCode;
  }): Promise<{ journalId: string; balanceBeforeMicro: string; balanceAfterMicro: string }> {
    const net = params.networkCode || this.state.activeNetwork;
    const amt = BigInt(params.amountMicro);
    if (amt <= 0n) throw new Error('مبلغ القيد التصحيحي يجب أن يكون أكبر من صفر');
    const cleanReason = String(params.reason || '').trim();
    if (cleanReason.length < 5) throw new Error('سبب القيد التصحيحي إلزامي (5 أحرف على الأقل)');

    return this.runAtomic(() => {
      const acc = this.state.accounts.find((a) => a.userId === params.userId && a.networkCode === net);
      if (!acc) throw new Error('حساب USDT للمستخدم غير موجود على هذه الشبكة');
      const before = BigInt(acc.availableMicro);
      if (params.direction === 'DEBIT_USER' && before < amt) {
        throw new Error('رصيد المستخدم غير كافٍ لتنفيذ القيد التصحيحي (يُمنع الرصيد السالب)');
      }
      const after = params.direction === 'DEBIT_USER' ? before - amt : before + amt;
      const nowIso = new Date().toISOString();
      acc.availableMicro = after.toString();
      acc.version += 1;
      acc.updatedAt = nowIso;

      const idem = `corr:${params.referenceNumber}:${Date.now()}`;
      const journalId = this.appendJournal(
        params.direction === 'DEBIT_USER'
          ? [
              {
                referenceId: params.referenceNumber,
                txType: 'CORRECTIVE_ADJUSTMENT',
                ledgerAccountCode: `USER_USDT_AVAILABLE:${params.userId}`,
                userId: params.userId,
                assetCode: 'USDT',
                networkCode: net,
                direction: 'DEBIT',
                amountMicro: amt.toString(),
                balanceAfterMicro: after.toString(),
                sourceType: 'CORRECTIVE_ADJUSTMENT',
                blockchainTxid: null,
                idempotencyKey: `${idem}:d`,
                metadata: {
                  reason: cleanReason,
                  relatedReference: params.relatedReference || '',
                },
              },
              {
                referenceId: params.referenceNumber,
                txType: 'CORRECTIVE_ADJUSTMENT',
                ledgerAccountCode: `SYS:RECONCILIATION_SUSPENSE:${net}`,
                userId: null,
                assetCode: 'USDT',
                networkCode: net,
                direction: 'CREDIT',
                amountMicro: amt.toString(),
                balanceAfterMicro: '0',
                sourceType: 'CORRECTIVE_ADJUSTMENT',
                blockchainTxid: null,
                idempotencyKey: `${idem}:c`,
                metadata: {
                  reason: cleanReason,
                  relatedReference: params.relatedReference || '',
                },
              },
            ]
          : [
              {
                referenceId: params.referenceNumber,
                txType: 'CORRECTIVE_ADJUSTMENT',
                ledgerAccountCode: `SYS:RECONCILIATION_SUSPENSE:${net}`,
                userId: null,
                assetCode: 'USDT',
                networkCode: net,
                direction: 'DEBIT',
                amountMicro: amt.toString(),
                balanceAfterMicro: '0',
                sourceType: 'CORRECTIVE_ADJUSTMENT',
                blockchainTxid: null,
                idempotencyKey: `${idem}:d`,
                metadata: {
                  reason: cleanReason,
                  relatedReference: params.relatedReference || '',
                },
              },
              {
                referenceId: params.referenceNumber,
                txType: 'CORRECTIVE_ADJUSTMENT',
                ledgerAccountCode: `USER_USDT_AVAILABLE:${params.userId}`,
                userId: params.userId,
                assetCode: 'USDT',
                networkCode: net,
                direction: 'CREDIT',
                amountMicro: amt.toString(),
                balanceAfterMicro: after.toString(),
                sourceType: 'CORRECTIVE_ADJUSTMENT',
                blockchainTxid: null,
                idempotencyKey: `${idem}:c`,
                metadata: {
                  reason: cleanReason,
                  relatedReference: params.relatedReference || '',
                },
              },
            ]
      );

      this.appendAudit({
        actorUserId: params.actorUserId,
        actorRole: params.actorRole,
        action: 'LEDGER_CORRECTIVE_ADJUSTMENT',
        targetType: 'USDT_ACCOUNT',
        targetId: params.userId,
        networkCode: net,
        reason: `${params.direction} ${formatMicroToUsdt(amt, true)} USDT — ${cleanReason}`,
      });
      this.saveState();
      return {
        journalId,
        balanceBeforeMicro: before.toString(),
        balanceAfterMicro: after.toString(),
      };
    });
  }
}

export const defaultUsdtCustodialEngine = new UsdtCustodialEngine();
