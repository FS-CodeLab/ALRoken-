import {
  OFFICIAL_MAINNET_USDT_CONTRACT,
  USDT_DECIMALS,
  getTronNetworkConfig,
  type TronEnvNetwork,
} from './tronNetworkConfig.ts';
import {
  tronAddressValidator,
  tronClient,
  tronErrorHandler,
  tronFetchJson,
} from './tronCore.ts';

export interface NileConnectivityResult {
  status: 'CONNECTED' | 'DISCONNECTED';
  network: 'nile';
  rpcUrl: string;
  explorerUrl: string;
  latestBlockNumber: number | null;
  blockTimestampIso: string | null;
  latencyMs: number;
  apiKeyConfigured: boolean;
  checkedAtIso: string;
  error?: string;
}

export type UsdtContractVerificationStatus =
  | 'VERIFIED_ON_CHAIN'
  | 'PARTIAL_OR_MISMATCH'
  | 'CONTRACT_NOT_CONFIGURED'
  | 'INVALID_ADDRESS'
  | 'MAINNET_CONTRACT_ON_NILE_FORBIDDEN'
  | 'CONTRACT_NOT_FOUND'
  | 'RATE_LIMITED'
  | 'RPC_ERROR';

export type ContractGateStatus =
  | 'CONTRACT_NOT_CONFIGURED'
  | 'CONTRACT_INVALID'
  | 'CONTRACT_VERIFIED';

export interface UsdtContractVerificationResult {
  network: TronEnvNetwork;
  status: UsdtContractVerificationStatus;
  contractGateStatus: ContractGateStatus;
  contractAddress: string;
  isOfficialMainnetAddress: boolean;
  hasTrc20TransferMethod: boolean | null;
  hasTrc20BalanceOfMethod: boolean | null;
  onChainName: string | null;
  onChainSymbol: string | null;
  onChainDecimals: number | null;
  expectedDecimals: number;
  isSymbolUsdt: boolean;
  decimalsVerifiedSix: boolean;
  isTrc20Verified: boolean;
  explorerUrl: string | null;
  checkedAtIso: string;
  noteAr: string;
  error?: string;
}

export interface FullTronNileVerificationReport {
  checkedAtIso: string;
  nileConnectivity: NileConnectivityResult;
  nileUsdtContract: UsdtContractVerificationResult;
  officialMainnetUsdtContract: UsdtContractVerificationResult;
  nileTreasuryBalance?: {
    address: string;
    activated: boolean;
    trxFormatted: string;
    usdtMicro: string;
    usdtFormatted: string;
    energyAvailable: number;
    bandwidthAvailable: number;
    error?: string;
  };
}

interface TronGetContractResponse {
  contract_address?: string;
  name?: string;
  origin_address?: string;
  abi?: {
    entrys?: Array<{ name?: string; type?: string }>;
  };
}

interface TronTriggerConstantResponse {
  result?: { result?: boolean };
  constant_result?: string[];
}

function decodeAbiString(hexRaw?: string): string | null {
  if (!hexRaw || hexRaw.length < 128) return null;
  try {
    const clean = hexRaw.replace(/^0x/i, '');
    const lenHex = clean.slice(64, 128);
    const len = Number.parseInt(lenHex, 16);
    if (!Number.isFinite(len) || len <= 0 || len > 128) return null;
    const strHex = clean.slice(128, 128 + len * 2);
    return Buffer.from(strHex, 'hex').toString('utf8').replace(/\0/g, '').trim() || null;
  } catch {
    return null;
  }
}

function decodeAbiUint(hexRaw?: string): number | null {
  if (!hexRaw || hexRaw.length < 64) return null;
  try {
    const val = BigInt(`0x${hexRaw.replace(/^0x/i, '').slice(0, 64)}`);
    if (val < 0n || val > 255n) return null;
    return Number(val);
  } catch {
    return null;
  }
}

function formatMicro(microStr: string, decimals: number): string {
  const raw = BigInt(String(microStr || '0'));
  const scale = 10n ** BigInt(decimals);
  const whole = raw / scale;
  const frac = (raw % scale).toString().padStart(decimals, '0');
  return `${whole}.${frac}`;
}

async function readTrc20Constant(
  network: TronEnvNetwork,
  contractAddress: string,
  functionSelector: 'symbol()' | 'decimals()' | 'name()',
  parameter?: string
): Promise<string | null> {
  try {
    const resp = await tronFetchJson<TronTriggerConstantResponse>(
      network,
      '/wallet/triggerconstantcontract',
      {
        method: 'POST',
        body: JSON.stringify({
          owner_address: contractAddress,
          contract_address: contractAddress,
          function_selector: functionSelector,
          ...(parameter ? { parameter } : {}),
          visible: true,
        }),
        timeoutMs: 8000,
      }
    );
    return resp.constant_result?.[0] || null;
  } catch {
    return null;
  }
}

