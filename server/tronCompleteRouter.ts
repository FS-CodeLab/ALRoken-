import express, { type NextFunction, type Request, type Response } from 'express';
import {
  getTreasuryWalletConfig,
  resolveActiveTronNetwork,
  type TronEnvNetwork,
} from './tron/tronNetworkConfig.ts';
import {
  tronAccountService,
  tronAddressValidator,
  tronBalanceService,
  tronClient,
  tronErrorHandler,
  tronFeeEstimator,
  tronResourceMonitor,
  tronTransactionVerifier,
  tronUSDTService,
  tronWebhookHandler,
} from './tron/tronCore.ts';
import { tronNileVerificationService } from './tron/tronNileVerificationService.ts';

interface AuthUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  idToken: string;
}

interface AuthRequest extends Request {
  authUser?: AuthUser;
}

export interface TronCompleteRouterDeps {
  requireAuth: (req: AuthRequest, res: Response, next: NextFunction) => unknown;
  requireAdmin: (req: AuthRequest, res: Response, next: NextFunction) => unknown;
}

function parseNet(raw: unknown): TronEnvNetwork {
  if (raw === 'mainnet') return 'mainnet';
  if (raw === 'nile') return 'nile';
  return resolveActiveTronNetwork();
}

export function createTronCompleteRouter(deps: TronCompleteRouterDeps) {
  const router = express.Router();

  // Admin: Live network health (supports ?network=nile|mainnet for diagnostics)
  // Returns exact required fields + preserves legacy { ok, health, treasuryConfig } structure
  router.get('/tron/health', deps.requireAdmin, async (req: Request, res: Response) => {
    const net = parseNet(req.query.network);
    const cfg = getTreasuryWalletConfig(net);
    const [health, contractCheck] = await Promise.all([
      tronClient.health(net),
      tronNileVerificationService.verifyOfficialUsdtContract({
        network: net,
        contractAddress: cfg.usdtContractAddress || undefined,
      }),
    ]);

    const missing_configuration: string[] = [];
    if (!cfg.usdtContractConfigured) {
      missing_configuration.push(net === 'nile' ? 'TRON_USDT_NILE_CONTRACT' : 'TRON_USDT_MAINNET_CONTRACT');
    }
    if (!health.apiKeyConfigured) {
      missing_configuration.push(net === 'nile' ? 'TRON_NILE_API_KEY' : 'TRON_PRO_API_KEY');
    }
    if (cfg.signerStatus !== 'SIGNER_READY') {
      if (!process.env.TRON_SIGNER_PROVIDER) missing_configuration.push('TRON_SIGNER_PROVIDER');
      if (!process.env.TRON_SIGNER_ENDPOINT) missing_configuration.push('TRON_SIGNER_ENDPOINT');
      if (!process.env.TRON_SIGNER_SECRET) missing_configuration.push('TRON_SIGNER_SECRET');
    }
    if (cfg.ownershipVerificationStatus !== 'VERIFIED') {
      missing_configuration.push('TRON_TREASURY_OWNERSHIP_VERIFIED');
    }

    const lastCheckedAt = new Date().toISOString();
    const apiStatus = !health.ok
      ? 'UNREACHABLE'
      : health.apiKeyConfigured
        ? 'API_KEY_CONFIGURED'
        : 'PUBLIC_RATE_LIMITED_NO_KEY';

    return res.json({
      ok: health.ok,
      network: net,
      rpc_status: health.status,
      api_status: apiStatus,
      usdt_contract_status: contractCheck.status,
      contract_symbol: contractCheck.onChainSymbol,
      contract_decimals: contractCheck.onChainDecimals,
      contract_is_trc20_verified: contractCheck.isTrc20Verified,
      signer_status: cfg.signerStatus,
      last_checked_at: lastCheckedAt,
      missing_configuration,
      contract_check: contractCheck,
      health,
      treasuryConfig: cfg,
    });
  });

  // Admin: Live Nile Testnet connectivity + official TRON USDT contract verification + treasury read-only snapshot
  router.get('/tron/nile/verify', deps.requireAdmin, async (req: Request, res: Response) => {
    const cfg = getTreasuryWalletConfig('nile');
    const nileContractAddress =
      typeof req.query.nileContract === 'string' && req.query.nileContract.trim()
        ? req.query.nileContract.trim()
        : undefined;
    const report = await tronNileVerificationService.runFullVerificationReport({
      nileContractAddress,
      treasuryAddress: cfg.treasuryWalletAddress,
    });
    return res.json({ ok: report.nileConnectivity.status === 'CONNECTED', report });
  });

  // Admin: Treasury config & status badges (never returns secrets!)
  router.get('/tron/treasury/config', deps.requireAdmin, (req: Request, res: Response) => {
    const net = parseNet(req.query.network);
    return res.json({ ok: true, config: getTreasuryWalletConfig(net) });
  });

  // Admin: Read account + resources (Energy/Bandwidth)
  router.get('/tron/account', deps.requireAdmin, async (req: Request, res: Response) => {
    try {
      const net = parseNet(req.query.network);
      const cfg = getTreasuryWalletConfig(net);
      const address = String(req.query.address || cfg.treasuryWalletAddress).trim();
      const [account, resources] = await Promise.all([
        tronAccountService.getAccount(net, address),
        tronResourceMonitor.snapshot(net, address),
      ]);
      return res.json({ ok: true, account, resources });
    } catch (err) {
      const e = tronErrorHandler(err);
      return res.status(400).json({ ok: false, code: e.code, error: e.message });
    }
  });

  // Admin: Read live TRX + USDT balances
  router.get('/tron/balances', deps.requireAdmin, async (req: Request, res: Response) => {
    try {
      const net = parseNet(req.query.network);
      const cfg = getTreasuryWalletConfig(net);
      const address = String(req.query.address || cfg.treasuryWalletAddress).trim();
      const balances = await tronBalanceService.getBalances(net, address);
      return res.json({ ok: true, balances });
    } catch (err) {
      const e = tronErrorHandler(err);
      return res.status(400).json({ ok: false, code: e.code, error: e.message });
    }
  });

  // Admin: Read incoming USDT TRC20 transfers
  router.get('/tron/usdt-transfers', deps.requireAdmin, async (req: Request, res: Response) => {
    try {
      const net = parseNet(req.query.network);
      const cfg = getTreasuryWalletConfig(net);
      const address = String(req.query.address || cfg.treasuryWalletAddress).trim();
      const data = await tronUSDTService.getIncomingTransfers(net, address, Number(req.query.limit || 25));
      return res.json({ ok: true, ...data });
    } catch (err) {
      const e = tronErrorHandler(err);
      return res.status(400).json({ ok: false, code: e.code, error: e.message });
    }
  });

  // Admin: Estimate TRC20 transfer Energy/Bandwidth/TRX (estimated only!)
  router.get('/tron/estimate-fees', deps.requireAdmin, async (req: Request, res: Response) => {
    try {
      const net = parseNet(req.query.network);
      const cfg = getTreasuryWalletConfig(net);
      const from = String(req.query.from || cfg.senderWalletAddress).trim();
      const activated = String(req.query.recipientActivated ?? 'true') !== 'false';
      const estimate = await tronFeeEstimator.estimateTrc20Transfer(net, from, activated);
      return res.json({ ok: true, estimate });
    } catch (err) {
      const e = tronErrorHandler(err);
      return res.status(400).json({ ok: false, code: e.code, error: e.message });
    }
  });

  // Admin: Verify specific deposit TXID independently on-chain
  router.post('/tron/verify-deposit', deps.requireAdmin, async (req: Request, res: Response) => {
    try {
      const body = req.body ?? {};
      const net = parseNet(body.network);
      const cfg = getTreasuryWalletConfig(net);
      const result = await tronTransactionVerifier.verifyDeposit({
        network: net,
        txId: String(body.txId || ''),
        expectedRecipientAddress: String(body.expectedRecipientAddress || cfg.depositWalletAddress),
        expectedMinAmountMicro: body.expectedMinAmountMicro ? String(body.expectedMinAmountMicro) : undefined,
      });
      return res.json({ ok: true, result });
    } catch (err) {
      const e = tronErrorHandler(err);
      return res.status(400).json({ ok: false, code: e.code, error: e.message });
    }
  });

  // Admin: Generate non-financial ownership proof challenge
  router.post('/tron/ownership-challenge', deps.requireAdmin, (req: Request, res: Response) => {
    const net = parseNet(req.body?.network);
    const cfg = getTreasuryWalletConfig(net);
    const address = String(req.body?.address || cfg.treasuryWalletAddress).trim();
    if (!tronAddressValidator.isValid(address)) {
      return res.status(400).json({ ok: false, error: 'عنوان TRON غير صالح' });
    }
    return res.json({ ok: true, challenge: tronAccountService.createOwnershipChallenge(address, net) });
  });

  // Admin: Cryptographically verify non-financial ownership proof signature (single-use nonce)
  router.post('/tron/ownership-verify', deps.requireAdmin, (req: Request, res: Response) => {
    const nonce = String(req.body?.nonce || '').trim();
    const signatureHex = String(req.body?.signatureHex || req.body?.signature || '').trim();
    const expectedAddress = typeof req.body?.address === 'string' ? req.body.address.trim() : undefined;
    if (!nonce || !signatureHex) {
      return res.status(400).json({ ok: false, error: 'الـ nonce والتوقيع مطلوبان للتحقق' });
    }
    const check = tronAccountService.verifyOwnershipSignature({
      nonce,
      signatureHex,
      expectedAddress,
    });
    if (!check.verified) {
      return res.status(400).json({ ok: false, ...check });
    }
    return res.json({
      ok: true,
      ...check,
      noteAr: 'تم التحقق التشفيري من ملكية العنوان بنجاح دون تنفيذ أي تحويل مالي.',
    });
  });

  // Admin: Get TX info by TXID
  router.get('/tron/transaction/:txid', deps.requireAdmin, async (req: Request, res: Response) => {
    try {
      const net = parseNet(req.query.network);
      const info = await tronTransactionVerifier.getTransactionInfo(net, req.params.txid);
      return res.json({ ok: true, transaction: info });
    } catch (err) {
      const e = tronErrorHandler(err);
      return res.status(400).json({ ok: false, code: e.code, error: e.message });
    }
  });

  // Webhook endpoint (HMAC + independent on-chain verification)
  router.post('/tron/webhook', async (req: Request, res: Response) => {
    const secret = String(process.env.TRON_WEBHOOK_SECRET || '').trim();
    if (!secret) {
      return res.status(503).json({ ok: false, error: 'TRON_WEBHOOK_SECRET غير مضبوط' });
    }
    const sig = String(req.headers['x-tron-signature'] || '');
    const rawBody = JSON.stringify(req.body ?? {});
    if (!tronWebhookHandler.verifyHmacSignature(rawBody, sig, secret)) {
      return res.status(401).json({ ok: false, error: 'توقيع Webhook غير صالح' });
    }
    try {
      const net = parseNet(req.body?.network);
      const cfg = getTreasuryWalletConfig(net);
      const check = await tronWebhookHandler.processDepositWebhook({
        network: net,
        txId: String(req.body?.txId || ''),
        expectedRecipientAddress: String(req.body?.to || cfg.depositWalletAddress),
      });
      return res.json({ ok: true, verification: check });
    } catch (err) {
      const e = tronErrorHandler(err);
      return res.status(400).json({ ok: false, code: e.code, error: e.message });
    }
  });

  return router;
}
