'use client';

import { useEffect, useState } from 'react';
import { Bluetooth, Cable, Info, Loader2, Network, RefreshCw, Unplug, Usb } from 'lucide-react';
import { usePrinterSnapshot } from '@/components/printer/use-printer';
import { browserPrinterSupport, getPrinterManager } from '@/lib/printer/browser';
import type { DeviceInfo } from '@/lib/printer/manager';
import { NETWORK_NOTE, type PrinterSupport } from '@/lib/printer/support';
import { STATE_LABEL, STATE_TONE, TRANSPORT_LABEL, type PrinterTransport } from '@/lib/printer/status';

const TRANSPORT_ICON = { bluetooth: Bluetooth, usb: Usb, network: Network } as const;

/**
 * Printer connection management: see the state, pick / connect a printer, disconnect, reconnect, check again.
 * It only deals with the CONNECTION. Nothing on this panel prints, and the till never waits for it.
 */
export function PrinterSettings() {
  const snapshot = usePrinterSnapshot();
  const [support, setSupport] = useState<PrinterSupport | null>(null);
  const [devices, setDevices] = useState<Partial<Record<PrinterTransport, DeviceInfo[]>>>({});
  const [bridge, setBridge] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const manager = getPrinterManager();

  useEffect(() => {
    setSupport(browserPrinterSupport());
  }, []);
  useEffect(() => {
    const url = manager?.getConfig()?.bridgeUrl;
    if (url) setBridge(url);
  }, [manager]);

  if (!manager || !support) return <div className="kh-printer kh-printer--loading"><Loader2 size={16} className="kh-spin" /> Memeriksa kemampuan perangkat…</div>;

  const config = manager.getConfig();
  const tone = STATE_TONE[snapshot.state];
  const connected = snapshot.state === 'connected';
  const working = snapshot.state === 'checking' || busy !== null;
  const checkedAt = snapshot.checkedAt ? new Date(snapshot.checkedAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : null;

  const run = async (key: string, task: () => Promise<unknown>) => {
    setBusy(key);
    setMessage('');
    try {
      await task();
    } finally {
      setBusy(null);
    }
  };
  const choose = (transport: PrinterTransport) =>
    run(`connect-${transport}`, async () => {
      const outcome = await manager.connect(transport, { networkUrl: bridge });
      if (!outcome.ok && !outcome.cancelled) setMessage(outcome.error);
    });
  const list = (transport: PrinterTransport) =>
    run(`list-${transport}`, async () => {
      const found = await manager.listDevices(transport);
      setDevices((prev) => ({ ...prev, [transport]: found }));
      if (!found.length) setMessage('Belum ada perangkat yang diizinkan untuk situs ini. Tekan "Pilih printer" untuk memilih perangkat baru.');
    });

  return (
    <div className="kh-printer">
      <section className={`kh-printer-status kh-printer-status--${tone}`} aria-live="polite">
        <span className="kh-dot" aria-hidden="true" />
        <div>
          <b>{STATE_LABEL[snapshot.state]}</b>
          <p>
            {snapshot.deviceName ? <>{snapshot.deviceName}{snapshot.transport && <> · {TRANSPORT_LABEL[snapshot.transport]}</>}</> : 'Belum ada printer yang dipilih.'}
            {snapshot.detail && <><br />{snapshot.detail}</>}
            {checkedAt && <><br /><small>Terakhir diperiksa {checkedAt}</small></>}
          </p>
        </div>
        <div className="kh-printer-actions">
          <button type="button" className="kh-btn" onClick={() => run('check', () => manager.check())} disabled={working}><RefreshCw size={15} className={snapshot.state === 'checking' ? 'kh-spin' : ''} />Periksa koneksi</button>
          {config && !connected && <button type="button" className="kh-btn kh-btn--primary" onClick={() => run('reconnect', () => manager.reconnect())} disabled={working}>Hubungkan ulang</button>}
          {connected && <button type="button" className="kh-btn" onClick={() => run('disconnect', () => manager.disconnect())} disabled={working}><Unplug size={15} />Putuskan</button>}
          {config && <button type="button" className="kh-btn kh-btn--ghost kh-btn--danger-text" onClick={() => run('forget', () => manager.forget())} disabled={working}>Lupakan printer</button>}
        </div>
      </section>

      {message && <p className="kh-warn" role="alert"><Info size={14} />{message}</p>}

      <div className="kh-transports">
        {(['bluetooth', 'usb', 'network'] as const).map((transport) => {
          const Icon = TRANSPORT_ICON[transport];
          const sup = support[transport];
          const known = devices[transport];
          return (
            <article key={transport} className={`kh-transport ${sup.supported ? '' : 'is-off'}`}>
              <header><span className="kh-transport-icon"><Icon size={18} /></span><b>{TRANSPORT_LABEL[transport]}</b>{!sup.supported && <i>Tidak tersedia</i>}</header>
              {!sup.supported && <p className="kh-hint">{sup.reason}</p>}
              {sup.supported && transport !== 'network' && (
                <>
                  <p className="kh-hint">{transport === 'bluetooth' ? 'Pilih printer Bluetooth dari daftar browser.' : 'Pilih printer yang tercolok lewat kabel USB.'}</p>
                  <div className="kh-transport-actions">
                    <button type="button" className="kh-btn kh-btn--primary" onClick={() => choose(transport)} disabled={working}>{busy === `connect-${transport}` ? <><Loader2 size={15} className="kh-spin" />Menghubungkan…</> : 'Pilih printer'}</button>
                    <button type="button" className="kh-btn" onClick={() => list(transport)} disabled={working}>Lihat perangkat tersedia</button>
                  </div>
                  {known && known.length > 0 && <ul className="kh-devices">{known.map((d) => <li key={d.id}><Cable size={14} />{d.name ?? d.id}</li>)}</ul>}
                </>
              )}
              {sup.supported && transport === 'network' && (
                <>
                  <p className="kh-hint">{NETWORK_NOTE}</p>
                  <label className="kh-field">Alamat print bridge
                    <input value={bridge} onChange={(e) => setBridge(e.target.value)} placeholder="https://192.168.1.50:9100" inputMode="url" autoComplete="off" spellCheck={false} />
                  </label>
                  <div className="kh-transport-actions">
                    <button type="button" className="kh-btn kh-btn--primary" onClick={() => choose('network')} disabled={working || !bridge.trim()}>{busy === 'connect-network' ? <><Loader2 size={15} className="kh-spin" />Memeriksa…</> : 'Hubungkan'}</button>
                  </div>
                </>
              )}
            </article>
          );
        })}
      </div>
      <p className="kh-footnote"><Info size={13} />Panel ini hanya memeriksa koneksi printer. Pembayaran tidak pernah menunggu printer, dan tidak ada proses cetak yang dijalankan.</p>
    </div>
  );
}
