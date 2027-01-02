import { getTreasuryWalletConfig } from '../../config/tron.config.ts';
import { defaultInstantWithdrawalEngine } from '../../tron/instantWithdrawalEngine.ts';
import {
  EXTERNAL_WITHDRAWAL_MESSAGES_AR,
  sharedExternalWithdrawalConfig,
  type UnifiedWithdrawalApprovalPolicy,
} from './externalWithdrawalConfig.ts';

export type ExternalWithdrawalToggleState =
  | 'DISABLED'
  | 'BLOCKED_NOT_READY'
  | 'READY'
  | 'ENABLED'
  | 'EMERGENCY_STOP';

export const WITHDRAWAL_LITERAL_MESSAGES = {
  NOT_READY: EXTERNAL_WITHDRAWAL_MESSAGES_AR.DISABLED_OR_NOT_READY,
  ENABLED: EXTERNAL_WITHDRAWAL_MESSAGES_AR.ENABLED_READY,
  DISABLED: EXTERNAL_WITHDRAWAL_MESSAGES_AR.DISABLED_BY_ADMIN,
  EMERGENCY_STOP: EXTERNAL_WITHDRAWAL_MESSAGES_AR.EMERGENCY_STOP_ACTIVE,
} as const;

export const UNIFIED_APPROVAL_POLICY_DESCRIPTION_AR: Record<UnifiedWithdrawalApprovalPolicy, string> = {
  AUTO_WITH_RISK_CONTROLS:
    'تنفيذ تلقائي فوري للسحوبات الروتينية بعد اجتياز فحوص الأمان والسيولة والحدود، وإيقاف تلقائي عند المخاطر أو تجاوز الحدود.',
  EXCEPTIONAL_MANUAL_REVIEW:
    'مراجعة الإدارة للحالات الاستثنائية المرتفعة المخاطر فقط، مع إيقاف آلي لأي مخالفة حدود أو أمان.',
};

/**
 * Evaluates readiness for external USDT withdrawals from the SINGLE canonical policy store.
 * Note: HD Wallet (TRON_HD_XPUB) is ONLY required for per-user deposit derivation, NOT for
 * monitoring the fixed Treasury address (TCtv91EAqUUL2X7ktJmL6DygUaXudz7GYV) or checking signer readiness.
 */
export function evaluateWithdrawalToggleState(engine = defaultInstantWithdrawalEngine) {
  const cfg = engine.getConfig();
  const isMemoryEngine = typeof (engine as { isMemoryOnly?: () => boolean }).isMemoryOnly === 'function'
    ? (engine as { isMemoryOnly: () => boolean }).isMemoryOnly()
    : false;
  const policy = sharedExternalWithdrawalConfig.get();
  const effectivePolicyEmergency = isMemoryEngine ? cfg.emergencyStop : policy.external_withdrawals_emergency_stop;
  const effectivePolicyEnabled = isMemoryEngine ? cfg.autoWithdrawalEnabled : policy.external_withdrawals_enabled;
  const readiness = engine.getProductionReadiness();
  const treasury = getTreasuryWalletConfig(cfg.network);

  const missing: string[] = [];
  if (!treasury.usdtContractConfigured) missing.push('CONTRACT_NOT_CONFIGURED');
  if (readiness.signerStatus !== 'SIGNER_READY') missing.push('SIGNER_DISABLED');
  if (treasury.ownershipVerificationStatus !== 'VERIFIED') missing.push('OWNERSHIP_NOT_VERIFIED');
  if (cfg.network === 'mainnet' && !readiness.readyForProduction) {
    for (const c of readiness.checks) {
      if (!c.passed && !missing.includes(c.key.toUpperCase())) {
        missing.push(c.key.toUpperCase());
      }
    }
  }

  const isReady = cfg.network === 'mainnet' ? readiness.readyForProduction : missing.length === 0;
  const effectiveEnabled = effectivePolicyEnabled && !effectivePolicyEmergency;

  let buttonState: ExternalWithdrawalToggleState;
  let messageAr: string;
  if (effectivePolicyEmergency) {
    buttonState = 'EMERGENCY_STOP';
    messageAr = WITHDRAWAL_LITERAL_MESSAGES.EMERGENCY_STOP;
  } else if (effectiveEnabled && isReady) {
    buttonState = 'ENABLED';
    messageAr = WITHDRAWAL_LITERAL_MESSAGES.ENABLED;
  } else if (!isReady) {
    buttonState = 'BLOCKED_NOT_READY';
    messageAr = WITHDRAWAL_LITERAL_MESSAGES.NOT_READY;
  } else if (isReady && !effectivePolicyEnabled) {
    buttonState = 'READY';
    messageAr = WITHDRAWAL_LITERAL_MESSAGES.NOT_READY;
  } else {
    buttonState = 'DISABLED';
    messageAr = WITHDRAWAL_LITERAL_MESSAGES.DISABLED;
  }

  return {
    buttonState,
    isReady,
    messageAr,
    missing,
    external_withdrawals_enabled: policy.external_withdrawals_enabled,
    external_withdrawals_emergency_stop: policy.external_withdrawals_emergency_stop,
    effectiveEnabled: effectiveEnabled && isReady,
    approvalPolicy: policy.approval_policy,
    approvalPolicyDescriptionAr: UNIFIED_APPROVAL_POLICY_DESCRIPTION_AR[policy.approval_policy],
    monitorBroadcastedWhenDisabled: policy.monitor_broadcasted_when_disabled,
    requireVerifiedFundingSource: policy.require_verified_funding_source,
    policy,
    readiness,
    config: {
      ...cfg,
      autoWithdrawalEnabled: effectiveEnabled,
      emergencyStop: policy.external_withdrawals_emergency_stop,
    },
  };
}
