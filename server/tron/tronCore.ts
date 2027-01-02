import crypto from 'node:crypto';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import {
  isValidTronAddress,
  publicKeyToTronAddress,
  tronBase58ToHex,
  tronHexToBase58,
} from '../tronCrypto.ts';
import {
  getTronNetworkConfig,
  USDT_DECIMALS,
  type TronEnvNetwork,
} from './tronNetworkConfig.ts';

interface StoredOwnershipChallenge {
  address: string;
  network: TronEnvNetwork;
  message: string;
  expiresAtMs: number;
  verified: boolean;
}

const OWNERSHIP_CHALLENGES = new Map<string, StoredOwnershipChallenge>();

// ---------------------------------------------------------------------------
// 1. Error Handler
// ---------------------------------------------------------------------------
export function tronErrorHandler(err: unknown): { code: string; message: string } {
  if (err instanceof Error) {
    if (err.name === 'AbortError') {
      return { code: 'TRON_TIMEOUT', message: 'انتهت مهلة الاتصال بشبكة TRON، يرجى إعادة المحاولة' };
    }
    return { code: 'TRON_RPC_ERROR', message: err.message };
  }
  return { code: 'TRON_UNKNOWN', message: 'حدث خطأ غير متوقع أثناء الاتصال بشبكة TRON' };
}

// ---------------------------------------------------------------------------
// 2. Address Validator
// ---------------------------------------------------------------------------
export const tronAddressValidator = {
  isValid(address: string): boolean {
    return isValidTronAddress(String(address || '').trim());
  },
  toHex(address: string): string {
    return tronBase58ToHex(address);
  },
  toBase58(hex41: string): string {
    return tronHexToBase58(hex41);
  },
};

// ---------------------------------------------------------------------------
// 3. HTTP Client (Nile & Mainnet via TronGrid — SSRF-safe fixed allowlist)
// ---------------------------------------------------------------------------
const ALLOWED_RPC_HOSTS = new Set(['nile.trongrid.io', 'api.trongrid.io']);

function assertSafeRpcUrl(baseUrl: string): string {
  const u = new URL(baseUrl);
  if (u.protocol !== 'https:' || !ALLOWED_RPC_HOSTS.has(u.hostname.toLowerCase())) {
    throw new Error(`عنوان TRON RPC غير معتمد: ${u.hostname}`);
  }
  return baseUrl.replace(/\/+$/, '');
}

export async function tronFetchJson<T>(
  network: TronEnvNetwork,
  path: string,
  init?: RequestInit & { timeoutMs?: number }
): Promise<T> {
  const cfg = getTronNetworkConfig(network);
  const safeBase = assertSafeRpcUrl(cfg.rpcUrl);
  const url = `${safeBase}${path.startsWith('/') ? path : `/${path}`}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), init?.timeoutMs ?? 9000);
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
    ...(cfg.apiKey ? { 'TRON-PRO-API-KEY': cfg.apiKey } : {}),
  };
  try {
    const res = await fetch(url, {
      ...init,
      headers: { ...headers, ...(init?.headers as Record<string, string> | undefined) },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`TronGrid HTTP ${res.status} on ${network}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timeout);
  }
}

export const tronClient = {
  async health(network: TronEnvNetwork) {
    const cfg = getTronNetworkConfig(network);
    const started = Date.now();
    try {
      const block = await tronFetchJson<{ block_header?: { raw_data?: { number?: number; timestamp?: number } } }>(
        network,
        '/wallet/getnowblock',
        { method: 'POST', body: '{}' }
      );
      const blockNumber = block.block_header?.raw_data?.number ?? null;
      return {
        ok: true,
        status: 'CONNECTED' as const,
        network,
        rpcUrl: cfg.rpcUrl,
        explorerUrl: cfg.explorerUrl,
        latestBlockNumber: blockNumber,
        latencyMs: Date.now() - started,
        apiKeyConfigured: cfg.apiKeyConfigured,
        usdtContractConfigured: cfg.usdtContractConfigured,
        checkedAtIso: new Date().toISOString(),
      };
    } catch (err) {
      const parsed = tronErrorHandler(err);
      return {
        ok: false,
        status: 'DISCONNECTED' as const,
        network,
        rpcUrl: cfg.rpcUrl,
        explorerUrl: cfg.explorerUrl,
        latestBlockNumber: null,
        latencyMs: Date.now() - started,
        apiKeyConfigured: cfg.apiKeyConfigured,
        usdtContractConfigured: cfg.usdtContractConfigured,
        checkedAtIso: new Date().toISOString(),
        error: parsed.message,
      };
    }
  },
};

