/**
 * Printer connection manager (framework-free: adapters, storage and timers are injected, so it is unit-tested with fake devices).
 *
 * Responsibilities
 *  - keep ONE truthful PrinterSnapshot; "connected" only ever follows a real check done by an adapter;
 *  - remember the chosen printer (non-sensitive config only) and restore it on the next launch;
 *  - react to the link dropping (events from the browser, or a failed periodic check) and retry a few times with growing delays;
 *  - emit a notice only when the state really changed (see noticeFor), never on every poll.
 *
 * It never prints, never blocks anything, and never throws into the cashier's flow: every public method resolves.
 */
import { parseStoredConfig, normalizeBridgeUrl, bridgeProblem, serializeConfig, type PrinterConfig } from '@/lib/printer/config';
import {
  createNotifier,
  initialSnapshot,
  TRANSPORT_LABEL,
  type PrinterNotice,
  type PrinterSnapshot,
  type PrinterState,
  type PrinterTransport,
} from '@/lib/printer/status';

export type DeviceInfo = {
  /** Bluetooth: device id. Network: the bridge address. USB: "vendor:product[:serial]". */
  id: string;
  name: string | null;
  usb?: { vendorId: number; productId: number; serial: string | null };
};

export type AdapterResult = { state: 'connected' | 'disconnected' | 'unavailable'; detail?: string | null; deviceName?: string | null };

export interface PrinterAdapter {
  readonly transport: PrinterTransport;
  /** Does this browser expose the API at all (on this origin)? */
  supported(): boolean;
  /** Devices the browser already authorized for this site; resolves [] when it cannot say. */
  list(): Promise<DeviceInfo[]>;
  /** Opens the browser's device chooser (needs a user gesture). Rejects with name "NotFoundError" when the person cancels. */
  request(): Promise<DeviceInfo>;
  /** Tries to bring the link up and reports what is true afterwards. Never throws. */
  connect(device: DeviceInfo): Promise<AdapterResult>;
  /** Looks at the link right now and reports what is true. Never throws. */
  check(): Promise<AdapterResult>;
  disconnect(): Promise<void>;
  /** The browser tells us the link dropped / came back. Returns an unsubscribe function. */
  watch(handler: (event: 'lost' | 'back') => void): () => void;
}

export type ManagerDeps = {
  adapters: Partial<Record<PrinterTransport, PrinterAdapter>>;
  storage: { read(): string | null; write(value: string): void; remove(): void };
  now?: () => number;
  schedule?: (fn: () => void, ms: number) => () => void;
  /** Interval of the background check while connected. */
  pollMs?: number;
  /** Delays of the automatic reconnection attempts after a lost link. */
  retryDelaysMs?: number[];
  pageProtocol?: () => string | undefined;
  minNoticeGapMs?: number;
};

export type ConnectOutcome = { ok: true } | { ok: false; error: string; cancelled?: boolean };

const defaultSchedule = (fn: () => void, ms: number) => {
  const id = setTimeout(fn, ms);
  return () => clearTimeout(id);
};

