import test from 'node:test';
import assert from 'node:assert/strict';
import { assertElectricityPaymentTransition, calculateElectricityBill, createAbuHasiraLedgerDraft, electricityPaymentIdempotencyKey } from '../src/lib/electricityBilling.ts';
const tariff = {
  tariffId: 'abu-hasira-standard', currency: 'ILS' as const, version: 'provider-approved-v1',
  fixedChargeMinor: 500,
  tiers: [{ upToKwh: 100, rateMinorPerKwh: 100 }, { upToKwh: null, rateMinorPerKwh: 125 }],
};
test('Abu Hasira bill quote calculates consumption and zero commission', () => {
  const quote = calculateElectricityBill({
    accountReference: 'MTR_10001', billReference: 'AH_2026_0001',
    reading: { previousKwh: 1250, currentKwh: 1400, readAt: '2026-12-31T08:00:00Z' },
    tariff, quotedAt: '2026-12-31T09:00:00Z',
  });
  assert.equal(quote.consumedKwh, 150);
  assert.equal(quote.energyAmountMinor, 16250);
  assert.equal(quote.totalAmountMinor, 16750);
  assert.equal(quote.commissionMinor, 0);
});
test('ledger draft debits customer and credits Abu Hasira equally', () => {
  const quote = calculateElectricityBill({
    accountReference: 'MTR_10001', billReference: 'AH_2026_0002',
    reading: { previousKwh: 0, currentKwh: 20, readAt: '2026-12-31T08:00:00Z' }, tariff,
  });
  const draft = createAbuHasiraLedgerDraft({ customerUid: 'customer-1', providerAccountId: 'abu-hasira-commercial', quote });
  assert.equal(draft.commissionMinor, 0);
  assert.equal(draft.entries[0].direction, 'DEBIT');
  assert.equal(draft.entries[1].direction, 'CREDIT');
  assert.equal(draft.entries[0].amountMinor, draft.entries[1].amountMinor);
});
test('invalid meter readings, incomplete tariffs and unsafe transitions are rejected', () => {
  assert.throws(() => calculateElectricityBill({
    accountReference: 'MTR_1', billReference: 'AH_1',
    reading: { previousKwh: 100, currentKwh: 90, readAt: '2026-12-31T08:00:00Z' }, tariff,
  }));
  assert.throws(() => calculateElectricityBill({
    accountReference: 'MTR_10001', billReference: 'AH_2026_0003',
    reading: { previousKwh: 0, currentKwh: 20, readAt: '2026-12-31T08:00:00Z' }, tariff: { ...tariff, tiers: [] },
  }));
  assert.throws(() => assertElectricityPaymentTransition('PAID', 'PROCESSING'));
  assert.doesNotThrow(() => assertElectricityPaymentTransition('PROCESSING', 'PAID'));
});
test('idempotency key is stable and provider scoped', () => {
  assert.equal(electricityPaymentIdempotencyKey('AH_2026_0001'), 'electricity:abu_hasira:AH_2026_0001');
  assert.throws(() => electricityPaymentIdempotencyKey('bad'));
});