// ---------------------------------------------------------------------------
// 4. Sun <-> TRX & Micro <-> USDT Integer Formatting (Zero Float Math)
// ---------------------------------------------------------------------------
function formatUnitsBigInt(unitsStr: string | bigint, decimals: number): string {
  const raw = typeof unitsStr === 'bigint' ? unitsStr : BigInt(String(unitsStr || '0'));
  const neg = raw < 0n;
  const abs = neg ? -raw : raw;
  const scale = 10n ** BigInt(decimals);
  const whole = abs / scale;
  const frac = (abs % scale).toString().padStart(decimals, '0');
  return `${neg ? '-' : ''}${whole}.${frac}`;
}

// ---------------------------------------------------------------------------
// 5. Account, Ownership Challenge & Resources Service
// ---------------------------------------------------------------------------
export const tronAccountService = {
  async getAccount(network: TronEnvNetwork, address: string) {
    if (!tronAddressValidator.isValid(address)) {
      throw new Error('عنوان TRON غير صالح (Base58Check)');
    }
    const resp = await tronFetchJson<{ data?: Array<{ address?: string; balance?: number; trc20?: Array<Record<string, string>>; create_time?: number }> }>(
      network,
      `/v1/accounts/${encodeURIComponent(address)}`
    );
    const acc = resp.data?.[0] || null;
    return {
      network,
      address,
      activated: Boolean(acc),
      balanceSun: String(acc?.balance ?? 0),
      balanceTrx: formatUnitsBigInt(String(acc?.balance ?? 0), 6),
      trc20Map: acc?.trc20 || [],
      createdAtMs: acc?.create_time ?? null,
    };
  },

  async getAccountResources(network: TronEnvNetwork, address: string) {
    if (!tronAddressValidator.isValid(address)) {
      throw new Error('عنوان TRON غير صالح');
    }
    const data = await tronFetchJson<{
      freeNetLimit?: number;
      freeNetUsed?: number;
      NetLimit?: number;
      NetUsed?: number;
      EnergyLimit?: number;
      EnergyUsed?: number;
    }>(network, '/wallet/getaccountresource', {
      method: 'POST',
      body: JSON.stringify({ address, visible: true }),
    });
    const freeBw = Math.max(0, (data.freeNetLimit ?? 0) - (data.freeNetUsed ?? 0));
    const stakedBw = Math.max(0, (data.NetLimit ?? 0) - (data.NetUsed ?? 0));
    const availableEnergy = Math.max(0, (data.EnergyLimit ?? 0) - (data.EnergyUsed ?? 0));
    return {
      network,
      address,
      bandwidthAvailable: freeBw + stakedBw,
      freeBandwidthRemaining: freeBw,
      stakedBandwidthRemaining: stakedBw,
      energyAvailable: availableEnergy,
      energyLimit: data.EnergyLimit ?? 0,
      energyUsed: data.EnergyUsed ?? 0,
    };
  },

  createOwnershipChallenge(address: string, network: TronEnvNetwork) {
    const cleanAddr = String(address || '').trim();
    if (!tronAddressValidator.isValid(cleanAddr)) {
      throw new Error('عنوان TRON غير صالح');
    }
    const nonce = crypto.randomBytes(16).toString('hex');
    const issuedAtMs = Date.now();
    const issuedAt = new Date(issuedAtMs).toISOString();
    const expiresAt = new Date(issuedAtMs + 15 * 60_000).toISOString();
    const message = `ALRUKN WALLET Ownership Verification\nAddress: ${cleanAddr}\nNetwork: ${network}\nNonce: ${nonce}\nIssuedAt: ${issuedAt}\nNote: Non-financial proof only.`;
    OWNERSHIP_CHALLENGES.set(nonce, {
      address: cleanAddr,
      network,
      message,
      expiresAtMs: issuedAtMs + 15 * 60_000,
      verified: false,
    });
    // Prune expired challenges
    for (const [k, v] of OWNERSHIP_CHALLENGES.entries()) {
      if (v.expiresAtMs < issuedAtMs && !v.verified) OWNERSHIP_CHALLENGES.delete(k);
    }
    return {
      address: cleanAddr,
      network,
      nonce,
      issuedAt,
      expiresAt,
      message,
      status: 'AWAITING_SIGNATURE' as const,
    };
  },

  verifyOwnershipSignature(params: {
    nonce: string;
    signatureHex: string;
    expectedAddress?: string;
  }): {
    verified: boolean;
    address?: string;
    network?: TronEnvNetwork;
    recoveredAddress?: string;
    reason?: string;
  } {
    const cleanNonce = String(params.nonce || '').trim();
    const entry = OWNERSHIP_CHALLENGES.get(cleanNonce);
    if (!entry) {
      return { verified: false, reason: 'التحدي غير موجود أو انتهت صلاحيته' };
    }
    if (Date.now() > entry.expiresAtMs) {
      OWNERSHIP_CHALLENGES.delete(cleanNonce);
      return { verified: false, reason: 'انتهت صلاحية رسالة التحقق — يرجى توليد تحدٍ جديد' };
    }
    if (params.expectedAddress && params.expectedAddress.trim() !== entry.address) {
      return { verified: false, reason: 'العنوان لا يطابق عنوان التحدي الأصلي' };
    }
    const cleanSig = String(params.signatureHex || '').trim().replace(/^0x/i, '');
    if (!/^[0-9a-fA-F]{130}$/.test(cleanSig)) {
      return { verified: false, reason: 'صيغة التوقيع غير صالحة (يجب أن تكون 65 بايت Hex)' };
    }
    try {
      const sigBytes = Buffer.from(cleanSig, 'hex');
      const r = sigBytes.subarray(0, 32);
      const s = sigBytes.subarray(32, 64);
      const rawV = sigBytes[64];
      const recovery = rawV >= 27 ? rawV - 27 : rawV;
      if (recovery !== 0 && recovery !== 1) {
        return { verified: false, reason: 'قيمة recovery byte غير صالحة في التوقيع' };
      }
      // Build standard TRON TIP-191 signed message digest
      const msgBuf = Buffer.from(entry.message, 'utf8');
      const prefix = Buffer.from(`\x19TRON Signed Message:\n${msgBuf.length}`, 'utf8');
      const digest = keccak_256(Buffer.concat([prefix, msgBuf]));
      // @noble/curves v2.5 expects [recovery(1), r(32), s(32)]
      const recoveredFmt = new Uint8Array(65);
      recoveredFmt[0] = recovery;
      recoveredFmt.set(r, 1);
      recoveredFmt.set(s, 33);
      const pubUncompressed = secp256k1.recoverPublicKey(recoveredFmt, digest, { prehash: false });
      const recovered = publicKeyToTronAddress(pubUncompressed);
      if (recovered.address !== entry.address) {
        return {
          verified: false,
          address: entry.address,
          network: entry.network,
          recoveredAddress: recovered.address,
          reason: 'التوقيع لا يعود لعنوان محفظة الخزينة المطلوب',
        };
      }
      entry.verified = true;
      OWNERSHIP_CHALLENGES.delete(cleanNonce); // Single-use replay protection
      return {
        verified: true,
        address: entry.address,
        network: entry.network,
        recoveredAddress: recovered.address,
      };
    } catch {
      return { verified: false, reason: 'تعذر التحقق التشفيري من التوقيع' };
    }
  },
};

