import type { PaymentProviderId, ProviderReadinessState } from './payment.types';

export class PaymentGatewayError extends Error {
  readonly errorCode: string;
  readonly provider: PaymentProviderId;
  readonly readinessState: ProviderReadinessState;
  readonly httpStatus: number;
  readonly missingFields: string[];
  readonly retryable: boolean;

  constructor(params: {
    message: string;
    errorCode: string;
    provider: PaymentProviderId;
    readinessState: ProviderReadinessState;
    httpStatus?: number;
    missingFields?: string[];
    retryable?: boolean;
  }) {
    super(params.message);
    this.name = 'PaymentGatewayError';
    this.errorCode = params.errorCode;
    this.provider = params.provider;
    this.readinessState = params.readinessState;
    this.httpStatus = params.httpStatus ?? 503;
    this.missingFields = params.missingFields ?? [];
    this.retryable = params.retryable ?? false;
  }
}

export class PaymentConfigError extends PaymentGatewayError {
  constructor(params: {
    message: string;
    errorCode?: string;
    provider: PaymentProviderId;
    readinessState?: ProviderReadinessState;
    missingFields?: string[];
  }) {
    super({
      message: params.message,
      errorCode: params.errorCode || 'PAYMENT_INVALID_CONFIGURATION',
      provider: params.provider,
      readinessState: params.readinessState || 'INVALID_CONFIGURATION',
      httpStatus: 400,
      missingFields: params.missingFields,
      retryable: false,
    });
    this.name = 'PaymentConfigError';
  }
}

export class PaymentCredentialError extends PaymentGatewayError {
  constructor(params: {
    message: string;
    errorCode?: string;
    provider: PaymentProviderId;
    missingFields: string[];
  }) {
    super({
      message: params.message,
      errorCode: params.errorCode || 'PAYMENT_MISSING_CREDENTIALS',
      provider: params.provider,
      readinessState: 'MISSING_CREDENTIALS',
      httpStatus: 503,
      missingFields: params.missingFields,
      retryable: false,
    });
    this.name = 'PaymentCredentialError';
  }
}

export class PaymentAuthError extends PaymentGatewayError {
  constructor(params: {
    message: string;
    errorCode?: string;
    provider: PaymentProviderId;
    httpStatus?: number;
  }) {
    super({
      message: params.message,
      errorCode: params.errorCode || 'PAYMENT_AUTHENTICATION_FAILED',
      provider: params.provider,
      readinessState: 'AUTHENTICATION_FAILED',
      httpStatus: params.httpStatus ?? 401,
      retryable: false,
    });
    this.name = 'PaymentAuthError';
  }
}

export class PaymentNetworkError extends PaymentGatewayError {
  constructor(params: {
    message: string;
    errorCode?: string;
    provider: PaymentProviderId;
    httpStatus?: number;
  }) {
    super({
      message: params.message,
      errorCode: params.errorCode || 'PAYMENT_NETWORK_ERROR',
      provider: params.provider,
      readinessState: 'SERVICE_UNAVAILABLE',
      httpStatus: params.httpStatus ?? 503,
      retryable: true,
    });
    this.name = 'PaymentNetworkError';
  }
}

export class PaymentTimeoutError extends PaymentGatewayError {
  constructor(params: {
    message: string;
    errorCode?: string;
    provider: PaymentProviderId;
  }) {
    super({
      message: params.message,
      errorCode: params.errorCode || 'PAYMENT_TIMEOUT',
      provider: params.provider,
      readinessState: 'SERVICE_UNAVAILABLE',
      httpStatus: 504,
      retryable: true,
    });
    this.name = 'PaymentTimeoutError';
  }
}

export class PaymentValidationError extends PaymentGatewayError {
  constructor(params: {
    message: string;
    errorCode?: string;
    provider: PaymentProviderId;
  }) {
    super({
      message: params.message,
      errorCode: params.errorCode || 'PAYMENT_VALIDATION_ERROR',
      provider: params.provider,
      readinessState: 'READY',
      httpStatus: 400,
      retryable: false,
    });
    this.name = 'PaymentValidationError';
  }
}

export function toSafePaymentErrorPayload(err: unknown): {
  ok: false;
  errorCode: string;
  readinessState: ProviderReadinessState;
  httpStatus: number;
  missingFields: string[];
  retryable: boolean;
  error: string;
} {
  if (err instanceof PaymentGatewayError) {
    return {
      ok: false,
      errorCode: err.errorCode,
      readinessState: err.readinessState,
      httpStatus: err.httpStatus,
      missingFields: err.missingFields,
      retryable: err.retryable,
      error: err.message,
    };
  }
  const msg = err instanceof Error ? err.message : 'تعذر تنفيذ العملية مع بوابة الدفع';
  return {
    ok: false,
    errorCode: 'PAYMENT_GATEWAY_ERROR',
    readinessState: 'SERVICE_UNAVAILABLE',
    httpStatus: 500,
    missingFields: [],
    retryable: false,
    error: String(msg).slice(0, 260),
  };
}
