import { OFFICIAL_MAINNET_USDT_CONTRACT, type TronEnvNetwork } from '../tron/tronNetworkConfig.ts';

export interface TronNetworkDefinition {
  id: TronEnvNetwork;
  nameAr: string;
  nameEn: string;
  rpcUrl: string;
  explorerUrl: string;
  isTestnet: boolean;
  defaultRequiredConfirmations: number;
  forbiddenContracts: string[];
}

export const TRON_NETWORKS: Record<TronEnvNetwork, TronNetworkDefinition> = {
  nile: {
    id: 'nile',
    nameAr: 'شبكة الاختبار Nile Testnet',
    nameEn: 'TRON Nile Testnet',
    rpcUrl: 'https://nile.trongrid.io',
    explorerUrl: 'https://nile.tronscan.org',
    isTestnet: true,
    defaultRequiredConfirmations: 1,
    forbiddenContracts: [OFFICIAL_MAINNET_USDT_CONTRACT],
  },
  mainnet: {
    id: 'mainnet',
    nameAr: 'شبكة TRON الرئيسية (Mainnet)',
    nameEn: 'TRON Mainnet',
    rpcUrl: 'https://api.trongrid.io',
    explorerUrl: 'https://tronscan.org',
    isTestnet: false,
    defaultRequiredConfirmations: 19,
    forbiddenContracts: [],
  },
};

export function assertNetworkContractIsolation(network: TronEnvNetwork, contractAddress: string): void {
  const def = TRON_NETWORKS[network];
  if (def.forbiddenContracts.includes(contractAddress)) {
    throw new Error(`ممنوع استخدام عقد الشبكة الرئيسية (${contractAddress}) على شبكة الاختبار Nile`);
  }
}
