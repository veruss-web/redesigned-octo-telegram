/**
 * Idempotency keys for requests that create money or stock effects (checkout, confirming a customer order).
 * Pure + injectable so it can be unit-tested (tests/idempotency.test.mjs).
 *
 * The server (public.create_sale / public.place_customer_order) refuses to create a second order for the same key. The client's job is to
 * reuse ONE key for every attempt of the same action:
 *   - double tap / re-render while the request is in flight  -> same key, the server returns the first order;
 *   - a network error (no answer, the order may or may not exist) -> keep the key, the retry replays safely;
 *   - success, or a definitive server answer (the transaction rolled back) -> release the key, the next action gets a new one.
 */

const hex = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('');

/** RFC 4122 v4 UUID. Uses crypto.randomUUID when the browser has it; the fallback is only for old browsers / insecure origins. */
export function newRequestId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string; getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  if (c?.getRandomValues) {
    const b = c.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${'89ab'[Math.floor(Math.random() * 4)]}${hex(3)}-${hex(12)}`;
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** True when the failure means "no answer from the server" (the request may have been executed). */
export function isNetworkError(error: unknown): boolean {
  const e = error as { message?: unknown; name?: unknown } | null | undefined;
  const text = `${String(e?.name ?? '')} ${String(e?.message ?? error ?? '')}`.toLowerCase();
  return /failed to fetch|networkerror|network request failed|load failed|timeout|timed out|aborterror|fetch failed|econn|offline/.test(text);
}

export type KeyStore = {
  /** The key for this action; the same value until release() is called. */
  get(scope: string): string;
  release(scope: string): void;
  peek(scope: string): string | null;
};

export function createKeyStore(generate: () => string = newRequestId): KeyStore {
  const keys = new Map<string, string>();
  return {
    get(scope) {
      let key = keys.get(scope);
      if (!key) {
        key = generate();
        keys.set(scope, key);
      }
      return key;
    },
    release(scope) {
      keys.delete(scope);
    },
    peek(scope) {
      return keys.get(scope) ?? null;
    },
  };
}
