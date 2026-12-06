export type PaymentProviderId = 'PALPAY' | 'JAWWALPAY' | 'RUKN_WALLET';

export type SupportedCurrency = 'ILS' | 'USD' | 'JOD';

export type ProviderEnvironment = 'SANDBOX' | 'PRODUCTION';

export type ProviderReadinessState =
  | 'NOT_CONFIGURED'
  | 'MISSING_CREDENTIALS'
  | 'INVALID_CONFIGURATION'
  | 'AUTHENTICATION_FAILED'
  | 'READY'
  | 'SERVICE_UNAVAILABLE';

export type TransferLifecycleStatus =
  | 'CREATED'
  | 'PENDING'
  | 'PROCESSING'
  | 'POSTED'
  | 'SETTLED'
  | 'FAILED'
  | 'CANCELLED'
  | 'UNKNOWN';

export interface ProviderRuntimeConfig {
  provider: PaymentProviderId;
  enabled: boolean;
  environment: ProviderEnvironment;
  baseUrl: string;
  verifyUrl?: string;
  apiKey?: string;
  userToken?: string;
  merchantId?: string;
  hmacSecret?: string;
  timeoutMs?: number;
  authMode?: 'PALPAY_V1' | 'JAWWALPAY_MPAY' | 'BEARER' | 'HMAC_SHA256';
  headerName?: string;
  palpaySource?: string;
  palpayDeviceUdid?: string;
  palpayHisabiVer?: string;
  mpayRootsToken?: string;
}

export interface ProviderValidationResult {
  provider: PaymentProviderId;
  ready: boolean;
  state: ProviderReadinessState;
  missingFields: string[];
  reasonAr: string;
  normalizedBaseUrl?: string;
}

export interface ProviderHealthResult {
  provider: PaymentProviderId;
  state: ProviderReadinessState;
  connected: boolean;
  httpStatus: number;
  latencyMs: number;
  checkedAtIso: string;
  message: string;
}

export interface BeneficiaryVerificationInput {
  provider: PaymentProviderId;
  recipientIdentifier: string;
  currency: SupportedCurrency;
  bankNumber?: string;
  destinationCode?: string;
  useSwitch?: boolean;
  config?: ProviderRuntimeConfig | null;
}

export interface BeneficiaryVerificationOutput {
  provider: PaymentProviderId;
  verified: boolean;
  nameAvailable: boolean;
  recipientIdentifier: string;
  beneficiaryName?: string;
  destinationLabel?: string;
  httpStatus: number;
  latencyMs: number;
  errorCode?: string;
  error?: string;
}

export interface ExternalTransferInput {
  provider: PaymentProviderId;
  idempotencyKey: string;
  referenceNumber: string;
  senderAccountNumber: string;
  senderName: string;
  recipientIdentifier: string;
  amountMinor: number;
  currency: SupportedCurrency;
  note?: string;
  transferMode?: 'PAY_TO_FRIEND' | 'DIRECT_TRANSFER';
  bankNumber?: string;
  destinationCode?: string;
  useSwitch?: boolean;
  providerRequestToken?: string;
  config?: ProviderRuntimeConfig | null;
}

export interface ExternalTransferResult {
  provider: PaymentProviderId;
  accepted: boolean;
  status: TransferLifecycleStatus;
  referenceNumber: string;
  idempotencyKey: string;
  externalTxId: string;
  providerRequestToken?: string;
  httpStatus: number;
  latencyMs: number;
  idempotentReplay?: boolean;
  errorCode?: string;
  readinessState?: ProviderReadinessState;
  error?: string;
}

export interface TransferStatusInquiryInput {
  provider: PaymentProviderId;
  referenceNumber: string;
  externalTxId?: string;
  config?: ProviderRuntimeConfig | null;
}

export interface TransferStatusInquiryResult {
  provider: PaymentProviderId;
  referenceNumber: string;
  externalTxId?: string;
  status: TransferLifecycleStatus;
  retryAllowed: boolean;
  httpStatus: number;
  latencyMs: number;
  reasonAr: string;
}

export interface PaymentProviderAdapter {
  readonly providerId: PaymentProviderId;
  checkHealth(config?: ProviderRuntimeConfig | null): Promise<ProviderHealthResult>;
  verifyBeneficiary(input: BeneficiaryVerificationInput): Promise<BeneficiaryVerificationOutput>;
  preTransfer(input: ExternalTransferInput): Promise<{
    ok: boolean;
    status: TransferLifecycleStatus;
    providerRequestToken?: string;
    httpStatus: number;
    latencyMs: number;
    errorCode?: string;
    error?: string;
  }>;
  confirmTransfer(input: ExternalTransferInput): Promise<ExternalTransferResult>;
  inquireStatus(input: TransferStatusInquiryInput): Promise<TransferStatusInquiryResult>;
  executeTransfer(input: ExternalTransferInput): Promise<ExternalTransferResult>;
}
