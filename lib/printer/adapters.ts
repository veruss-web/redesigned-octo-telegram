/**
 * Browser adapters for printer *connection status* (Web Bluetooth, Web USB, print bridge over HTTP).
 * Browser-only code: it is not unit-tested (no hardware in CI); the logic that decides what to show lives in manager.ts / status.ts,
 * which are tested with fake adapters.
 *
 * Nothing here sends a single byte to a printer. "connected" means:
 *   Bluetooth : the GATT server connect() resolved and gatt.connected is true
 *   USB       : the device is in navigator.usb.getDevices() AND device.opened is true
 *   Network   : the print bridge answered GET /status with {"online": true}
 * Anything else is reported as disconnected / unavailable.
 *
 * TypeScript ships no types for Web Bluetooth / Web USB, so the few members used are declared here.
 */
import type { AdapterResult, DeviceInfo, PrinterAdapter } from '@/lib/printer/manager';
import { probeBridge } from '@/lib/printer/probe';

const withTimeout = <T,>(promise: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(Object.assign(new Error('timeout'), { name: 'TimeoutError' })), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });

const errName = (error: unknown): string => String((error as { name?: unknown } | null)?.name ?? '');

/* ───────────────────────── Bluetooth ───────────────────────── */

type GattLike = { connected: boolean; connect(): Promise<unknown>; disconnect(): void };
type BluetoothDeviceLike = {
  id: string;
  name?: string | null;
  gatt?: GattLike;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
};
export type BluetoothApi = {
  requestDevice(options: unknown): Promise<BluetoothDeviceLike>;
  getDevices?: () => Promise<BluetoothDeviceLike[]>;
};

/** Services common thermal printers expose. Listed so the browser lets a later feature talk to the device; status only needs the link. */
const BLUETOOTH_SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
];

export function createBluetoothAdapter(env: { api: BluetoothApi | undefined; secure: boolean }): PrinterAdapter {
  const known = new Map<string, BluetoothDeviceLike>();
  let current: BluetoothDeviceLike | null = null;
  const handlers = new Set<(event: 'lost' | 'back') => void>();
  const onLost = () => handlers.forEach((h) => h('lost'));
  const info = (d: BluetoothDeviceLike): DeviceInfo => ({ id: d.id, name: d.name?.trim() || 'Printer Bluetooth' });

  return {
    transport: 'bluetooth',
    supported: () => !!env.api && env.secure,
    async list() {
      const devices: BluetoothDeviceLike[] = [];
      try {
        devices.push(...((await env.api?.getDevices?.()) ?? []));
      } catch {
        /* getDevices is behind a flag in some browsers: fall back to what this page already knows */
      }
      for (const d of devices) known.set(d.id, d);
      return [...known.values()].map(info);
    },
    async request() {
      if (!env.api) throw Object.assign(new Error('unsupported'), { name: 'NotSupportedError' });
      const device = await env.api.requestDevice({ acceptAllDevices: true, optionalServices: BLUETOOTH_SERVICES });
      known.set(device.id, device);
      return info(device);
    },
    async connect(device): Promise<AdapterResult> {
      const target = known.get(device.id);
      if (!target?.gatt) return { state: 'disconnected', detail: 'Perangkat tidak ditemukan. Pilih printer lagi dari daftar Bluetooth.' };
      current?.removeEventListener('gattserverdisconnected', onLost);
      current = target;
      try {
        await withTimeout(target.gatt.connect(), 12000);
      } catch (error) {
        const name = errName(error);
        if (name === 'SecurityError' || name === 'NotAllowedError') return { state: 'unavailable', detail: 'Izin Bluetooth ditolak. Izinkan Bluetooth untuk situs ini di pengaturan browser.' };
        return { state: 'disconnected', detail: 'Printer tidak dapat dijangkau. Pastikan printer menyala dan berada dalam jangkauan.' };
      }
      if (!target.gatt.connected) return { state: 'disconnected', detail: 'Printer tidak merespons koneksi Bluetooth.' };
      target.addEventListener('gattserverdisconnected', onLost);
      return { state: 'connected', deviceName: info(target).name };
    },
    async check(): Promise<AdapterResult> {
      if (!current) return { state: 'disconnected', detail: 'Belum ada printer Bluetooth yang tersambung pada sesi ini.' };
      return current.gatt?.connected ? { state: 'connected' } : { state: 'disconnected', detail: 'Koneksi Bluetooth ke printer terputus.' };
    },
    async disconnect() {
      current?.removeEventListener('gattserverdisconnected', onLost);
      try {
        current?.gatt?.disconnect();
      } catch {
        /* already gone */
      }
    },
    watch(handler) {
      handlers.add(handler);
      return () => void handlers.delete(handler);
    },
  };
}

/* ───────────────────────── USB ───────────────────────── */

