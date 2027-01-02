export type Currency = string;

export type TransferStatus =
  | 'initiated'
  | 'pending_provider'
  | 'processing'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'reversed'
  | 'review_required';

export type ProviderOperationKey =
  | 'resolve'
  | 'quote'
  | 'transfer'
  | 'incoming_transfer'
  | 'status'
  | 'cancel'
  | 'refund'
  | 'webhook'
  | 'reconcile';

export interface ProviderCapabilities {
  currencies: Currency[];
  operations: ProviderOperationKey[];
  supportsIdempotency: boolean;
  supportsBeneficiaryResolution: boolean;
  supportsWebhooks: boolean;
}

export interface BeneficiaryInput {
  type: 'mobile' | 'wallet_id' | 'account' | 'alias';
  value: string;
  country?: string;
}

export interface BeneficiaryResult {
  verified: boolean;
  displayName?: string;
  providerBeneficiaryId?: string;
  verificationReference?: string;
  reason?: string;
}

export interface QuoteInput {
  beneficiary: BeneficiaryInput;
  amount: string;
  currency: Currency;
  sourceCurrency?: Currency;
}

export interface QuoteResult {
  quoteId: string;
  amount: string;
  fee: string;
  totalDebit: string;
  currency: Currency;
  expiresAt: string;
  exchangeRate?: string;
  beneficiary: BeneficiaryResult;
}

export interface CreateTransferInput {
  quoteId: string;
  idempotencyKey: string;
  internalReference: string;
  beneficiary?: BeneficiaryInput;
  expectedRecipientId?: string;
  amount?: string;
  currency?: Currency;
  description?: string;
}

export interface ProviderTransferResult {
  providerReference: string;
  status: TransferStatus;
  message?: string;
  rawStatus?: string;
  isMockSandbox?: boolean;
}

export interface ProviderStatusResult extends ProviderTransferResult {
  settledAt?: string;
}

export interface CancelTransferResult {
  cancelled: boolean;
  status: TransferStatus;
  providerReference: string;
  message?: string;
}

export interface RefundTransferResult {
  refunded: boolean;
  refundReference?: string;
  status: TransferStatus;
  providerReference: string;
  message?: string;
}

export interface ReconciliationItem {
  providerReference: string;
  internalReference?: string;
  amount: string;
  currency: Currency;
  providerStatus: TransferStatus;
  settledAt?: string;
}

export interface ReconcileResult {
  checkedAt: string;
  records: ReconciliationItem[];
  summary?: string;
}

export interface ProviderAdapter {
  readonly code: string;
  readonly isMockSandbox?: boolean;

  getCapabilities(): Promise<ProviderCapabilities>;

  healthCheck(): Promise<{
    ok: boolean;
    checkedAt: string;
    detail?: string;
  }>;

  resolveBeneficiary(input: BeneficiaryInput): Promise<BeneficiaryResult>;

  quoteTransfer(input: QuoteInput): Promise<QuoteResult>;

  createTransfer(input: CreateTransferInput): Promise<ProviderTransferResult>;

  getTransferStatus(providerReference: string): Promise<ProviderStatusResult>;

  cancelTransfer?(providerReference: string, reason?: string): Promise<CancelTransferResult>;

  refundTransfer?(
    providerReference: string,
    amount?: string,
    reason?: string
  ): Promise<RefundTransferResult>;

  verifyWebhook(rawBody: string, headers: Headers): Promise<boolean>;

  reconcileTransactions?(fromIso: string, toIso: string): Promise<ReconcileResult>;
}