export const tronNileVerificationService = {
  /**
   * Live read-only connectivity check against TRON Nile Testnet.
   */
  async verifyNileConnectivity(): Promise<NileConnectivityResult> {
    const checkedAtIso = new Date().toISOString();
    const health = await tronClient.health('nile');
    let blockTimestampIso: string | null = null;

    if (health.ok) {
      try {
        const block = await tronFetchJson<{ block_header?: { raw_data?: { timestamp?: number } } }>(
          'nile',
          '/wallet/getnowblock',
          { method: 'POST', body: JSON.stringify({}), timeoutMs: 8000 }
        );
        const ts = block.block_header?.raw_data?.timestamp;
        if (typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
          blockTimestampIso = new Date(ts).toISOString();
        }
      } catch {
        // Keep timestamp null if secondary read fails
      }
    }

    return {
      status: health.status,
      network: 'nile',
      rpcUrl: health.rpcUrl,
      explorerUrl: health.explorerUrl,
      latestBlockNumber: health.latestBlockNumber,
      blockTimestampIso,
      latencyMs: health.latencyMs,
      apiKeyConfigured: health.apiKeyConfigured,
      checkedAtIso,
      error: health.error,
    };
  },

  /**
   * Verify a TRON USDT TRC20 contract on-chain (supports Nile Testnet and Mainnet).
   * Strictly rejects configuring Mainnet USDT contract on Nile Testnet.
   * NEVER assumes decimals === 6 unless proven by the live contract response.
   */
  async verifyOfficialUsdtContract(options?: {
    network?: TronEnvNetwork;
    contractAddress?: string;
  }): Promise<UsdtContractVerificationResult> {
    const network: TronEnvNetwork = options?.network === 'nile' ? 'nile' : 'mainnet';
    const cfg = getTronNetworkConfig(network);
    const checkedAtIso = new Date().toISOString();

    const candidate = String(
      options?.contractAddress ??
        (network === 'mainnet' ? OFFICIAL_MAINNET_USDT_CONTRACT : cfg.usdtContractAddress)
    ).trim();

    if (!candidate) {
      return {
        network,
        status: 'CONTRACT_NOT_CONFIGURED',
        contractGateStatus: 'CONTRACT_NOT_CONFIGURED',
        contractAddress: '',
        isOfficialMainnetAddress: false,
        hasTrc20TransferMethod: null,
        hasTrc20BalanceOfMethod: null,
        onChainName: null,
        onChainSymbol: null,
        onChainDecimals: null,
        expectedDecimals: USDT_DECIMALS,
        isSymbolUsdt: false,
        decimalsVerifiedSix: false,
        isTrc20Verified: false,
        explorerUrl: null,
        checkedAtIso,
        noteAr:
          network === 'nile'
            ? 'عقد USDT لشبكة Nile غير مضبوط بعد (أضف TRON_USDT_NILE_CONTRACT في المتغيرات البيئية).'
            : 'عنوان عقد USDT غير مضبوط.',
      };
    }

    if (!tronAddressValidator.isValid(candidate)) {
      return {
        network,
        status: 'INVALID_ADDRESS',
        contractGateStatus: 'CONTRACT_INVALID',
        contractAddress: candidate,
        isOfficialMainnetAddress: false,
        hasTrc20TransferMethod: null,
        hasTrc20BalanceOfMethod: null,
        onChainName: null,
        onChainSymbol: null,
        onChainDecimals: null,
        expectedDecimals: USDT_DECIMALS,
        isSymbolUsdt: false,
        decimalsVerifiedSix: false,
        isTrc20Verified: false,
        explorerUrl: null,
        checkedAtIso,
        noteAr: 'عنوان العقد لا يطابق صيغة TRON Base58Check الصحيحة.',
      };
    }

    if (network === 'nile' && candidate === OFFICIAL_MAINNET_USDT_CONTRACT) {
      return {
        network: 'nile',
        status: 'MAINNET_CONTRACT_ON_NILE_FORBIDDEN',
        contractGateStatus: 'CONTRACT_INVALID',
        contractAddress: candidate,
        isOfficialMainnetAddress: true,
        hasTrc20TransferMethod: null,
        hasTrc20BalanceOfMethod: null,
        onChainName: null,
        onChainSymbol: null,
        onChainDecimals: null,
        expectedDecimals: USDT_DECIMALS,
        isSymbolUsdt: false,
        decimalsVerifiedSix: false,
        isTrc20Verified: false,
        explorerUrl: `${cfg.explorerUrl}/#/contract/${candidate}`,
        checkedAtIso,
        noteAr: 'ممنوع استخدام عقد USDT الرسمي للشبكة الرئيسية (Mainnet) على شبكة الاختبار Nile.',
      };
    }

    try {
      const info = await tronFetchJson<TronGetContractResponse>(network, '/wallet/getcontract', {
        method: 'POST',
        body: JSON.stringify({ value: candidate, visible: true }),
        timeoutMs: 9000,
      });

      const entries = info?.abi?.entrys || [];
      if (!info?.contract_address && entries.length === 0) {
        return {
          network,
          status: 'CONTRACT_NOT_FOUND',
          contractGateStatus: 'CONTRACT_INVALID',
          contractAddress: candidate,
          isOfficialMainnetAddress: candidate === OFFICIAL_MAINNET_USDT_CONTRACT,
          hasTrc20TransferMethod: false,
          hasTrc20BalanceOfMethod: false,
          onChainName: null,
          onChainSymbol: null,
          onChainDecimals: null,
          expectedDecimals: USDT_DECIMALS,
          isSymbolUsdt: false,
          decimalsVerifiedSix: false,
          isTrc20Verified: false,
          explorerUrl: `${cfg.explorerUrl}/#/contract/${candidate}`,
          checkedAtIso,
          noteAr: 'لم يتم العثور على عقد ذكي بهذا العنوان على الشبكة المحددة.',
        };
      }

      const fnNames = new Set(entries.map((e) => String(e.name || '').toLowerCase()));
      const hasTransfer = fnNames.has('transfer');
      const hasBalanceOf = fnNames.has('balanceof');

      const [symbolHex, decimalsHex, nameHex] = await Promise.all([
        readTrc20Constant(network, candidate, 'symbol()'),
        readTrc20Constant(network, candidate, 'decimals()'),
        readTrc20Constant(network, candidate, 'name()'),
      ]);

      const onChainSymbol = decodeAbiString(symbolHex ?? undefined);
      const onChainDecimals = decodeAbiUint(decimalsHex ?? undefined);
      const onChainName = decodeAbiString(nameHex ?? undefined) || info.name || null;
      const isSymbolUsdt = String(onChainSymbol || '').toUpperCase() === 'USDT';
      const decimalsVerifiedSix = onChainDecimals === USDT_DECIMALS;
      const isTrc20Verified = hasTransfer && hasBalanceOf && isSymbolUsdt && decimalsVerifiedSix;

      let noteAr = '';
      if (isTrc20Verified) {
        noteAr = `تم التحقق الكامل من العقد على الشبكة: الرمز ${onChainSymbol}، الخانات العشرية ${onChainDecimals}، وواجهات TRC20 مكتملة.`;
      } else if (!hasTransfer || !hasBalanceOf) {
        noteAr = 'تم العثور على العقد لكن واجهة TRC20 (transfer/balanceOf) غير مكتملة.';
      } else if (!isSymbolUsdt) {
        noteAr = `تحذير: رمز العقد المقروء هو (${onChainSymbol ?? 'غير معروف'}) وليس USDT.`;
      } else if (!decimalsVerifiedSix) {
        noteAr =
          onChainDecimals === null
            ? 'لم يتم تأكيد decimals() حالياً بسبب حدود طلبات TronGrid (أضف API Key) — لم يتم اعتماد 6 خانات عشرية تلقائياً.'
            : `تحذير: عدد المنازل العشرية للعقد هو (${onChainDecimals}) وليس 6.`;
      }

      return {
        network,
        status: isTrc20Verified ? 'VERIFIED_ON_CHAIN' : 'PARTIAL_OR_MISMATCH',
        contractGateStatus: isTrc20Verified ? 'CONTRACT_VERIFIED' : 'CONTRACT_INVALID',
        contractAddress: candidate,
        isOfficialMainnetAddress: candidate === OFFICIAL_MAINNET_USDT_CONTRACT,
        hasTrc20TransferMethod: hasTransfer,
        hasTrc20BalanceOfMethod: hasBalanceOf,
        onChainName,
        onChainSymbol,
        onChainDecimals,
        expectedDecimals: USDT_DECIMALS,
        isSymbolUsdt,
        decimalsVerifiedSix,
        isTrc20Verified,
        explorerUrl: `${cfg.explorerUrl}/#/contract/${candidate}`,
        checkedAtIso,
        noteAr,
      };
    } catch (err) {
      const parsed = tronErrorHandler(err);
      const isRateLimited = /429|rate/i.test(parsed.message);
      return {
        network,
        status: isRateLimited ? 'RATE_LIMITED' : 'RPC_ERROR',
        contractGateStatus: 'CONTRACT_INVALID',
        contractAddress: candidate,
        isOfficialMainnetAddress: candidate === OFFICIAL_MAINNET_USDT_CONTRACT,
        hasTrc20TransferMethod: null,
        hasTrc20BalanceOfMethod: null,
        onChainName: null,
        onChainSymbol: null,
        onChainDecimals: null,
        expectedDecimals: USDT_DECIMALS,
        isSymbolUsdt: false,
        decimalsVerifiedSix: false,
        isTrc20Verified: false,
        explorerUrl: `${cfg.explorerUrl}/#/contract/${candidate}`,
        checkedAtIso,
        noteAr: isRateLimited
          ? 'تم الوصول لحد الطلبات العام على TronGrid (HTTP 429) — أضف TRON_NILE_API_KEY / TRON_PRO_API_KEY لإكمال القراءة.'
          : 'تعذر التحقق من العقد عبر RPC حالياً.',
        error: parsed.message,
      };
    }
  },

  /**
   * Read-only check of RUKN Treasury TRX, resources, and TRC20 USDT balance on Nile Testnet.
   */
  async readTreasurySnapshotOnNile(treasuryAddress: string, nileContractAddress?: string) {
    try {
      const acc = await tronFetchJson<{
        data?: Array<{ balance?: number; trc20?: Array<Record<string, string>> }>;
      }>('nile', `/v1/accounts/${encodeURIComponent(treasuryAddress)}`);
      const row = acc.data?.[0];
      let usdtMicro = '0';
      if (nileContractAddress && row?.trc20) {
        for (const entry of row.trc20) {
          if (entry && typeof entry[nileContractAddress] === 'string') {
            usdtMicro = entry[nileContractAddress];
            break;
          }
        }
      }
      const resData = await tronFetchJson<{
        freeNetLimit?: number;
        freeNetUsed?: number;
        NetLimit?: number;
        NetUsed?: number;
        EnergyLimit?: number;
        EnergyUsed?: number;
      }>('nile', '/wallet/getaccountresource', {
        method: 'POST',
        body: JSON.stringify({ address: treasuryAddress, visible: true }),
      });
      const bw =
        Math.max(0, (resData.freeNetLimit ?? 0) - (resData.freeNetUsed ?? 0)) +
        Math.max(0, (resData.NetLimit ?? 0) - (resData.NetUsed ?? 0));
      const energy = Math.max(0, (resData.EnergyLimit ?? 0) - (resData.EnergyUsed ?? 0));
      return {
        address: treasuryAddress,
        activated: Boolean(row),
        trxFormatted: formatMicro(String(row?.balance ?? 0), 6),
        usdtMicro,
        usdtFormatted: formatMicro(usdtMicro, 6),
        energyAvailable: energy,
        bandwidthAvailable: bw,
      };
    } catch (err) {
      return {
        address: treasuryAddress,
        activated: false,
        trxFormatted: '0.000000',
        usdtMicro: '0',
        usdtFormatted: '0.000000',
        energyAvailable: 0,
        bandwidthAvailable: 0,
        error: tronErrorHandler(err).message,
      };
    }
  },

  /**
   * Combined verification report: Nile Testnet connectivity + Nile USDT contract + Official Mainnet USDT contract.
   */
  async runFullVerificationReport(options?: {
    nileContractAddress?: string;
    treasuryAddress?: string;
  }): Promise<FullTronNileVerificationReport> {
    const nileContract =
      options?.nileContractAddress ?? getTronNetworkConfig('nile').usdtContractAddress;
    const [nileConnectivity, nileUsdtContract, officialMainnetUsdtContract, nileTreasuryBalance] =
      await Promise.all([
        this.verifyNileConnectivity(),
        this.verifyOfficialUsdtContract({
          network: 'nile',
          contractAddress: nileContract,
        }),
        this.verifyOfficialUsdtContract({
          network: 'mainnet',
          contractAddress: OFFICIAL_MAINNET_USDT_CONTRACT,
        }),
        options?.treasuryAddress
          ? this.readTreasurySnapshotOnNile(options.treasuryAddress, nileContract)
          : Promise.resolve(undefined),
      ]);

    return {
      checkedAtIso: new Date().toISOString(),
      nileConnectivity,
      nileUsdtContract,
      officialMainnetUsdtContract,
      ...(nileTreasuryBalance ? { nileTreasuryBalance } : {}),
    };
  },
};