type UsbDeviceLike = {
  vendorId: number;
  productId: number;
  serialNumber?: string | null;
  productName?: string | null;
  manufacturerName?: string | null;
  opened: boolean;
  open(): Promise<void>;
  close(): Promise<void>;
};
export type UsbApi = {
  getDevices(): Promise<UsbDeviceLike[]>;
  requestDevice(options: { filters: unknown[] }): Promise<UsbDeviceLike>;
  addEventListener(type: string, listener: (event: { device: UsbDeviceLike }) => void): void;
  removeEventListener(type: string, listener: (event: { device: UsbDeviceLike }) => void): void;
};

const hex4 = (n: number) => n.toString(16).padStart(4, '0');

export function createUsbAdapter(env: { api: UsbApi | undefined; secure: boolean }): PrinterAdapter {
  let currentInfo: DeviceInfo | null = null;
  const info = (d: UsbDeviceLike): DeviceInfo => ({
    id: `${hex4(d.vendorId)}:${hex4(d.productId)}:${d.serialNumber ?? ''}`,
    name: d.productName?.trim() || [d.manufacturerName, `USB ${hex4(d.vendorId)}:${hex4(d.productId)}`].filter(Boolean).join(' '),
    usb: { vendorId: d.vendorId, productId: d.productId, serial: d.serialNumber ?? null },
  });
  const same = (d: UsbDeviceLike, i: DeviceInfo | null) =>
    !!i?.usb && d.vendorId === i.usb.vendorId && d.productId === i.usb.productId && (i.usb.serial ? (d.serialNumber ?? null) === i.usb.serial : true);
  const find = async (i: DeviceInfo | null) => (env.api && i ? (await env.api.getDevices()).find((d) => same(d, i)) ?? null : null);

  return {
    transport: 'usb',
    supported: () => !!env.api && env.secure,
    async list() {
      try {
        return ((await env.api?.getDevices()) ?? []).map(info);
      } catch {
        return [];
      }
    },
    async request() {
      if (!env.api) throw Object.assign(new Error('unsupported'), { name: 'NotSupportedError' });
      return info(await env.api.requestDevice({ filters: [] }));
    },
    async connect(device): Promise<AdapterResult> {
      currentInfo = device;
      let dev: UsbDeviceLike | null = null;
      try {
        dev = await find(device);
        if (!dev) return { state: 'disconnected', detail: 'Perangkat USB tidak terdeteksi. Colok ulang kabelnya lalu coba lagi.' };
        if (!dev.opened) await dev.open();
      } catch (error) {
        return errName(error) === 'SecurityError'
          ? { state: 'unavailable', detail: 'Perangkat USB tidak dapat dibuka: sedang dipakai aplikasi lain atau tidak diizinkan.' }
          : { state: 'disconnected', detail: 'Gagal membuka perangkat USB.' };
      }
      return dev.opened ? { state: 'connected', deviceName: info(dev).name } : { state: 'disconnected', detail: 'Perangkat USB tidak mau dibuka.' };
    },
    async check(): Promise<AdapterResult> {
      if (!currentInfo) return { state: 'disconnected', detail: 'Belum ada printer USB yang tersambung pada sesi ini.' };
      try {
        const dev = await find(currentInfo);
        if (!dev) return { state: 'disconnected', detail: 'Perangkat USB tidak terdeteksi.' };
        return dev.opened ? { state: 'connected' } : { state: 'disconnected', detail: 'Perangkat USB terdeteksi tetapi belum dibuka.' };
      } catch {
        return { state: 'unavailable', detail: 'Daftar perangkat USB tidak dapat dibaca.' };
      }
    },
    async disconnect() {
      try {
        await (await find(currentInfo))?.close();
      } catch {
        /* already closed */
      }
    },
    watch(handler) {
      if (!env.api) return () => undefined;
      const api = env.api;
      const onDisconnect = (e: { device: UsbDeviceLike }) => {
        if (same(e.device, currentInfo)) handler('lost');
      };
      const onConnect = (e: { device: UsbDeviceLike }) => {
        if (same(e.device, currentInfo)) handler('back');
      };
      api.addEventListener('disconnect', onDisconnect);
      api.addEventListener('connect', onConnect);
      return () => {
        api.removeEventListener('disconnect', onDisconnect);
        api.removeEventListener('connect', onConnect);
      };
    },
  };
}

/* ───────────────────────── Network (print bridge) ───────────────────────── */

export function createNetworkAdapter(): PrinterAdapter {
  let target: string | null = null;
  const probe = async (): Promise<AdapterResult> => {
    if (!target) return { state: 'disconnected', detail: 'Alamat print bridge belum diatur.' };
    const result = await probeBridge(target, { fetch: (url, init) => fetch(url, init as RequestInit) });
    return { state: result.state, detail: result.detail, deviceName: result.deviceName };
  };
  return {
    transport: 'network',
    supported: () => typeof fetch === 'function',
    async list() {
      return [];
    },
    async request(): Promise<DeviceInfo> {
      throw Object.assign(new Error('Alamat print bridge diisi manual'), { name: 'NotSupportedError' });
    },
    async connect(device) {
      target = device.id;
      return probe();
    },
    check: probe,
    async disconnect() {
      target = null;
    },
    // A print bridge pushes nothing: only the periodic check notices a change.
    watch: () => () => undefined,
  };
}
