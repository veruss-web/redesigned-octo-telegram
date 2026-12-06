/**
 * Wires the printer manager to the real browser: real adapters, localStorage for the (non-sensitive) config.
 * One manager per page; it is created on first use in the browser and never on the server.
 */
import { createBluetoothAdapter, createNetworkAdapter, createUsbAdapter, type BluetoothApi, type UsbApi } from '@/lib/printer/adapters';
import { STORAGE_KEY } from '@/lib/printer/config';
import { createPrinterManager, type PrinterManager } from '@/lib/printer/manager';
import { detectSupport, type PrinterSupport } from '@/lib/printer/support';

type NavigatorWithDevices = Navigator & { bluetooth?: BluetoothApi; usb?: UsbApi };

let instance: PrinterManager | null = null;

const storage = {
  read(): string | null {
    try {
      return window.localStorage.getItem(STORAGE_KEY);
    } catch {
      return null;
    }
  },
  write(value: string) {
    try {
      window.localStorage.setItem(STORAGE_KEY, value);
    } catch {
      /* private mode / storage full: the printer simply is not remembered */
    }
  },
  remove() {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* nothing to remove */
    }
  },
};

export function getPrinterManager(): PrinterManager | null {
  if (typeof window === 'undefined') return null;
  if (!instance) {
    const nav = navigator as NavigatorWithDevices;
    const secure = window.isSecureContext;
    instance = createPrinterManager({
      adapters: {
        bluetooth: createBluetoothAdapter({ api: nav.bluetooth, secure }),
        usb: createUsbAdapter({ api: nav.usb, secure }),
        network: createNetworkAdapter(),
      },
      storage,
      pageProtocol: () => window.location.protocol,
    });
  }
  return instance;
}

/** What this browser can do, for the settings panel (shown honestly, including why something is not available). */
export function browserPrinterSupport(): PrinterSupport {
  if (typeof window === 'undefined') {
    return { bluetooth: { supported: false, reason: null }, usb: { supported: false, reason: null }, network: { supported: true, reason: null } };
  }
  const nav = navigator as NavigatorWithDevices;
  return detectSupport({ bluetooth: nav.bluetooth, usb: nav.usb, isSecureContext: window.isSecureContext, userAgent: navigator.userAgent });
}
