import { defaultInstantWithdrawalEngine } from '../../tron/instantWithdrawalEngine.ts';

export function reconcileWithdrawalsSummary() {
  return defaultInstantWithdrawalEngine.getAdminDashboard();
}
