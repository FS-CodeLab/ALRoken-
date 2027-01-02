import type { QuoteInput, QuoteResult, TransferStatus } from '../providers/types';
import { getProvider } from '../providers/registry';

export interface TransferRepository {
  assertUserCanTransfer(
    userId: string,
    providerCode: string,
    amount: string,
    currency: string
  ): Promise<void>;

  saveQuote(userId: string, providerCode: string, quote: QuoteResult): Promise<void>;

  getValidQuote(userId: string, quoteId: string): Promise<QuoteResult>;

  createOrGetIdempotentTransfer(args: {
    userId: string;
    providerCode: string;
    idempotencyKey: string;
    quoteId: string;
    internalReference: string;
    status: TransferStatus;
  }): Promise<{
    id: string;
    internalReference: string;
    alreadyExists: boolean;
    providerReference?: string;
    status?: TransferStatus;
  }>;

  attachProviderReference(
    id: string,
    providerReference: string,
    status: TransferStatus
  ): Promise<void>;

  updateTransferStatus?(
    id: string,
    status: TransferStatus,
    settledAt?: string,
    failureMessage?: string
  ): Promise<void>;

  markReviewRequired(id: string, reason: string): Promise<void>;
}

export async function quoteTransfer(
  repo: TransferRepository,
  userId: string,
  providerCode: string,
  input: QuoteInput
): Promise<QuoteResult> {
  const provider = getProvider(providerCode);

  await repo.assertUserCanTransfer(userId, providerCode, input.amount, input.currency);

  const quote = await provider.quoteTransfer(input);

  if (!quote.beneficiary.verified) {
    throw new Error('Beneficiary is not verified');
  }

  await repo.saveQuote(userId, providerCode, quote);

  return quote;
}

/**
 * Orchestrates idempotent external wallet transfer creation.
 * Never marks a transfer `succeeded` solely from `createTransfer()` response;
 * keeps status as `pending_provider` (or `review_required` on timeout/error) until
 * explicit status verification or signed settlement webhook + reconciliation.
 */
export async function createTransfer(
  repo: TransferRepository,
  userId: string,
  providerCode: string,
  quoteId: string,
  idempotencyKey: string,
  internalReference: string
) {
  const provider = getProvider(providerCode);

  const quote = await repo.getValidQuote(userId, quoteId);

  const record = await repo.createOrGetIdempotentTransfer({
    userId,
    providerCode,
    idempotencyKey,
    quoteId,
    internalReference,
    status: 'initiated',
  });

  if (record.alreadyExists) {
    return {
      ...record,
      providerReference: record.providerReference || '',
      status: record.status || ('pending_provider' as const),
    };
  }

  try {
    const result = await provider.createTransfer({
      quoteId,
      idempotencyKey,
      internalReference,
      amount: quote.amount,
      currency: quote.currency,
    });

    // Never trust createTransfer HTTP 200 as final settlement.
    const safeInitialStatus: TransferStatus =
      result.status === 'failed'
        ? 'failed'
        : result.status === 'cancelled'
        ? 'cancelled'
        : 'pending_provider';

    await repo.attachProviderReference(record.id, result.providerReference, safeInitialStatus);

    return {
      ...record,
      providerReference: result.providerReference,
      status: safeInitialStatus,
    };
  } catch (error) {
    // A timeout or network error may mean the provider already accepted the transfer.
    // Mark review_required and inquire status instead of blindly retrying.
    await repo.markReviewRequired(
      record.id,
      error instanceof Error
        ? `Provider response uncertain (${error.message}); reconcile before retry`
        : 'Provider response uncertain; reconcile before retry'
    );

    throw error;
  }
}

export async function inquireTransferStatus(
  repo: TransferRepository,
  id: string,
  providerCode: string,
  providerReference: string
) {
  const provider = getProvider(providerCode);
  const statusRes = await provider.getTransferStatus(providerReference);
  if (repo.updateTransferStatus) {
    await repo.updateTransferStatus(id, statusRes.status, statusRes.settledAt, statusRes.message);
  }
  return statusRes;
}
