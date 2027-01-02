import { isValidTronAddress } from '../tronCrypto.ts';

export type TronEnvNetwork = 'nile' | 'mainnet';

export interface TronNetworkConfiguration {
  network: TronEnvNetwork;
  labelAr: string;
  labelEn: string;
  rpcUrl: string;
  explorerUrl: string;
  apiKeyConfigured: boolean;
  apiKey: string;
  usdtContractAddress: string;
  usdtContractConfigured: boolean;
  usdtDecimals: number;
  requiredConfirmations: number;
  isTestnet: boolean;
}

export interface TronTreasuryConfigSnapshot {
  network: TronEnvNetwork;
  treasuryWalletAddress: string;
  treasuryAddressValid: boolean;
  depositWalletAddress: string;
  senderWalletAddress: string;
  usdtContractAddress: string;
  usdtContractConfigured: boolean;
  usdtDecimals: number;
  signerProvider: string | null;
  signerEndpointConfigured: boolean;
  signerStatus: 'SIGNER_READY' | 'SIGNER_DISABLED';
  mainnetReady: boolean;
  ownershipVerificationStatus: 'UNVERIFIED_PUBLIC_ADDRESS_ONLY' | 'VERIFIED';
  missingRequirements: string[];
}

export const DEFAULT_TREASURY_WALLET_ADDRESS = 'TCtv91EAqUUL2X7ktJmL6DygUaXudz7GYV';
export const OFFICIAL_MAINNET_USDT_CONTRACT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
export const USDT_DECIMALS = 6;

export function resolveActiveTronNetwork(override?: string): TronEnvNetwork {
  const raw = String(override || process.env.TRON_NETWORK || 'nile').trim().toLowerCase();
  if (raw === 'mainnet' || raw === 'tron_mainnet') return 'mainnet';
  return 'nile';
}

export function getTronNetworkConfig(networkInput?: TronEnvNetwork): TronNetworkConfiguration {
  const network = networkInput || resolveActiveTronNetwork();

  if (network === 'mainnet') {
    const apiKey = String(
      process.env.TRON_MAINNET_API_KEY || process.env.TRON_PRO_API_KEY || process.env.TRONGRID_API_KEY || ''
    ).trim();
    const contract = String(
      process.env.TRON_MAINNET_USDT_CONTRACT ||
        process.env.TRON_USDT_MAINNET_CONTRACT ||
        OFFICIAL_MAINNET_USDT_CONTRACT
    ).trim();
    return {
      network: 'mainnet',
      labelAr: 'شبكة TRON الرئيسية (Mainnet)',
      labelEn: 'TRON Mainnet',
      rpcUrl: String(process.env.TRON_MAINNET_RPC_URL || 'https://api.trongrid.io').replace(/\/+$/, ''),
      explorerUrl: String(process.env.TRON_MAINNET_EXPLORER || 'https://tronscan.org').replace(/\/+$/, ''),
      apiKeyConfigured: Boolean(apiKey),
      apiKey,
      usdtContractAddress: contract,
      usdtContractConfigured: Boolean(contract && isValidTronAddress(contract)),
      usdtDecimals: USDT_DECIMALS,
      requiredConfirmations: 19,
      isTestnet: false,
    };
  }

  // Nile Testnet — STRICT: NEVER fallback to Mainnet USDT contract on Nile!
  const apiKey = String(process.env.TRON_NILE_API_KEY || process.env.TRONGRID_API_KEY || '').trim();
  const nileContract = String(
    process.env.TRON_NILE_USDT_CONTRACT || process.env.TRON_USDT_NILE_CONTRACT || ''
  ).trim();
  // Guard against accidental Mainnet contract configured on Nile
  const safeNileContract =
    nileContract && nileContract !== OFFICIAL_MAINNET_USDT_CONTRACT ? nileContract : '';

  return {
    network: 'nile',
    labelAr: 'شبكة الاختبار Nile Testnet',
    labelEn: 'TRON Nile Testnet',
    rpcUrl: String(process.env.TRON_NILE_RPC_URL || 'https://nile.trongrid.io').replace(/\/+$/, ''),
    explorerUrl: String(process.env.TRON_NILE_EXPLORER || 'https://nile.tronscan.org').replace(/\/+$/, ''),
    apiKeyConfigured: Boolean(apiKey),
    apiKey,
    usdtContractAddress: safeNileContract,
    usdtContractConfigured: Boolean(safeNileContract && isValidTronAddress(safeNileContract)),
    usdtDecimals: USDT_DECIMALS,
    requiredConfirmations: 19,
    isTestnet: true,
  };
}

