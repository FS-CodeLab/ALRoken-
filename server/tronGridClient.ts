import { assertValidExternalHttpsUrl } from './urlSecurity.ts';
import {
  assertValidTronAddress,
  decodeAbiUint256,
  encodeAbiAddress,
  encodeTrc20TransferParameter,
  tronBase58ToHex,
  type TronUnsignedTransaction,
  type TronSignedTransaction,
} from './tronCrypto.ts';
import { TRON_NETWORK_META, type TronNetworkCode } from '../src/lib/usdtUtils.ts';

export interface TronGridConnectionConfig {
  networkCode: TronNetworkCode;
  baseUrl: string;
  apiKey?: string;
  timeoutMs?: number;
  maxRetries?: number;
}

export interface TronGridHealthResult {
  ok: boolean;
  networkCode: TronNetworkCode;
  baseUrl: string;
  httpStatus: number;
  latencyMs: number;
  latestBlockNumber: number | null;
  latestBlockTimestampMs: number | null;
  apiKeyConfigured: boolean;
  checkedAtIso: string;
  error?: string;
}

export interface TronGridTrc20Transfer {
  transaction_id: string;
  block_timestamp: number;
  from: string;
  to: string;
  value: string; // raw integer string in token smallest unit (micro-USDT)
  type: string;
  token_info?: {
    address?: string;
    symbol?: string;
    decimals?: number;
    name?: string;
  };
}

export interface TronGridTxInfo {
  id?: string;
  blockNumber?: number;
  blockTimeStamp?: number;
  fee?: number;
  receipt?: {
    result?: string; // 'SUCCESS', 'REVERT', 'OUT_OF_ENERGY', ...
    energy_usage_total?: number;
    net_usage?: number;
  };
}

export interface TronGridTxDetail {
  txID?: string;
  ret?: Array<{ contractRet?: string }>;
}

const ALLOWED_TRONGRID_HOSTS = new Set([
  'api.trongrid.io',
  'nile.trongrid.io',
  'api.shasta.trongrid.io',
]);

function normalizeTronGridBaseUrl(raw: string | undefined, networkCode: TronNetworkCode): string {
  const candidate = String(raw || '').trim() || TRON_NETWORK_META[networkCode].trongridBaseUrl;
  const parsed = assertValidExternalHttpsUrl(candidate);
  // Allow official TronGrid hosts or custom HTTPS node URL configured by admin (SSRF already blocked)
  return parsed.toString().replace(/\/+$/, '');
}

export function isOfficialTronGridHost(urlStr: string): boolean {
  try {
    return ALLOWED_TRONGRID_HOSTS.has(new URL(urlStr).hostname.toLowerCase());
  } catch {
    return false;
  }
}

export class TronGridClient {
  private readonly networkCode: TronNetworkCode;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly fetchImpl: typeof fetch;

  constructor(config: TronGridConnectionConfig, fetchImpl: typeof fetch = fetch) {
    this.networkCode = config.networkCode;
    this.baseUrl = normalizeTronGridBaseUrl(config.baseUrl, config.networkCode);
    this.apiKey = String(config.apiKey || '').trim();
    this.timeoutMs = config.timeoutMs ?? 12_000;
    this.maxRetries = Math.max(0, Math.min(4, config.maxRetries ?? 2));
    this.fetchImpl = fetchImpl;
  }

  getNetworkCode(): TronNetworkCode {
    return this.networkCode;
  }

  getBaseUrl(): string {
    return this.baseUrl;
  }

  hasApiKey(): boolean {
    return Boolean(this.apiKey);
  }

