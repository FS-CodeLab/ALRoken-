import crypto from 'node:crypto';

export function buildIdempotencyKey(prefix = 'rukn-wd'): string {
  return `${prefix}-${crypto.randomUUID()}`;
}
