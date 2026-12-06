import os from 'node:os';

export interface ApiLatencySample {
  path: string;
  method: string;
  statusCode: number;
  latencyMs: number;
  atIso: string;
}

export interface ApiErrorLogEntry {
  id: string;
  path: string;
  method: string;
  statusCode: number;
  message: string;
  atIso: string;
}

const latencyRing: ApiLatencySample[] = [];
const errorRing: ApiErrorLogEntry[] = [];
let totalRequestsCount = 0;
let totalErrorCount = 0;

export function recordApiTelemetry(sample: ApiLatencySample, errorMessage?: string): void {
  totalRequestsCount += 1;
  latencyRing.push(sample);
  if (latencyRing.length > 250) {
    latencyRing.shift();
  }
  if (sample.statusCode >= 400) {
    totalErrorCount += 1;
    errorRing.unshift({
      id: `err_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      path: sample.path.slice(0, 120),
      method: sample.method,
      statusCode: sample.statusCode,
      message: (errorMessage || `HTTP ${sample.statusCode}`).slice(0, 200),
      atIso: sample.atIso,
    });
    if (errorRing.length > 50) {
      errorRing.pop();
    }
  }
}

export function getServerMonitoringMetrics() {
  const mem = process.memoryUsage();
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const sortedLatencies = latencyRing.map((x) => x.latencyMs).sort((a, b) => a - b);
  const p50 = sortedLatencies.length ? sortedLatencies[Math.floor(sortedLatencies.length * 0.5)] : 0;
  const p95 = sortedLatencies.length ? sortedLatencies[Math.floor(sortedLatencies.length * 0.95)] : 0;
  const avgMs = sortedLatencies.length
    ? Math.round(sortedLatencies.reduce((a, b) => a + b, 0) / sortedLatencies.length)
    : 0;

  return {
    serverStatus: 'HEALTHY',
    uptimeSec: Math.floor(process.uptime()),
    nodeVersion: process.version,
    cpuCores: os.cpus().length,
    loadAvg1m: Number((os.loadavg()[0] || 0).toFixed(2)),
    memory: {
      rssMb: Math.round(mem.rss / (1024 * 1024)),
      heapUsedMb: Math.round(mem.heapUsed / (1024 * 1024)),
      heapTotalMb: Math.round(mem.heapTotal / (1024 * 1024)),
      systemUsedPct: totalMem > 0 ? Math.round(((totalMem - freeMem) / totalMem) * 100) : 0,
    },
    api: {
      totalRequests: totalRequestsCount,
      totalErrors: totalErrorCount,
      avgLatencyMs: avgMs,
      p50LatencyMs: p50,
      p95LatencyMs: p95,
      recentSamples: latencyRing.slice(-20).reverse(),
      recentErrors: errorRing.slice(0, 15),
    },
    collectedAtIso: new Date().toISOString(),
  };
}
