import { defaultInstantWithdrawalEngine } from '../../tron/instantWithdrawalEngine.ts';
import { evaluateWithdrawalToggleState, WITHDRAWAL_LITERAL_MESSAGES } from './withdrawal.policy.ts';

export const withdrawalService = {
  quote: (amountUsdt: string) => defaultInstantWithdrawalEngine.quote(amountUsdt),
  execute: defaultInstantWithdrawalEngine.executeInstantWithdrawal.bind(defaultInstantWithdrawalEngine),
  track: defaultInstantWithdrawalEngine.trackConfirmation.bind(defaultInstantWithdrawalEngine),
  getHistory: defaultInstantWithdrawalEngine.getUserHistory.bind(defaultInstantWithdrawalEngine),
  getById: (id: string) => {
    const dash = defaultInstantWithdrawalEngine.getAdminDashboard();
    return dash.withdrawals.find((w) => w.id === id) || null;
  },
  getToggleState: () => evaluateWithdrawalToggleState(defaultInstantWithdrawalEngine),
  messages: WITHDRAWAL_LITERAL_MESSAGES,
};
