import crypto from 'node:crypto';
import type { TronSignedTransaction, TronUnsignedTransaction } from '../tronCrypto.ts';
import type { TronEnvNetwork } from './tronNetworkConfig.ts';

export type SignerHealthStatus = 'SIGNER_READY' | 'SIGNER_DISABLED';

export interface ExternalSignerConfigSnapshot {
  status: SignerHealthStatus;
  provider: string | null;
  endpointConfigured: boolean;
  secretConfigured: boolean;
  missingVars: string[];
  reasonAr: string | null;
}

export interface SignTransactionRequest {
  withdrawalId: string;
  idempotencyKey: string;
  network: TronEnvNetwork;
  fromAddress: string;
  toAddress: string;
  contractAddress: string;
  amountMicro: string;
  unsignedTx: TronUnsignedTransaction;
}

export interface SignTransactionResult {
  ok: true;
  signedTx: TronSignedTransaction;
  signerProvider: string;
  signedAtIso: string;
}

export interface SignTransactionFailure {
  ok: false;
  code: 'SIGNER_DISABLED' | 'SIGNER_INVALID_ENDPOINT' | 'SIGNER_HTTP_ERROR' | 'SIGNER_TIMEOUT' | 'SIGNER_INVALID_RESPONSE';
  messageAr: string;
}

export interface TronExternalSigner {
  getConfigStatus(): ExternalSignerConfigSnapshot;
  signTransaction(req: SignTransactionRequest): Promise<SignTransactionResult | SignTransactionFailure>;
}

/**
 * Validates that TRON_SIGNER_ENDPOINT is a safe HTTPS URL (blocks loopback, private, link-local, metadata IPs).
 */
export function assertSafeSignerEndpoint(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('عنوان خدمة التوقيع (TRON_SIGNER_ENDPOINT) غير صالح');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('يجب أن تستخدم خدمة التوقيع الآمنة بروتوكول HTTPS فقط');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host === '169.254.169.254' ||
    host.endsWith('.local') ||
    /^10\.\d+\.\d+\.\d+$/.test(host) ||
    /^192\.168\.\d+\.\d+$/.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(host) ||
    /^169\.254\.\d+\.\d+$/.test(host)
  ) {
    throw new Error('ممنوع استخدام عنوان داخلي أو محلي لخدمة التوقيع الآمنة');
  }
  return parsed;
}

/**
 * Production External Secure Signer Client (Fail-Closed).
 * - Reads TRON_SIGNER_PROVIDER, TRON_SIGNER_ENDPOINT, TRON_SIGNER_SECRET strictly from server env.
 * - ZERO private keys ever stored, cached, or logged here.
 * - ZERO mock signing, ZERO fake signatures, ZERO fake TXIDs.
 */
