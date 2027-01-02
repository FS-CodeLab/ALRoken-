import fs from 'node:fs';
import { decryptAesGcmJson, encryptAesGcmJson } from '../../securityEngine.ts';

export type UnifiedWithdrawalApprovalPolicy =
  | 'AUTO_WITH_RISK_CONTROLS'
  | 'EXCEPTIONAL_MANUAL_REVIEW';

export interface ExternalWithdrawalPolicyState {
  version: number;
  external_withdrawals_enabled: boolean;
  external_withdrawals_emergency_stop: boolean;
  approval_policy: UnifiedWithdrawalApprovalPolicy;
  monitor_broadcasted_when_disabled: boolean;
  require_verified_funding_source: boolean;
  updated_at: string;
  updated_by?: string;
  updated_reason?: string;
}

export const EXTERNAL_WITHDRAWAL_MESSAGES_AR = {
  DISABLED_OR_NOT_READY: 'السحب الخارجي بعملة USDT غير مفعّل حالياً من لوحة الإدارة.',
  ENABLED_READY:
    'السحب الخارجي USDT مفعّل، وتُنفذ العمليات تلقائياً بعد اجتياز فحوص الأمان والسيولة والحدود.',
  EMERGENCY_STOP_ACTIVE:
    'تم تفعيل الإيقاف الطارئ للسحوبات الخارجية. تم إيقاف قبول وإرسال الطلبات الجديدة مع استمرار مراقبة العمليات المبثوثة على الشبكة.',
  DISABLED_BY_ADMIN:
    'تم إيقاف السحب الخارجي بعملة USDT من لوحة الإدارة. لن تُقبل طلبات سحب جديدة مع استمرار متابعة المعاملات المبثوثة مسبقاً.',
  UNVERIFIED_SOURCE_BLOCKED:
    'تم منع السحب الخارجي: رصيد الحساب ناتج عن حركة داخلية غير موثقة بإيداع على سلسلة TRON.',
} as const;

const DEFAULT_POLICY_PATH = '/tmp/rukn_external_withdrawal_policy_v1.enc';

function createSafeDefaultPolicy(): ExternalWithdrawalPolicyState {
  return {
    version: 1,
    external_withdrawals_enabled: false,
    external_withdrawals_emergency_stop: true, // Safe fail-closed default until gates pass & admin lifts
    approval_policy: 'AUTO_WITH_RISK_CONTROLS',
    monitor_broadcasted_when_disabled: true,
    require_verified_funding_source: true,
    updated_at: new Date().toISOString(),
    updated_by: 'SYSTEM_DEFAULT',
    updated_reason: 'إعداد افتراضي آمن — بانتظار اكتمال بوابات الجاهزية والتدقيق المحاسبي',
  };
}

class ExternalWithdrawalConfigStore {
  private readonly filePath: string;
  private readonly memoryOnly: boolean;
  private state: ExternalWithdrawalPolicyState;

  constructor(filePath?: string) {
    this.filePath = filePath ?? DEFAULT_POLICY_PATH;
    this.memoryOnly = this.filePath === ':memory:';
    this.state = this.load();
  }

  private load(): ExternalWithdrawalPolicyState {
    if (this.memoryOnly) return createSafeDefaultPolicy();
    try {
      if (!fs.existsSync(this.filePath)) return createSafeDefaultPolicy();
      const raw = fs.readFileSync(this.filePath, 'utf8').trim();
      if (!raw) return createSafeDefaultPolicy();
      const parsed = decryptAesGcmJson<Partial<ExternalWithdrawalPolicyState>>(raw);
      if (!parsed || typeof parsed !== 'object') return createSafeDefaultPolicy();
      return {
        version: 1,
        external_withdrawals_enabled: Boolean(parsed.external_withdrawals_enabled),
        external_withdrawals_emergency_stop:
          parsed.external_withdrawals_emergency_stop !== undefined
            ? Boolean(parsed.external_withdrawals_emergency_stop)
            : true,
        approval_policy:
          parsed.approval_policy === 'EXCEPTIONAL_MANUAL_REVIEW'
            ? 'EXCEPTIONAL_MANUAL_REVIEW'
            : 'AUTO_WITH_RISK_CONTROLS',
        monitor_broadcasted_when_disabled: true,
        require_verified_funding_source:
          parsed.require_verified_funding_source !== undefined
            ? Boolean(parsed.require_verified_funding_source)
            : true,
        updated_at: parsed.updated_at || new Date().toISOString(),
        updated_by: parsed.updated_by,
        updated_reason: parsed.updated_reason,
      };
    } catch {
      return createSafeDefaultPolicy();
    }
  }