export function getTreasuryWalletConfig(networkInput?: TronEnvNetwork): TronTreasuryConfigSnapshot {
  const cfg = getTronNetworkConfig(networkInput);
  const treasuryWalletAddress = String(
    process.env.TRON_TREASURY_ADDRESS || DEFAULT_TREASURY_WALLET_ADDRESS
  ).trim();
  const depositWalletAddress = String(
    process.env.TRON_DEPOSIT_ADDRESS || treasuryWalletAddress
  ).trim();
  const senderWalletAddress = String(
    process.env.TRON_HOT_WALLET_ADDRESS || treasuryWalletAddress
  ).trim();
  const signerProvider = String(process.env.TRON_SIGNER_PROVIDER || '').trim() || null;
  const signerEndpoint = String(process.env.TRON_SIGNER_ENDPOINT || '').trim();
  const signerSecret = String(process.env.TRON_SIGNER_SECRET || '').trim();

  const signerReady = Boolean(signerProvider && signerEndpoint && signerSecret);
  const treasuryAddressValid = isValidTronAddress(treasuryWalletAddress);
  const ownershipVerified =
    String(process.env.TRON_TREASURY_OWNERSHIP_VERIFIED || '').toLowerCase() === 'true';

  const missingRequirements: string[] = [];
  if (!treasuryAddressValid) missingRequirements.push('TRON_TREASURY_ADDRESS غير صالح');
  if (!cfg.usdtContractConfigured) {
    missingRequirements.push(
      cfg.network === 'nile'
        ? 'TRON_USDT_NILE_CONTRACT غير مضبوط (ممنوع استخدام عقد Mainnet على Nile)'
        : 'TRON_USDT_MAINNET_CONTRACT غير صالح'
    );
  }
  if (!cfg.apiKeyConfigured) {
    missingRequirements.push(
      cfg.network === 'nile' ? 'TRON_NILE_API_KEY (موصى به لحدود الطلبات)' : 'TRON_PRO_API_KEY'
    );
  }
  if (!signerReady) {
    missingRequirements.push('خدمة التوقيع الآمن (TRON_SIGNER_PROVIDER / ENDPOINT / SECRET)');
  }
  if (!ownershipVerified) {
    missingRequirements.push('تأكيد ملكية عنوان الخزينة عبر توقيع رسالة تحقق غير مالية');
  }

  return {
    network: cfg.network,
    treasuryWalletAddress,
    treasuryAddressValid,
    depositWalletAddress,
    senderWalletAddress,
    usdtContractAddress: cfg.usdtContractAddress,
    usdtContractConfigured: cfg.usdtContractConfigured,
    usdtDecimals: cfg.usdtDecimals,
    signerProvider,
    signerEndpointConfigured: Boolean(signerEndpoint),
    signerStatus: signerReady ? 'SIGNER_READY' : 'SIGNER_DISABLED',
    mainnetReady:
      cfg.network === 'mainnet' &&
      treasuryAddressValid &&
      cfg.usdtContractConfigured &&
      cfg.apiKeyConfigured &&
      signerReady &&
      ownershipVerified,
    ownershipVerificationStatus: ownershipVerified
      ? 'VERIFIED'
      : 'UNVERIFIED_PUBLIC_ADDRESS_ONLY',
    missingRequirements,
  };
}
