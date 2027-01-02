import { tronAccountService } from '../../tron/tronCore.ts';

export const treasuryOwnershipService = {
  createChallenge: tronAccountService.createOwnershipChallenge.bind(tronAccountService),
  verifySignature: tronAccountService.verifyOwnershipSignature.bind(tronAccountService),
};