export function createEnvExternalSignerClient(fetchImpl: typeof fetch = fetch): TronExternalSigner {
  const readEnv = () => {
    const provider = String(process.env.TRON_SIGNER_PROVIDER || '').trim();
    const endpoint = String(process.env.TRON_SIGNER_ENDPOINT || '').trim();
    const secret = String(process.env.TRON_SIGNER_SECRET || '').trim();
    return { provider, endpoint, secret };
  };

  return {
    getConfigStatus(): ExternalSignerConfigSnapshot {
      const { provider, endpoint, secret } = readEnv();
      const missingVars: string[] = [];
      if (!provider) missingVars.push('TRON_SIGNER_PROVIDER');
      if (!endpoint) missingVars.push('TRON_SIGNER_ENDPOINT');
      if (!secret) missingVars.push('TRON_SIGNER_SECRET');

      if (missingVars.length > 0) {
        return {
          status: 'SIGNER_DISABLED',
          provider: provider || null,
          endpointConfigured: Boolean(endpoint),
          secretConfigured: Boolean(secret),
          missingVars,
          reasonAr: `خدمة التوقيع الخارجي معطلة (SIGNER_DISABLED): المتغيرات الناقصة (${missingVars.join('، ')}).`,
        };
      }

      try {
        assertSafeSignerEndpoint(endpoint);
      } catch (err) {
        return {
          status: 'SIGNER_DISABLED',
          provider,
          endpointConfigured: true,
          secretConfigured: true,
          missingVars: [],
          reasonAr: err instanceof Error ? err.message : 'عنوان خدمة التوقيع غير آمن',
        };
      }

      return {
        status: 'SIGNER_READY',
        provider,
        endpointConfigured: true,
        secretConfigured: true,
        missingVars: [],
        reasonAr: null,
      };
    },

    async signTransaction(req: SignTransactionRequest): Promise<SignTransactionResult | SignTransactionFailure> {
      const status = this.getConfigStatus();
      if (status.status !== 'SIGNER_READY') {
        return {
          ok: false,
          code: 'SIGNER_DISABLED',
          messageAr: status.reasonAr || 'خدمة التوقيع الخارجي معطلة (SIGNER_DISABLED)',
        };
      }

      const { provider, endpoint, secret } = readEnv();
      let safeUrl: URL;
      try {
        safeUrl = assertSafeSignerEndpoint(endpoint);
      } catch (err) {
        return {
          ok: false,
          code: 'SIGNER_INVALID_ENDPOINT',
          messageAr: err instanceof Error ? err.message : 'عنوان خدمة التوقيع غير صالح',
        };
      }

      const timestamp = String(Math.floor(Date.now() / 1000));
      const payload = JSON.stringify({
        withdrawalId: req.withdrawalId,
        idempotencyKey: req.idempotencyKey,
        network: req.network,
        fromAddress: req.fromAddress,
        toAddress: req.toAddress,
        contractAddress: req.contractAddress,
        amountMicro: req.amountMicro,
        unsignedTx: req.unsignedTx,
      });

      const hmacSig = crypto
        .createHmac('sha256', secret)
        .update(`${timestamp}.${payload}`)
        .digest('hex');

      const signUrl = `${safeUrl.toString().replace(/\/+$/, '')}/sign`;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12_000);

      try {
        const res = await fetchImpl(signUrl, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'X-Signer-Provider': provider,
            'X-Signer-Timestamp': timestamp,
            'X-Signer-Signature': hmacSig,
            'Idempotency-Key': req.idempotencyKey,
          },
          body: payload,
          signal: controller.signal,
        });

        if (!res.ok) {
          return {
            ok: false,
            code: 'SIGNER_HTTP_ERROR',
            messageAr: `فشلت خدمة التوقيع الخارجي (${provider}) برمز HTTP ${res.status}`,
          };
        }

        const data = (await res.json()) as {
          ok?: boolean;
          signedTx?: TronSignedTransaction;
          signed_tx?: TronSignedTransaction;
        };
        const signedTx = data.signedTx || data.signed_tx;
        if (
          !signedTx ||
          !signedTx.txID ||
          !Array.isArray(signedTx.signature) ||
          signedTx.signature.length === 0 ||
          !/^[0-9a-fA-F]{130}$/.test(String(signedTx.signature[0] || ''))
        ) {
          return {
            ok: false,
            code: 'SIGNER_INVALID_RESPONSE',
            messageAr: 'أرجعت خدمة التوقيع استجابة غير مكتملة أو توقيعاً غير صالح',
          };
        }

        return {
          ok: true,
          signedTx,
          signerProvider: provider,
          signedAtIso: new Date().toISOString(),
        };
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return {
            ok: false,
            code: 'SIGNER_TIMEOUT',
            messageAr: 'انتهت مهلة الاتصال بخدمة التوقيع الخارجي',
          };
        }
        return {
          ok: false,
          code: 'SIGNER_HTTP_ERROR',
          messageAr: 'تعذر الاتصال بخدمة التوقيع الخارجي حالياً',
        };
      } finally {
        clearTimeout(timeout);
      }
    },
  };
}