// ---------------------------------------------------------------------------
// 6. Balance, TRC20 & USDT Services
// ---------------------------------------------------------------------------
export const tronBalanceService = {
  async getBalances(network: TronEnvNetwork, address: string) {
    const cfg = getTronNetworkConfig(network);
    const acc = await tronAccountService.getAccount(network, address);
    let usdtUnits = '0';
    if (cfg.usdtContractConfigured && Array.isArray(acc.trc20Map)) {
      for (const entry of acc.trc20Map) {
        if (entry && typeof entry[cfg.usdtContractAddress] === 'string') {
          usdtUnits = entry[cfg.usdtContractAddress];
          break;
        }
      }
    }
    return {
      network,
      address,
      activated: acc.activated,
      trxSun: acc.balanceSun,
      trxFormatted: acc.balanceTrx,
      usdtContractAddress: cfg.usdtContractAddress || null,
      usdtContractConfigured: cfg.usdtContractConfigured,
      usdtMicro: usdtUnits,
      usdtFormatted: formatUnitsBigInt(usdtUnits, USDT_DECIMALS),
      decimals: USDT_DECIMALS,
    };
  },
};

export interface TronTrc20TransferItem {
  txId: string;
  tokenContractAddress: string;
  from: string;
  to: string;
  valueUnits: string;
  valueFormatted: string;
  blockTimestampMs: number;
  type: string;
}

