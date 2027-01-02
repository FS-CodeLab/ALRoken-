import { defaultInstantWithdrawalEngine } from '../../tron/instantWithdrawalEngine.ts';

export async function trackWithdrawalBroadcast(withdrawalId: string) {
  return defaultInstantWithdrawalEngine.trackConfirmation(withdrawalId);
}
