import { createSignerClient } from './signer.client.ts';
import type { TronExternalSigner } from './signer.interface.ts';

let cached: TronExternalSigner | null = null;

export function getTronSigner(): TronExternalSigner {
  if (!cached) {
    cached = createSignerClient();
  }
  return cached;
}