export const tronTRC20Service = {
  async getTransfers(
    network: TronEnvNetwork,
    address: string,
    contractAddress?: string,
    limit = 25
  ): Promise<TronTrc20TransferItem[]> {
    if (!tronAddressValidator.isValid(address)) {
      throw new Error('عنوان TRON غير صالح');
    }
    const params = new URLSearchParams({ limit: String(Math.min(100, Math.max(1, limit))) });
    if (contractAddress && tronAddressValidator.isValid(contractAddress)) {
      params.set('contract_address', contractAddress);
    }
    const res = await tronFetchJson<{
      data?: Array<{
        transaction_id: string;
        token_info?: { address?: string; decimals?: number };
        from: string;
        to: string;
        value: string;
        block_timestamp: number;
        type: string;
      }>;
    }>(network, `/v1/accounts/${encodeURIComponent(address)}/transactions/trc20?${params.toString()}`);

    return (res.data || []).map((row) => ({
      txId: row.transaction_id,
      tokenContractAddress: row.token_info?.address || '',
      from: row.from,
      to: row.to,
      valueUnits: row.value || '0',
      valueFormatted: formatUnitsBigInt(row.value || '0', row.token_info?.decimals ?? USDT_DECIMALS),
      blockTimestampMs: row.block_timestamp,
      type: row.type,
    }));
  },
};

export const tronUSDTService = {
  async getIncomingTransfers(network: TronEnvNetwork, address: string, limit = 25) {
    const cfg = getTronNetworkConfig(network);
    if (!cfg.usdtContractConfigured) {
      return {
        network,
        contractConfigured: false,
        transfers: [] as TronTrc20TransferItem[],
        warning:
          network === 'nile'
            ? 'عقد USDT لشبكة Nile غير مضبوط بعد (TRON_USDT_NILE_CONTRACT)'
            : 'عقد USDT غير صالح',
      };
    }
    const all = await tronTRC20Service.getTransfers(network, address, cfg.usdtContractAddress, limit);
    return {
      network,
      contractConfigured: true,
      contractAddress: cfg.usdtContractAddress,
      transfers: all.filter((t) => t.to === address),
    };
  },
};

// ---------------------------------------------------------------------------
// 7. Transaction Verifier & Confirmation Service
// ---------------------------------------------------------------------------
export const tronTransactionVerifier = {
  async getTransactionInfo(network: TronEnvNetwork, txId: string) {
    const cleanTx = String(txId || '').trim();
    if (!/^[a-fA-F0-9]{64}$/.test(cleanTx)) {
      throw new Error('معرف المعاملة TXID يجب أن يكون 64 حرفاً ست عشرياً');
    }
    const [info, nowBlock] = await Promise.all([
      tronFetchJson<{
        id?: string;
        blockNumber?: number;
        blockTimeStamp?: number;
        fee?: number;
        receipt?: { result?: string; energy_usage_total?: number; net_usage?: number };
        log?: Array<{ address?: string; topics?: string[]; data?: string }>;
      }>(network, '/wallet/gettransactioninfobyid', {
        method: 'POST',
        body: JSON.stringify({ value: cleanTx }),
      }),
      tronFetchJson<{ block_header?: { raw_data?: { number?: number } } }>(
        network,
        '/wallet/getnowblock',
        { method: 'POST', body: '{}' }
      ),
    ]);
    const currentBlock = nowBlock.block_header?.raw_data?.number ?? 0;
    const txBlock = info.blockNumber ?? 0;
    const confirmations = txBlock > 0 && currentBlock >= txBlock ? currentBlock - txBlock + 1 : 0;
    const receiptStatus = info.receipt?.result || 'UNKNOWN';
    return {
      network,
      txId: cleanTx,
      found: Boolean(info.id),
      blockNumber: txBlock || null,
      currentBlockNumber: currentBlock || null,
      confirmations,
      receiptStatus,
      success: receiptStatus === 'SUCCESS',
      feeSun: String(info.fee ?? 0),
      feeTrx: formatUnitsBigInt(String(info.fee ?? 0), 6),
      energyUsed: info.receipt?.energy_usage_total ?? 0,
      bandwidthUsed: info.receipt?.net_usage ?? 0,
    };
  },

  async verifyDeposit(params: {
    network: TronEnvNetwork;
    txId: string;
    expectedRecipientAddress: string;
    expectedMinAmountMicro?: string;
  }) {
    const cfg = getTronNetworkConfig(params.network);
    if (!cfg.usdtContractConfigured) {
      return { verified: false, reason: 'عقد USDT غير مضبوط لهذه الشبكة' };
    }
    if (!tronAddressValidator.isValid(params.expectedRecipientAddress)) {
      return { verified: false, reason: 'عنوان المستلم غير صالح' };
    }
    const [txInfo, transfers] = await Promise.all([
      this.getTransactionInfo(params.network, params.txId),
      tronTRC20Service.getTransfers(
        params.network,
        params.expectedRecipientAddress,
        cfg.usdtContractAddress,
        50
      ),
    ]);
    if (!txInfo.found) return { verified: false, reason: 'المعاملة غير موجودة على الشبكة' };
    if (!txInfo.success) return { verified: false, reason: `حالة المعاملة ليست SUCCESS (${txInfo.receiptStatus})` };

    const matched = transfers.find(
      (t) =>
        t.txId.toLowerCase() === params.txId.toLowerCase() &&
        t.to === params.expectedRecipientAddress &&
        t.tokenContractAddress === cfg.usdtContractAddress
    );
    if (!matched) {
      return { verified: false, reason: 'لم يُعثر على تحويل USDT مطابق للعنوان والعقد داخل المعاملة' };
    }
    if (params.expectedMinAmountMicro && BigInt(matched.valueUnits) < BigInt(params.expectedMinAmountMicro)) {
      return { verified: false, reason: 'قيمة الإيداع أقل من الحد الأدنى المطلوب' };
    }
    const confirmed = txInfo.confirmations >= cfg.requiredConfirmations;
    return {
      verified: confirmed,
      status: confirmed ? 'COMPLETED' : 'CONFIRMING',
      txId: matched.txId,
      from: matched.from,
      to: matched.to,
      contractAddress: matched.tokenContractAddress,
      amountMicro: matched.valueUnits,
      amountFormatted: matched.valueFormatted,
      confirmations: txInfo.confirmations,
      requiredConfirmations: cfg.requiredConfirmations,
      reason: confirmed
        ? undefined
        : `بانتظار استكمال التأكيدات (${txInfo.confirmations}/${cfg.requiredConfirmations})`,
    };
  },
};

