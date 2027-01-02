import type { ProviderAdapter } from './types';

const adapters = new Map<string, ProviderAdapter>();

export function registerProvider(adapter: ProviderAdapter, options?: { replace?: boolean }): void {
  const code = adapter.code.trim().toUpperCase();
  if (!code) {
    throw new Error('Provider code must not be empty');
  }
  if (adapters.has(code) && !options?.replace) {
    throw new Error(`Provider already registered: ${code}`);
  }
  adapters.set(code, adapter);
}

export function getProvider(code: string): ProviderAdapter {
  const normalized = code.trim().toUpperCase();
  const adapter = adapters.get(normalized);
  if (!adapter) {
    throw new Error(`Provider is not configured: ${normalized}`);
  }
  return adapter;
}

export function hasProvider(code: string): boolean {
  return adapters.has(code.trim().toUpperCase());
}

export function listProviderCodes(): string[] {
  return [...adapters.keys()];
}

export function unregisterProvider(code: string): boolean {
  return adapters.delete(code.trim().toUpperCase());
}

// Register only adapters implemented from a provider's official documentation
// (or explicitly isolated MockSandbox adapters strictly blocked from live settlement).
// Never register a fake adapter that claims live production transfers succeeded.
