import { resolveActiveTronNetwork, type TronEnvNetwork } from '../tron/tronNetworkConfig.ts';

export interface TronEnvironmentSnapshot {
  activeNetwork: TronEnvNetwork;
  nileRpcUrl: string;
  mainnetRpcUrl: string;
  nileApiKeyConfigured: boolean;
  mainnetApiKeyConfigured: boolean;
  nileContractConfigured: boolean;
  mainnetContractConfigured: boolean;
  treasuryAddress: string;
  ownershipVerified: boolean;
  withdrawalsEnabledEnv: boolean;
  emergencyStopEnv: boolean;
  signerDisabledEnv: boolean;
}

export function readTronEnvironment(): TronEnvironmentSnapshot {
  const activeNetwork = resolveActiveTronNetwork();
  const nileApiKey = String(process.env.TRON_NILE_API_KEY || '').trim();
  const mainnetApiKey = String(
    process.env.TRON_MAINNET_API_KEY || process.env.TRON_PRO_API_KEY || process.env.TRONGRID_API_KEY || ''
  ).trim();
  const nileContract = String(
    process.env.TRON_NILE_USDT_CONTRACT || process.env.TRON_USDT_NILE_CONTRACT || ''
  ).trim();
  const mainnetContract = String(
    process.env.TRON_MAINNET_USDT_CONTRACT || process.env.TRON_USDT_MAINNET_CONTRACT || 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'
  ).trim();
  const hasSignerEnv = Boolean(
    String(process.env.TRON_SIGNER_PROVIDER || '').trim() &&
      String(process.env.TRON_SIGNER_ENDPOINT || '').trim() &&
      String(process.env.TRON_SIGNER_SECRET || '').trim()
  );

  return {
    activeNetwork,
    nileRpcUrl: String(process.env.TRON_NILE_RPC_URL || 'https://nile.trongrid.io').replace(/\/+$/, ''),
    mainnetRpcUrl: String(process.env.TRON_MAINNET_RPC_URL || 'https://api.trongrid.io').replace(/\/+$/, ''),
    nileApiKeyConfigured: Boolean(nileApiKey),
    mainnetApiKeyConfigured: Boolean(mainnetApiKey),
    nileContractConfigured: Boolean(nileContract && nileContract !== 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'),
    mainnetContractConfigured: Boolean(mainnetContract),
    treasuryAddress: String(process.env.TRON_TREASURY_ADDRESS || 'TCtv91EAqUUL2X7ktJmL6DygUaXudz7GYV').trim(),
    ownershipVerified: String(process.env.TRON_TREASURY_OWNERSHIP_VERIFIED || '').toLowerCase() === 'true',
    withdrawalsEnabledEnv: String(process.env.TRON_WITHDRAWALS_ENABLED || '').toLowerCase() === 'true',
    emergencyStopEnv: String(process.env.TRON_EMERGENCY_STOP || 'true').toLowerCase() !== 'false',
    signerDisabledEnv: !hasSignerEnv || String(process.env.SIGNER_DISABLED || 'true').toLowerCase() === 'true',
  };
}