export function createPrinterManager(deps: ManagerDeps) {
  const now = deps.now ?? (() => Date.now());
  const schedule = deps.schedule ?? defaultSchedule;
  const pollMs = deps.pollMs ?? 20000;
  const retryDelays = deps.retryDelaysMs ?? [3000, 10000, 30000];
  const notifier = createNotifier({ minGapMs: deps.minNoticeGapMs, now });

  let snapshot: PrinterSnapshot = initialSnapshot();
  let config: PrinterConfig | null = null;
  let first = true; // nothing has been decided since launch
  let manuallyOff = false;
  let epoch = 0; // bumped by every user action; older async results are ignored
  let cancelPoll: (() => void) | null = null;
  let cancelRetry: (() => void) | null = null;
  let unwatch: (() => void) | null = null;
  const snapshotListeners = new Set<() => void>();
  const noticeListeners = new Set<(notice: PrinterNotice) => void>();

  const adapterOf = (transport: PrinterTransport | null | undefined) => (transport ? deps.adapters[transport] ?? null : null);

  /** The single place where state changes, so snapshot and notice can never disagree. */
  function update(patch: Partial<PrinterSnapshot>, ctx: { userInitiated: boolean }) {
    const prev = first ? null : snapshot.state;
    const next: PrinterSnapshot = { ...snapshot, ...patch };
    const changed = (Object.keys(next) as (keyof PrinterSnapshot)[]).some((k) => next[k] !== snapshot[k]);
    snapshot = next;
    if (patch.state !== undefined) {
      first = false;
      const notice = notifier.consider(prev, snapshot.state, ctx);
      if (notice) noticeListeners.forEach((l) => l(notice));
    }
    if (changed) snapshotListeners.forEach((l) => l());
  }

  const settle = (result: AdapterResult, ctx: { userInitiated: boolean }, extra: Partial<PrinterSnapshot> = {}) =>
    update(
      {
        state: result.state,
        detail: result.detail ?? null,
        deviceName: result.deviceName ?? snapshot.deviceName,
        checkedAt: now(),
        reconnecting: false,
        ...extra,
      },
      ctx,
    );

  /** A check the person asked for always gets an answer, even when the state did not change (for example "still not configured"). */
  function announce() {
    const notice = notifier.consider(null, snapshot.state, { userInitiated: true });
    if (notice) noticeListeners.forEach((l) => l(notice));
  }

  function stopTimers() {
    cancelPoll?.();
    cancelRetry?.();
    cancelPoll = cancelRetry = null;
  }

  function startWatching() {
    unwatch?.();
    unwatch = null;
    const adapter = adapterOf(config?.transport);
    if (!adapter) return;
    unwatch = adapter.watch((event) => {
      if (manuallyOff) return;
      if (event === 'lost' && snapshot.state === 'connected') {
        update({ state: 'disconnected', detail: 'Koneksi ke printer terputus.', checkedAt: now() }, { userInitiated: false });
        beginRetries();
      } else if (event === 'back' && snapshot.state !== 'connected' && snapshot.state !== 'checking') {
        void restore({ userInitiated: false });
      }
    });
  }

  function startPolling() {
    cancelPoll?.();
    cancelPoll = null;
    if (!config || manuallyOff) return;
    const tick = () => {
      cancelPoll = schedule(async () => {
        if (!config || manuallyOff || snapshot.state !== 'connected') return;
        const mine = epoch;
        const result = await adapterOf(config.transport)?.check();
        if (mine !== epoch || !result) return;
        if (result.state === 'connected') {
          update({ checkedAt: now() }, { userInitiated: false });
          tick();
        } else {
          update({ state: result.state, detail: result.detail ?? 'Koneksi ke printer terputus.', checkedAt: now() }, { userInitiated: false });
          beginRetries();
        }
      }, pollMs);
    };
    tick();
  }

  function beginRetries() {
    cancelPoll?.();
    cancelPoll = null;
    cancelRetry?.();
    cancelRetry = null;
    if (!config || manuallyOff) return;
    const mine = epoch;
    const attempt = (index: number) => {
      if (index >= retryDelays.length) {
        update({ reconnecting: false, detail: 'Tidak dapat terhubung kembali. Periksa printer lalu tekan Hubungkan ulang.' }, { userInitiated: false });
        return;
      }
      update({ reconnecting: true, detail: `Mencoba menghubungkan kembali (${index + 1}/${retryDelays.length})…` }, { userInitiated: false });
      cancelRetry = schedule(async () => {
        if (mine !== epoch || manuallyOff) return;
        const ok = await restore({ userInitiated: false, keepReconnecting: true });
        if (mine !== epoch) return;
        if (!ok) attempt(index + 1);
      }, retryDelays[index]);
    };
    attempt(0);
  }

  /** Re-acquires the saved printer and checks the link for real. Returns true when connected. */
  async function restore(ctx: { userInitiated: boolean; keepReconnecting?: boolean }): Promise<boolean> {
    if (!config) {
      update({ state: 'unconfigured', transport: null, deviceName: null, detail: null, reconnecting: false, checkedAt: now() }, ctx);
      return false;
    }
    const cfg = config;
    const adapter = adapterOf(cfg.transport);
    const label = TRANSPORT_LABEL[cfg.transport];
    if (!adapter || !adapter.supported()) {
      update({ state: 'unsupported', transport: cfg.transport, deviceName: cfg.deviceName, detail: `Perangkat ini tidak mendukung koneksi ${label}.`, reconnecting: false, checkedAt: now() }, ctx);
      return false;
    }
    const mine = epoch;
    // "Checking" is shown for the first check after launch and for anything the person asked for. Background retries stay on their
    // settled state, otherwise every retry would bounce disconnected -> checking -> disconnected and repeat the same notice.
    if (ctx.userInitiated || first) update({ state: 'checking', transport: cfg.transport, deviceName: cfg.deviceName, detail: null }, ctx);

    let device: DeviceInfo | null = null;
    if (cfg.transport === 'network') {
      device = { id: cfg.bridgeUrl ?? '', name: cfg.deviceName };
    } else {
      const known = await adapter.list().catch(() => [] as DeviceInfo[]);
      device = known.find((d) => (cfg.transport === 'bluetooth' ? d.id === cfg.deviceId : sameUsb(d, cfg))) ?? null;
    }
    if (mine !== epoch) return false;
    if (!device) {
      settle(
        { state: 'disconnected', detail: 'Perangkat belum tersambung kembali. Pilih perangkat lagi atau tekan Hubungkan.' },
        ctx,
        { transport: cfg.transport, deviceName: cfg.deviceName, reconnecting: ctx.keepReconnecting ? snapshot.reconnecting : false },
      );
      return false;
    }
    const result = await adapter.connect(device);
    if (mine !== epoch) return false;
    settle(result, ctx, { transport: cfg.transport, deviceName: result.deviceName ?? cfg.deviceName, reconnecting: false });
    if (result.state === 'connected') {
      cancelRetry?.();
      cancelRetry = null;
      startWatching();
      startPolling();
      return true;
    }
    return false;
  }

  const sameUsb = (d: DeviceInfo, cfg: PrinterConfig) =>
    !!d.usb && !!cfg.usb && d.usb.vendorId === cfg.usb.vendorId && d.usb.productId === cfg.usb.productId && (cfg.usb.serial ? d.usb.serial === cfg.usb.serial : true);

  const save = (next: PrinterConfig) => {
    config = next;
    deps.storage.write(serializeConfig(next));
  };

  return {
    getSnapshot: () => snapshot,
    getConfig: () => config,
    subscribe(listener: () => void) {
      snapshotListeners.add(listener);
      return () => void snapshotListeners.delete(listener);
    },
    onNotice(listener: (notice: PrinterNotice) => void) {
      noticeListeners.add(listener);
      return () => void noticeListeners.delete(listener);
    },

    /** Call once on launch: restores the saved printer and checks it for real. Resolves in every case. */
    async init(): Promise<void> {
      config = parseStoredConfig(deps.storage.read());
      manuallyOff = false;
      epoch += 1;
      if (!config) {
        update({ state: 'unconfigured', transport: null, deviceName: null, detail: null, reconnecting: false, checkedAt: now() }, { userInitiated: false });
        return;
      }
      const ok = await restore({ userInitiated: false });
      if (!ok && snapshot.state === 'disconnected' && config) startWatching();
    },

    /** Lists devices the browser already authorized (no prompt). */
    async listDevices(transport: PrinterTransport): Promise<DeviceInfo[]> {
      const adapter = adapterOf(transport);
      if (!adapter || !adapter.supported()) return [];
      return adapter.list().catch(() => []);
    },

    /**
     * Connects a printer. Bluetooth / USB open the browser chooser (must be called from a click). For a print bridge pass `networkUrl`.
     */
    async connect(transport: PrinterTransport, options: { networkUrl?: string } = {}): Promise<ConnectOutcome> {
      const adapter = adapterOf(transport);
      const ctx = { userInitiated: true };
      if (!adapter || !adapter.supported()) {
        update({ state: 'unsupported', transport, detail: `Perangkat ini tidak mendukung koneksi ${TRANSPORT_LABEL[transport]}.`, reconnecting: false, checkedAt: now() }, ctx);
        return { ok: false, error: `Perangkat ini tidak mendukung koneksi ${TRANSPORT_LABEL[transport]}.` };
      }
      let device: DeviceInfo;
      if (transport === 'network') {
        const url = normalizeBridgeUrl(options.networkUrl);
        if (!url.ok) return { ok: false, error: url.error };
        const problem = bridgeProblem(url.url, deps.pageProtocol?.());
        if (problem) return { ok: false, error: problem };
        device = { id: url.url, name: new URL(url.url).host };
      } else {
        try {
          device = await adapter.request();
        } catch (error) {
          if ((error as { name?: string } | null)?.name === 'NotFoundError') return { ok: false, error: 'Tidak ada perangkat yang dipilih.', cancelled: true };
          update({ state: 'unavailable', transport, detail: 'Daftar perangkat tidak dapat dibuka. Periksa izin dan koneksi perangkat.', reconnecting: false, checkedAt: now() }, ctx);
          return { ok: false, error: 'Daftar perangkat tidak dapat dibuka. Periksa izin dan koneksi perangkat.' };
        }
      }
      epoch += 1;
      const mine = epoch;
      manuallyOff = false;
      stopTimers();
      update({ state: 'checking', transport, deviceName: device.name, detail: null, reconnecting: false }, ctx);
      const result = await adapter.connect(device);
      if (mine !== epoch) return { ok: false, error: 'Dibatalkan.' };
      save({
        transport,
        deviceName: result.deviceName ?? device.name,
        deviceId: transport === 'bluetooth' ? device.id : null,
        usb: transport === 'usb' ? device.usb ?? null : null,
        bridgeUrl: transport === 'network' ? device.id : null,
      });
      settle(result, ctx, { transport, deviceName: result.deviceName ?? device.name });
      startWatching();
      if (result.state === 'connected') {
        startPolling();
        return { ok: true };
      }
      return { ok: false, error: result.detail ?? 'Printer belum terhubung.' };
    },

    /** Tries the saved printer again (the "Hubungkan ulang" button). */
    async reconnect(): Promise<void> {
      epoch += 1;
      manuallyOff = false;
      stopTimers();
      await restore({ userInitiated: true });
    },

    /** A real check of the link, on request ("Periksa koneksi"). */
    async check(): Promise<void> {
      const ctx = { userInitiated: true };
      if (!config) {
        const before = snapshot.state;
        update({ state: 'unconfigured', transport: null, deviceName: null, detail: null, reconnecting: false, checkedAt: now() }, ctx);
        if (snapshot.state === before) announce();
        return;
      }
      const adapter = adapterOf(config.transport);
      if (!adapter || !adapter.supported()) {
        const before = snapshot.state;
        update({ state: 'unsupported', detail: `Perangkat ini tidak mendukung koneksi ${TRANSPORT_LABEL[config.transport]}.`, checkedAt: now() }, ctx);
        if (snapshot.state === before) announce();
        return;
      }
      epoch += 1;
      const mine = epoch;
      stopTimers();
      update({ state: 'checking', detail: null }, ctx);
      const result = await adapter.check();
      if (mine !== epoch) return;
      settle(result, ctx);
      if (result.state === 'connected' && !manuallyOff) {
        startWatching();
        startPolling();
      } else if (!manuallyOff) {
        beginRetries();
      }
    },

    /** Drops the link but keeps the printer saved; it stays disconnected until "Hubungkan ulang". */
    async disconnect(): Promise<void> {
      epoch += 1;
      manuallyOff = true;
      stopTimers();
      unwatch?.();
      unwatch = null;
      const adapter = adapterOf(config?.transport);
      await adapter?.disconnect().catch(() => undefined);
      if (!config) return;
      update({ state: 'disconnected', detail: 'Koneksi diputus. Tekan Hubungkan ulang untuk menyambung kembali.', reconnecting: false, checkedAt: now() }, { userInitiated: true });
    },

    /** Drops the link AND forgets the saved printer. */
    async forget(): Promise<void> {
      epoch += 1;
      manuallyOff = false;
      stopTimers();
      unwatch?.();
      unwatch = null;
      const adapter = adapterOf(config?.transport);
      await adapter?.disconnect().catch(() => undefined);
      config = null;
      deps.storage.remove();
      update({ state: 'unconfigured', transport: null, deviceName: null, detail: null, reconnecting: false, checkedAt: now() }, { userInitiated: true });
    },

    destroy() {
      epoch += 1;
      stopTimers();
      unwatch?.();
      unwatch = null;
      snapshotListeners.clear();
      noticeListeners.clear();
    },
  };
}

export type PrinterManager = ReturnType<typeof createPrinterManager>;
export type { PrinterState };
