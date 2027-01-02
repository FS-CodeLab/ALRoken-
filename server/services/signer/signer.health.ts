import { getTronSigner } from './signer.factory.ts';

export function getSignerHealth() {
  const status = getTronSigner().getConfigStatus();
  return {
    ...status,
    SIGNER_DISABLED: status.status !== 'SIGNER_READY',
    checkedAt: new Date().toISOString(),
  };
}