  private persist(): void {
    if (this.memoryOnly) return;
    try {
      const sealed = encryptAesGcmJson(this.state);
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, sealed, { mode: 0o600 });
      fs.renameSync(tmp, this.filePath);
    } catch {
      // Keep memory consistent
    }
  }

  get(): ExternalWithdrawalPolicyState {
    return { ...this.state };
  }

  /**
   * Effective runtime status: true ONLY when enabled AND emergency stop is FALSE.
   */
  isEffectivelyEnabled(): boolean {
    return this.state.external_withdrawals_enabled && !this.state.external_withdrawals_emergency_stop;
  }

  /**
   * Update canonical external withdrawal settings.
   * Caller must pass readinessVerified=true to enable external_withdrawals_enabled.
   */
  update(patch: {
    external_withdrawals_enabled?: boolean;
    external_withdrawals_emergency_stop?: boolean;
    approval_policy?: UnifiedWithdrawalApprovalPolicy;
    require_verified_funding_source?: boolean;
    actorId: string;
    reason?: string;
    readinessVerified?: boolean;
    allowUnsafeTestOverride?: boolean;
  }): ExternalWithdrawalPolicyState {
    const nextEmergency =
      patch.external_withdrawals_emergency_stop !== undefined
        ? Boolean(patch.external_withdrawals_emergency_stop)
        : this.state.external_withdrawals_emergency_stop;

    let nextEnabled =
      patch.external_withdrawals_enabled !== undefined
        ? Boolean(patch.external_withdrawals_enabled)
        : this.state.external_withdrawals_enabled;

    // Emergency stop always disables active external withdrawal execution
    if (nextEmergency && patch.external_withdrawals_emergency_stop === true) {
      nextEnabled = false;
    }

    if (nextEnabled) {
      if (nextEmergency) {
        throw new Error('يجب رفع الإيقاف الطارئ (external_withdrawals_emergency_stop=false) قبل تفعيل السحب الخارجي.');
      }
      if (!patch.readinessVerified && !patch.allowUnsafeTestOverride) {
        throw new Error(EXTERNAL_WITHDRAWAL_MESSAGES_AR.DISABLED_OR_NOT_READY);
      }
    }

    this.state = {
      ...this.state,
      external_withdrawals_enabled: nextEnabled,
      external_withdrawals_emergency_stop: nextEmergency,
      approval_policy:
        patch.approval_policy === 'EXCEPTIONAL_MANUAL_REVIEW' ||
        patch.approval_policy === 'AUTO_WITH_RISK_CONTROLS'
          ? patch.approval_policy
          : this.state.approval_policy,
      require_verified_funding_source:
        patch.require_verified_funding_source !== undefined
          ? Boolean(patch.require_verified_funding_source)
          : this.state.require_verified_funding_source,
      monitor_broadcasted_when_disabled: true,
      updated_at: new Date().toISOString(),
      updated_by: patch.actorId,
      updated_reason: patch.reason || this.state.updated_reason,
    };
    this.persist();
    return this.get();
  }

  /**
   * Reset helper strictly for isolated unit tests.
   */
  resetForTests(overrides?: Partial<ExternalWithdrawalPolicyState>): ExternalWithdrawalPolicyState {
    this.state = {
      ...createSafeDefaultPolicy(),
      ...overrides,
      updated_at: new Date().toISOString(),
    };
    this.persist();
    return this.get();
  }
}

export function createExternalWithdrawalConfigStore(filePath?: string) {
  return new ExternalWithdrawalConfigStore(filePath);
}

export const sharedExternalWithdrawalConfig = new ExternalWithdrawalConfigStore();
