import { getTronNetworkConfig, type TronEnvNetwork } from '../../config/tron.config.ts';
import { tronClient } from './tron.client.ts';

export async function checkTronConnection(network: TronEnvNetwork) {
  const cfg = getTronNetworkConfig(network);
  const res = await tronClient.health(network);
  const rateLimited = /429|rate/i.test(String(res.error || ''));
  return {
    network,
    rpcUrl: cfg.rpcUrl,
    rpcConnected: res.ok,
    apiKeyConfigured: cfg.apiKeyConfigured,
    apiRateLimited: rateLimited,
    apiKeyStatus: cfg.apiKeyConfigured ? ('API Key Configured' as const) : ('API Key Missing' as const),
    connectionStatus: res.ok
      ? ('Connection Healthy' as const)
      : rateLimited
        ? ('Rate Limited' as const)
        : ('Connection Failed' as const),
    latestBlockNumber: res.latestBlockNumber,
    responseTimeMs: res.latencyMs,
    latencyMs: res.latencyMs,
    lastCheckedAt: res.checkedAtIso,
    checkedAt: res.checkedAtIso,
    productionReadyWarningAr: !cfg.apiKeyConfigured
      ? 'الاتصال العام بدون TRON-PRO-API-KEY لا يُعد جاهزاً للإنتاج ومعرض لحدود الطلبات (HTTP 429).'
      : null,
    error: res.error,
  };
}
