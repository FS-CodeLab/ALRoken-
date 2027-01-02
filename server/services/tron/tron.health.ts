import { getTreasuryWalletConfig, type TronEnvNetwork } from '../../config/tron.config.ts';
import { tronNileVerificationService } from '../../tron/tronNileVerificationService.ts';
import { checkTronConnection } from './tron.connection.ts';

export async function getTronFullHealth(network: TronEnvNetwork) {
  const cfg = getTreasuryWalletConfig(network);
  const [conn, contract] = await Promise.all([
    checkTronConnection(network),
    tronNileVerificationService.verifyOfficialUsdtContract({
      network,
      contractAddress: cfg.usdtContractAddress || undefined,
    }),
  ]);
  return {
    network,
    rpc_status: conn.rpcConnected ? 'CONNECTED' : 'DISCONNECTED',
    rpcConnected: conn.rpcConnected,
    api_status: conn.apiKeyStatus,
    apiKeyConfigured: conn.apiKeyConfigured,
    apiRateLimited: conn.apiRateLimited,
    productionReadyWarningAr: conn.productionReadyWarningAr,
    usdt_contract_status: contract.contractGateStatus,
    usdt_contract_detail: contract.status,
    contract_symbol: contract.onChainSymbol,
    contract_decimals: contract.onChainDecimals,
    contract_verified: contract.isTrc20Verified,
    signer_status: cfg.signerStatus,
    latest_block_number: conn.latestBlockNumber,
    response_time_ms: conn.responseTimeMs,
    latency_ms: conn.latencyMs,
    last_checked_at: conn.lastCheckedAt,
  };
}