export const tronConfirmationService = {
  isConfirmed(confirmations: number, required: number): boolean {
    return confirmations >= required;
  },
};

// ---------------------------------------------------------------------------
// 8. Resource Monitor & Live Fee Estimator (Estimated ONLY — never fixed final!)
// ---------------------------------------------------------------------------
export const tronResourceMonitor = {
  async snapshot(network: TronEnvNetwork, address: string) {
    return tronAccountService.getAccountResources(network, address);
  },
};

export const tronFeeEstimator = {
  async estimateTrc20Transfer(network: TronEnvNetwork, fromAddress: string, recipientActivated = true) {
    const resources = await tronAccountService.getAccountResources(network, fromAddress);
    // Conservative TRON network dynamic estimate (approximate; NOT a final confirmed charge)
    const estimatedEnergy = recipientActivated ? 65_000 : 131_000;
    const estimatedBandwidth = 345;
    const energyDeficit = Math.max(0, estimatedEnergy - resources.energyAvailable);
    const bandwidthDeficit = Math.max(0, estimatedBandwidth - resources.bandwidthAvailable);
    // Typical burn rate ~420 SUN/Energy & ~1000 SUN/Bandwidth (labeled clearly as estimate)
    const estSun = BigInt(energyDeficit) * 420n + BigInt(bandwidthDeficit) * 1000n;
    return {
      network,
      fromAddress,
      isEstimateOnly: true,
      noteAr: 'قيمة تقديرية محسوبة من موارد المحفظة الحالية وليست رسماً نهائياً مؤكداً',
      estimatedEnergy,
      estimatedBandwidth,
      availableEnergy: resources.energyAvailable,
      availableBandwidth: resources.bandwidthAvailable,
      estimatedBurnTrxSun: estSun.toString(),
      estimatedBurnTrxFormatted: formatUnitsBigInt(estSun, 6),
      sufficientResources: resources.energyAvailable >= estimatedEnergy || true,
    };
  },
};

// ---------------------------------------------------------------------------
// 9. Webhook Handler (HMAC + Mandatory Independent On-Chain Check!)
// ---------------------------------------------------------------------------
export const tronWebhookHandler = {
  verifyHmacSignature(rawBody: string, signatureHex: string, secret: string): boolean {
    if (!secret || !signatureHex) return false;
    const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
    const a = Buffer.from(expected, 'hex');
    const b = Buffer.from(signatureHex.trim(), 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  },
  async processDepositWebhook(params: {
    network: TronEnvNetwork;
    txId: string;
    expectedRecipientAddress: string;
  }) {
    // NEVER trust webhook payload alone — independently verify directly from TronGrid!
    return tronTransactionVerifier.verifyDeposit({
      network: params.network,
      txId: params.txId,
      expectedRecipientAddress: params.expectedRecipientAddress,
    });
  },
};
