import { getTreasuryWalletConfig, type TronEnvNetwork } from '../../config/tron.config.ts';
import { tronBalanceService } from '../tron/tron.balance.ts';
import { tronResourceMonitor } from '../tron/tron.fees.ts';

export async function getTreasuryLiveBalance(network: TronEnvNetwork) {
  const cfg = getTreasuryWalletConfig(network);
  const [balances, resources] = await Promise.all([
    tronBalanceService.getBalances(network, cfg.treasuryWalletAddress),
    tronResourceMonitor.snapshot(network, cfg.treasuryWalletAddress),
  ]);
  return { network, address: cfg.treasuryWalletAddress, balances, resources, checkedAt: new Date().toISOString() };
}
