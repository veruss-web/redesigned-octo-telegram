/**
 * Real connectivity check of a LAN / WiFi printer through its print bridge (pure: fetch and timers are injected).
 *
 * Contract the bridge must honour:  GET {bridgeUrl}/status  ->  200 + JSON  {"online": true}   (printer reachable)
 *                                                                          {"online": false}  (bridge up, printer not answering)
 * with CORS enabled for this app's origin. Anything else is NOT "connected": a saved address alone proves nothing.
 */
export type ProbeState = 'connected' | 'disconnected' | 'unavailable';
export type ProbeResult = { state: ProbeState; detail: string | null; deviceName: string | null };

type ResponseLike = { ok: boolean; status: number; json(): Promise<unknown> };
export type ProbeDeps = {
  fetch: (url: string, init: { method: string; cache: string; credentials: string; mode: string; signal?: unknown }) => Promise<ResponseLike>;
  timeoutMs?: number;
};

export async function probeBridge(bridgeUrl: string, deps: ProbeDeps): Promise<ProbeResult> {
  const timeoutMs = deps.timeoutMs ?? 4000;
  const Controller = (globalThis as { AbortController?: new () => { signal: unknown; abort(): void } }).AbortController;
  const controller = Controller ? new Controller() : null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => {
      controller?.abort();
      resolve('timeout');
    }, timeoutMs);
  });
  try {
    const request = deps.fetch(`${bridgeUrl}/status`, { method: 'GET', cache: 'no-store', credentials: 'omit', mode: 'cors', signal: controller?.signal });
    const response = await Promise.race([request, timeout]);
    if (response === 'timeout') return { state: 'unavailable', detail: 'Print bridge tidak menjawab dalam waktu yang wajar.', deviceName: null };
    if (!response.ok) return { state: 'unavailable', detail: `Print bridge menjawab dengan status ${response.status}.`, deviceName: null };
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return { state: 'unavailable', detail: 'Jawaban print bridge bukan JSON yang valid.', deviceName: null };
    }
    const data = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const name = typeof data.name === 'string' && data.name.trim() ? data.name.trim().slice(0, 80) : null;
    if (data.online === true) return { state: 'connected', detail: null, deviceName: name };
    if (data.online === false) return { state: 'disconnected', detail: 'Print bridge aktif, tetapi printer tidak merespons.', deviceName: name };
    return { state: 'unavailable', detail: 'Jawaban print bridge tidak memuat status "online".', deviceName: null };
  } catch {
    return { state: 'unavailable', detail: 'Print bridge tidak dapat dijangkau. Periksa alamat, jaringan, dan izin CORS.', deviceName: null };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
