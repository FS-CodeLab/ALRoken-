import { getTreasuryWalletConfig, type TronEnvNetwork } from '../../config/tron.config.ts';
import { defaultUsdtCustodialEngine } from '../../usdtCustodialEngine.ts';
import { validateTreasuryAddress } from './treasury.address.ts';

export function getTreasuryWalletOverview(network: TronEnvNetwork) {
  const cfg = getTreasuryWalletConfig(network);
  const addrCheck = validateTreasuryAddress(cfg.treasuryWalletAddress);
  const custody = defaultUsdtCustodialEngine.getPublicCustodyStatus();
  return {
    name: 'RUKN Treasury',
    network,
    address: cfg.treasuryWalletAddress,
    addressValid: addrCheck.valid,
    usdtContractAddress: cfg.usdtContractAddress || null,
    usdtContractConfigured: cfg.usdtContractConfigured,
    signerStatus: cfg.signerStatus,
    ownershipStatus: cfg.ownershipVerificationStatus,
    hdWalletStatus: custody.hdWalletStatus,
    hdWalletErrorCode: custody.hdWalletErrorCode,
    hdWalletReasonAr: custody.hdWalletReasonAr,
    mainnetReady: cfg.mainnetReady,
    missingRequirements: cfg.missingRequirements,
    noteAr: 'امتلاك عنوان المحفظة العام لا يعني امتلاك مفتاح التوقيع — التوقيع يتطلب خدمة توقيع خارجية آمنة.',
  };
}