  private async requestJson<T>(
    path: string,
    options: { method?: 'GET' | 'POST'; body?: unknown } = {}
  ): Promise<{ status: number; data: T; latencyMs: number }> {
    const url = `${this.baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
    assertValidExternalHttpsUrl(url);

    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (this.apiKey) {
      headers['TRON-PRO-API-KEY'] = this.apiKey;
    }
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    let lastError: Error | null = null;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      const started = Date.now();
      try {
        const res = await this.fetchImpl(url, {
          method: options.method || 'GET',
          headers,
          body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
          signal: controller.signal,
        });
        const latencyMs = Date.now() - started;
        clearTimeout(timer);

        // Retry on 429 rate-limit or transient 5xx
        if ((res.status === 429 || res.status >= 500) && attempt < this.maxRetries) {
          const backoffMs = Math.min(4000, 350 * Math.pow(2, attempt));
          await new Promise((r) => setTimeout(r, backoffMs));
          continue;
        }

        const text = await res.text();
        let parsed: unknown = {};
        if (text) {
          try {
            parsed = JSON.parse(text);
          } catch {
            throw new Error(`استجابة غير صالحة من TronGrid (HTTP ${res.status})`);
          }
        }

        if (!res.ok) {
          const errObj = parsed as { Error?: string; error?: string; message?: string };
          const msg = errObj?.Error || errObj?.error || errObj?.message || `HTTP ${res.status}`;
          throw new Error(`خطأ من TronGrid: ${String(msg).slice(0, 180)}`);
        }

        return { status: res.status, data: parsed as T, latencyMs };
      } catch (err) {
        clearTimeout(timer);
        lastError = err instanceof Error ? err : new Error('فشل الاتصال بخادم TronGrid');
        if (attempt < this.maxRetries && !lastError.message.startsWith('خطأ من TronGrid:')) {
          const backoffMs = Math.min(4000, 350 * Math.pow(2, attempt));
          await new Promise((r) => setTimeout(r, backoffMs));
          continue;
        }
      }
    }
    throw lastError || new Error('تعذر الاتصال بخادم TronGrid');
  }

  /**
   * Real live connectivity check against /wallet/getnowblock.
   * Never reports success unless a real block header response was returned.
   */
  async testConnection(): Promise<TronGridHealthResult> {
    const checkedAtIso = new Date().toISOString();
    const started = Date.now();
    try {
      const { status, data, latencyMs } = await this.requestJson<{
        block_header?: { raw_data?: { number?: number; timestamp?: number } };
      }>('/wallet/getnowblock', { method: 'GET' });
      const blockNum = data?.block_header?.raw_data?.number;
      const blockTs = data?.block_header?.raw_data?.timestamp;
      if (typeof blockNum !== 'number') {
        return {
          ok: false,
          networkCode: this.networkCode,
          baseUrl: this.baseUrl,
          httpStatus: status,
          latencyMs,
          latestBlockNumber: null,
          latestBlockTimestampMs: null,
          apiKeyConfigured: Boolean(this.apiKey),
          checkedAtIso,
          error: 'الاستجابة لا تحتوي على رقم الكتلة الحالية من شبكة TRON',
        };
      }
      return {
        ok: true,
        networkCode: this.networkCode,
        baseUrl: this.baseUrl,
        httpStatus: status,
        latencyMs,
        latestBlockNumber: blockNum,
        latestBlockTimestampMs: typeof blockTs === 'number' ? blockTs : null,
        apiKeyConfigured: Boolean(this.apiKey),
        checkedAtIso,
      };
    } catch (err) {
      return {
        ok: false,
        networkCode: this.networkCode,
        baseUrl: this.baseUrl,
        httpStatus: 0,
        latencyMs: Date.now() - started,
        latestBlockNumber: null,
        latestBlockTimestampMs: null,
        apiKeyConfigured: Boolean(this.apiKey),
        checkedAtIso,
        error: err instanceof Error ? err.message : 'فشل اختبار اتصال TronGrid',
      };
    }
  }

  async getNowBlockNumber(): Promise<{ blockNumber: number; timestampMs: number }> {
    const { data } = await this.requestJson<{
      block_header?: { raw_data?: { number?: number; timestamp?: number } };
    }>('/wallet/getnowblock', { method: 'GET' });
    const num = data?.block_header?.raw_data?.number;
    const ts = data?.block_header?.raw_data?.timestamp;
    if (typeof num !== 'number') {
      throw new Error('تعذر جلب رقم أحدث كتلة من TRON');
    }
    return { blockNumber: num, timestampMs: typeof ts === 'number' ? ts : Date.now() };
  }

  async getSolidityBlockNumber(): Promise<number> {
    const { data } = await this.requestJson<{
      block_header?: { raw_data?: { number?: number } };
    }>('/walletsolidity/getnowblock', { method: 'GET' });
    const num = data?.block_header?.raw_data?.number;
    if (typeof num !== 'number') {
      throw new Error('تعذر جلب رقم الكتلة المؤكدة (Solidity Block)');
    }
    return num;
  }

  async getTrxBalanceSun(address: string): Promise<bigint> {
    const clean = assertValidTronAddress(address);
    const { data } = await this.requestJson<{ balance?: number }>('/wallet/getaccount', {
      method: 'POST',
      body: { address: clean, visible: true },
    });
    return BigInt(Math.max(0, Math.trunc(Number(data?.balance || 0))));
  }

  async getUsdtBalanceMicro(address: string, contractAddress: string): Promise<bigint> {
    const cleanOwner = assertValidTronAddress(address);
    const cleanContract = assertValidTronAddress(contractAddress);
    const { data } = await this.requestJson<{
      constant_result?: string[];
      result?: { result?: boolean; message?: string };
    }>('/wallet/triggerconstantcontract', {
      method: 'POST',
      body: {
        owner_address: cleanOwner,
        contract_address: cleanContract,
        function_selector: 'balanceOf(address)',
        parameter: encodeAbiAddress(cleanOwner),
        visible: true,
      },
    });
    const hexResult = data?.constant_result?.[0];
    if (!hexResult) {
      throw new Error('تعذر قراءة رصيد USDT من العقد الذكي على شبكة TRON');
    }
    return decodeAbiUint256(hexResult);
  }

  async getIncomingTrc20Transfers(params: {
    address: string;
    contractAddress: string;
    minTimestampMs?: number;
    limit?: number;
    fingerprint?: string;
  }): Promise<{ transfers: TronGridTrc20Transfer[]; fingerprint?: string }> {
    const cleanAddr = assertValidTronAddress(params.address);
    const cleanContract = assertValidTronAddress(params.contractAddress);
    const qs = new URLSearchParams({
      contract_address: cleanContract,
      only_to: 'true',
      only_confirmed: 'true',
      limit: String(Math.max(1, Math.min(200, params.limit ?? 50))),
      order_by: 'block_timestamp,asc',
    });
    if (params.minTimestampMs && params.minTimestampMs > 0) {
      qs.set('min_timestamp', String(Math.trunc(params.minTimestampMs)));
    }
    if (params.fingerprint) {
      qs.set('fingerprint', params.fingerprint);
    }

    const { data } = await this.requestJson<{
      data?: TronGridTrc20Transfer[];
      meta?: { fingerprint?: string };
    }>(`/v1/accounts/${encodeURIComponent(cleanAddr)}/transactions/trc20?${qs.toString()}`, {
      method: 'GET',
    });
    return {
      transfers: Array.isArray(data?.data) ? data.data : [],
      fingerprint: data?.meta?.fingerprint,
    };
  }

  async getTransactionInfoById(txHash: string): Promise<TronGridTxInfo | null> {
    const cleanHash = String(txHash || '').trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(cleanHash)) {
      throw new Error('معرّف المعاملة (tx_hash) غير صالح');
    }
    const { data } = await this.requestJson<TronGridTxInfo>('/wallet/gettransactioninfobyid', {
      method: 'POST',
      body: { value: cleanHash },
    });
    if (!data || Object.keys(data).length === 0) return null;
    return data;
  }

  async getTransactionById(txHash: string): Promise<TronGridTxDetail | null> {
    const cleanHash = String(txHash || '').trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(cleanHash)) {
      throw new Error('معرّف المعاملة (tx_hash) غير صالح');
    }
    const { data } = await this.requestJson<TronGridTxDetail>('/wallet/gettransactionbyid', {
      method: 'POST',
      body: { value: cleanHash },
    });
    if (!data || !data.txID) return null;
    return data;
  }

  async buildTrc20TransferTx(params: {
    ownerAddress: string;
    toAddress: string;
    amountMicro: bigint;
    contractAddress: string;
    feeLimitSun?: number;
  }): Promise<TronUnsignedTransaction> {
    const ownerHex = tronBase58ToHex(params.ownerAddress);
    const contractHex = tronBase58ToHex(params.contractAddress);
    const parameter = encodeTrc20TransferParameter(params.toAddress, params.amountMicro);
    const feeLimit = Math.max(10_000_000, Math.min(150_000_000, params.feeLimitSun ?? 60_000_000)); // default 60 TRX cap

    const { data } = await this.requestJson<{
      result?: { result?: boolean; code?: string; message?: string };
      transaction?: TronUnsignedTransaction;
    }>('/wallet/triggersmartcontract', {
      method: 'POST',
      body: {
        owner_address: ownerHex,
        contract_address: contractHex,
        function_selector: 'transfer(address,uint256)',
        parameter,
        fee_limit: feeLimit,
        call_value: 0,
        visible: false,
      },
    });

    if (!data?.result?.result || !data.transaction?.raw_data_hex || !data.transaction?.txID) {
      const reason = data?.result?.message
        ? Buffer.from(data.result.message, 'hex').toString('utf8') || data.result.message
        : data?.result?.code || 'تعذر إنشاء معاملة TRC20';
      throw new Error(`فشل بناء معاملة تحويل USDT: ${reason.slice(0, 180)}`);
    }

    return data.transaction;
  }

  async broadcastSignedTransaction(signedTx: TronSignedTransaction): Promise<{
    ok: boolean;
    txid: string;
    code?: string;
    message?: string;
  }> {
    const { data } = await this.requestJson<{
      result?: boolean;
      txid?: string;
      code?: string;
      message?: string;
    }>('/wallet/broadcasttransaction', {
      method: 'POST',
      body: signedTx,
    });
    const decodedMsg = data?.message
      ? (() => {
          try {
            return Buffer.from(data.message, 'hex').toString('utf8') || data.message;
          } catch {
            return data.message;
          }
        })()
      : undefined;
    return {
      ok: data?.result === true,
      txid: data?.txid || signedTx.txID,
      code: data?.code,
      message: decodedMsg,
    };
  }
}
