import { Currency } from './ledgerEngine';

export type ParsedQrKind =
  | 'RUKN_PEER'
  | 'RUKN_MERCHANT'
  | 'RUKN_PAYMENT_REQUEST'
  | 'IPS_BENEFICIARY'
  | 'PHONE_OR_ACCOUNT';

export interface ParsedQrPayload {
  kind: ParsedQrKind;
  raw: string;
  accountNumber?: string;
  walletNumber?: string;
  merchantCode?: string;
  merchantName?: string;
  paymentRequestRef?: string;
  ipsAlias?: string;
  phoneOrIdentifier?: string;
  currency?: Currency;
  amount?: string;
  note?: string;
}

export function parseScannedQrPayload(rawInput: string): ParsedQrPayload {
  const raw = String(rawInput || '').trim();
  if (!raw) {
    throw new Error('الرمز الممسوح فارغ');
  }

  // 1. JSON payload format
  if (raw.startsWith('{') && raw.endsWith('}')) {
    try {
      const obj = JSON.parse(raw) as Record<string, unknown>;
      if (obj.merchantCode || obj.merchantId) {
        return {
          kind: 'RUKN_MERCHANT',
          raw,
          merchantCode: String(obj.merchantCode || obj.merchantId),
          merchantName: obj.merchantName ? String(obj.merchantName) : undefined,
          currency: obj.currency ? (String(obj.currency).toUpperCase() as Currency) : undefined,
          amount: obj.amount !== undefined ? String(obj.amount) : undefined,
          note: obj.note ? String(obj.note) : undefined,
        };
      }
      if (obj.paymentRequestRef || obj.referenceCode) {
        return {
          kind: 'RUKN_PAYMENT_REQUEST',
          raw,
          paymentRequestRef: String(obj.paymentRequestRef || obj.referenceCode),
          currency: obj.currency ? (String(obj.currency).toUpperCase() as Currency) : undefined,
          amount: obj.amount !== undefined ? String(obj.amount) : undefined,
        };
      }
      if (obj.accountNumber || obj.walletNumber || obj.phone) {
        return {
          kind: 'RUKN_PEER',
          raw,
          accountNumber: obj.accountNumber ? String(obj.accountNumber) : undefined,
          walletNumber: obj.walletNumber ? String(obj.walletNumber) : undefined,
          phoneOrIdentifier: String(obj.accountNumber || obj.walletNumber || obj.phone),
          currency: obj.currency ? (String(obj.currency).toUpperCase() as Currency) : undefined,
          amount: obj.amount !== undefined ? String(obj.amount) : undefined,
          note: obj.note ? String(obj.note) : undefined,
        };
      }
    } catch {
      // fall through to text parsers
    }
  }

  // 2. RUKN:MERCHANT:MRC-FOOD-101[:amount[:currency]]
  if (/^RUKN:MERCHANT:/i.test(raw)) {
    const parts = raw.split(':');
    return {
      kind: 'RUKN_MERCHANT',
      raw,
      merchantCode: parts[2]?.trim(),
      amount: parts[3]?.trim() || undefined,
      currency: parts[4] ? (parts[4].trim().toUpperCase() as Currency) : undefined,
    };
  }

  // 3. RUKN:PAY:RKN-PR-XXXX
  if (/^RUKN:PAY:/i.test(raw)) {
    const parts = raw.split(':');
    return {
      kind: 'RUKN_PAYMENT_REQUEST',
      raw,
      paymentRequestRef: parts[2]?.trim(),
    };
  }

  // 4. RUKN:IPS:alias_or_iban
  if (/^RUKN:IPS:/i.test(raw)) {
    const parts = raw.split(':');
    return {
      kind: 'IPS_BENEFICIARY',
      raw,
      ipsAlias: parts.slice(2).join(':').trim(),
      phoneOrIdentifier: parts.slice(2).join(':').trim(),
    };
  }

  // 5. Standard RUKN Digital Card QR: RUKN:<accountNumber>:<walletNumber>
  if (/^RUKN:/i.test(raw)) {
    const parts = raw.split(':');
    const acc = parts[1]?.trim() || '';
    const wlt = parts[2]?.trim() || '';
    return {
      kind: 'RUKN_PEER',
      raw,
      accountNumber: acc || undefined,
      walletNumber: wlt || undefined,
      phoneOrIdentifier: acc || wlt || raw,
    };
  }

  // 6. Merchant code prefix MRC-...
  if (/^MRC-[A-Z0-9-]+$/i.test(raw)) {
    return {
      kind: 'RUKN_MERCHANT',
      raw,
      merchantCode: raw.toUpperCase(),
    };
  }

  // 7. Payment request ref prefix RKN-PR-... or REQ-...
  if (/^(RKN-PR-|REQ-)[A-Z0-9-]+$/i.test(raw)) {
    return {
      kind: 'RUKN_PAYMENT_REQUEST',
      raw,
      paymentRequestRef: raw.toUpperCase(),
    };
  }

  // 8. IBAN or Alias
  if (/^PS\d{2}[A-Z0-9]{10,30}$/i.test(raw) || raw.includes('@')) {
    return {
      kind: 'IPS_BENEFICIARY',
      raw,
      ipsAlias: raw,
      phoneOrIdentifier: raw,
    };
  }

  // 9. Fallback: RKN account, wallet number, or phone
  return {
    kind: 'PHONE_OR_ACCOUNT',
    raw,
    phoneOrIdentifier: raw,
  };
}
