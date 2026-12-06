import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers.mjs';

const St = load('lib/printer/status');
const Su = load('lib/printer/support');
const Cf = load('lib/printer/config');
const Pr = load('lib/printer/probe');
const Mg = load('lib/printer/manager');

/* ───────────── status & notifications ───────────── */

test('the six states have the labels of the brief and a tone', () => {
  assert.equal(St.STATE_LABEL.connected, 'Printer terhubung');
  assert.equal(St.STATE_LABEL.disconnected, 'Printer terputus');
  assert.equal(St.STATE_LABEL.unconfigured, 'Printer belum dikonfigurasi');
  assert.equal(St.STATE_LABEL.checking, 'Memeriksa koneksi');
  assert.equal(St.STATE_LABEL.unavailable, 'Koneksi tidak tersedia');
  assert.equal(St.STATE_LABEL.unsupported, 'Perangkat tidak didukung');
  for (const state of Object.keys(St.STATE_LABEL)) assert.ok(St.STATE_TONE[state]);
});

test('notification texts are exactly the ones in the brief', () => {
  assert.equal(St.NOTICE_TEXT.connected, 'Printer berhasil terhubung.');
  assert.equal(St.NOTICE_TEXT.disconnected, 'Koneksi printer terputus.');
  assert.equal(St.NOTICE_TEXT.checking, 'Memeriksa koneksi printer...');
  assert.equal(St.NOTICE_TEXT.unconfigured, 'Printer belum dikonfigurasi.');
});

test('a notice appears only when the state really changes', () => {
  assert.equal(St.noticeFor('connected', 'connected', { userInitiated: false }), null);
  assert.equal(St.noticeFor('disconnected', 'disconnected', { userInitiated: true }), null);
  assert.deepEqual(St.noticeFor('disconnected', 'connected', { userInitiated: false }), { text: 'Printer berhasil terhubung.', tone: 'success' });
  assert.deepEqual(St.noticeFor('connected', 'disconnected', { userInitiated: false }), { text: 'Koneksi printer terputus.', tone: 'danger' });
});

test('"Memeriksa koneksi" is announced only when the person asked for the check', () => {
  assert.equal(St.noticeFor('connected', 'checking', { userInitiated: false }), null);
  assert.deepEqual(St.noticeFor('connected', 'checking', { userInitiated: true }), { text: 'Memeriksa koneksi printer...', tone: 'info' });
});

test('on launch only connected / disconnected speak; "not configured" stays quiet unless asked', () => {
  assert.equal(St.noticeFor(null, 'unconfigured', { userInitiated: false }), null);
  assert.equal(St.noticeFor(null, 'unavailable', { userInitiated: false }), null);
  assert.equal(St.noticeFor(null, 'unsupported', { userInitiated: false }), null);
  assert.ok(St.noticeFor(null, 'connected', { userInitiated: false }));
  assert.ok(St.noticeFor(null, 'disconnected', { userInitiated: false }));
  assert.equal(St.noticeFor(null, 'unconfigured', { userInitiated: true }).text, 'Printer belum dikonfigurasi.');
  assert.equal(St.noticeFor('connected', 'unconfigured', { userInitiated: false }).text, 'Printer belum dikonfigurasi.');
});

test('the notifier suppresses the same toast inside the anti-flap window but not a different one', () => {
  let t = 0;
  const n = St.createNotifier({ minGapMs: 4000, now: () => t });
  assert.ok(n.consider('connected', 'disconnected', { userInitiated: false }));
  t = 1000;
  assert.equal(n.consider('connected', 'disconnected', { userInitiated: false }), null, 'bouncing link: no second toast');
  assert.ok(n.consider('disconnected', 'connected', { userInitiated: false }), 'a different message is not suppressed');
  t = 9000;
  assert.ok(n.consider('connected', 'disconnected', { userInitiated: false }), 'after the window it may show again');
});

/* ───────────── browser support ───────────── */

test('support is decided by what the browser exposes, with an actionable reason when it does not', () => {
  const none = Su.detectSupport({ isSecureContext: true, userAgent: 'Mozilla/5.0 (Windows) Firefox/120' });
  assert.equal(none.bluetooth.supported, false);
  assert.match(none.bluetooth.reason, /Chrome atau Edge/);
  assert.equal(none.usb.supported, false);
  assert.equal(none.network.supported, true);
  const chrome = Su.detectSupport({ bluetooth: {}, usb: {}, isSecureContext: true });
  assert.equal(chrome.bluetooth.supported, true);
  assert.equal(chrome.usb.supported, true);
  assert.equal(chrome.bluetooth.reason, null);
});

test('iPhone / iPad are told plainly that Bluetooth and USB are not available', () => {
  const ios = Su.detectSupport({ isSecureContext: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari' });
  assert.match(ios.bluetooth.reason, /iPhone\/iPad/);
  assert.match(ios.usb.reason, /iPhone\/iPad/);
});

test('an insecure page (plain http) cannot use Bluetooth or USB even if the API exists', () => {
  const insecure = Su.detectSupport({ bluetooth: {}, usb: {}, isSecureContext: false });
  assert.equal(insecure.bluetooth.supported, false);
  assert.match(insecure.bluetooth.reason, /HTTPS/);
  assert.equal(insecure.usb.supported, false);
});

test('the LAN / WiFi limitation is stated honestly', () => {
  assert.match(Su.NETWORK_NOTE, /tidak dapat terhubung langsung/);
  assert.match(Su.NETWORK_NOTE, /print bridge/);
});

/* ───────────── stored config ───────────── */

test('bridge addresses are normalized and anything that can carry a secret is rejected', () => {
  assert.deepEqual(Cf.normalizeBridgeUrl('192.168.1.50:9100/'), { ok: true, url: 'http://192.168.1.50:9100' });
  assert.deepEqual(Cf.normalizeBridgeUrl(' https://print.toko.local/bridge/ '), { ok: true, url: 'https://print.toko.local/bridge' });
  for (const bad of ['', '   ', 'ftp://x', 'http://user:pass@192.168.1.5', 'http://192.168.1.5?token=abc', 'http://192.168.1.5/#secret', 'http://']) {
    assert.equal(Cf.normalizeBridgeUrl(bad).ok, false, JSON.stringify(bad));
  }
  assert.match(Cf.normalizeBridgeUrl('http://u:p@h').error, /kata sandi/);
});

test('an HTTPS page cannot call a plain-HTTP bridge, except on localhost', () => {
  assert.match(Cf.bridgeProblem('http://192.168.1.50:9100', 'https:'), /HTTPS/);
  assert.equal(Cf.bridgeProblem('http://localhost:9100', 'https:'), null);
  assert.equal(Cf.bridgeProblem('https://print.toko.local', 'https:'), null);
  assert.equal(Cf.bridgeProblem('http://192.168.1.50:9100', 'http:'), null);
});

test('sanitizeConfig keeps only the known, non-sensitive fields and rejects broken records', () => {
  const bt = Cf.sanitizeConfig({ transport: 'bluetooth', deviceName: '  Printer  Kasir ', deviceId: 'abc123', password: 'secret', token: 'x', wifiKey: 'y' });
  assert.deepEqual(bt, { transport: 'bluetooth', deviceName: 'Printer  Kasir', deviceId: 'abc123', usb: null, bridgeUrl: null });
  assert.ok(!JSON.stringify(bt).includes('secret'));
  assert.equal(Cf.sanitizeConfig({ transport: 'bluetooth', deviceName: 'x' }), null, 'a Bluetooth printer without an id cannot be restored');
  assert.deepEqual(Cf.sanitizeConfig({ transport: 'usb', usb: { vendorId: 1208, productId: 514, serial: 'S1' } }).usb, { vendorId: 1208, productId: 514, serial: 'S1' });
  assert.equal(Cf.sanitizeConfig({ transport: 'usb', usb: { vendorId: 99999, productId: 1 } }), null);
  assert.equal(Cf.sanitizeConfig({ transport: 'network', bridgeUrl: 'http://u:p@h/' }), null, 'credentials never survive');
  assert.equal(Cf.sanitizeConfig({ transport: 'network', bridgeUrl: '192.168.1.5:9100' }).bridgeUrl, 'http://192.168.1.5:9100');
  for (const junk of [null, 'x', 5, [], { transport: 'wifi' }]) assert.equal(Cf.sanitizeConfig(junk), null);
});

test('stored config survives a round trip and corrupt storage is ignored', () => {
  const config = { transport: 'bluetooth', deviceName: 'Kasir', deviceId: 'id-1', usb: null, bridgeUrl: null };
  assert.deepEqual(Cf.parseStoredConfig(Cf.serializeConfig(config)), config);
  assert.equal(Cf.parseStoredConfig('{not json'), null);
  assert.equal(Cf.parseStoredConfig(null), null);
});

/* ───────────── bridge probe (real connection check) ───────────── */

const reply = (status, body, ok = status >= 200 && status < 300) => async () => ({ ok, status, json: async () => body });

test('only {"online": true} counts as connected', async () => {
  const r = await Pr.probeBridge('http://b', { fetch: reply(200, { online: true, name: ' Epson TM ' }) });
  assert.deepEqual(r, { state: 'connected', detail: null, deviceName: 'Epson TM' });
});

test('a bridge that is up but whose printer is offline is "disconnected", not connected', async () => {
  const r = await Pr.probeBridge('http://b', { fetch: reply(200, { online: false }) });
  assert.equal(r.state, 'disconnected');
});

test('anything unclear is "unavailable": HTTP errors, junk JSON, missing field, network failure, timeout', async () => {
  assert.equal((await Pr.probeBridge('http://b', { fetch: reply(404, {}, false) })).state, 'unavailable');
  assert.equal((await Pr.probeBridge('http://b', { fetch: reply(200, { hello: 1 }) })).state, 'unavailable');
  assert.equal((await Pr.probeBridge('http://b', { fetch: async () => ({ ok: true, status: 200, json: async () => { throw new Error('bad'); } }) })).state, 'unavailable');
  assert.equal((await Pr.probeBridge('http://b', { fetch: async () => { throw new Error('Failed to fetch'); } })).state, 'unavailable');
  const slow = await Pr.probeBridge('http://b', { timeoutMs: 20, fetch: () => new Promise(() => {}) });
  assert.equal(slow.state, 'unavailable');
  assert.match(slow.detail, /tidak menjawab/);
});

test('the probe asks /status, without credentials or cache', async () => {
  let seen;
  await Pr.probeBridge('http://b/x', { fetch: async (url, init) => { seen = { url, init }; return { ok: true, status: 200, json: async () => ({ online: true }) }; } });
  assert.equal(seen.url, 'http://b/x/status');
  assert.equal(seen.init.credentials, 'omit');
  assert.equal(seen.init.cache, 'no-store');
  assert.equal(seen.init.method, 'GET');
});

/* ───────────── manager with fake devices ───────────── */

function fakeAdapter(transport, script = {}) {
  const log = [];
  const handlers = new Set();
  const adapter = {
    transport,
    log,
    live: script.live ?? false,
    isSupported: script.supported ?? true,
    devices: script.devices ?? [{ id: 'dev-1', name: 'Printer Kasir' }],
    supported() { return this.isSupported; },
    async list() { log.push('list'); return this.devices; },
    async request() {
      log.push('request');
      if (script.cancel) throw Object.assign(new Error('cancelled'), { name: 'NotFoundError' });
      return this.devices[0];
    },
    async connect(device) {
      log.push(`connect:${device.id}`);
      if (this.live) return { state: 'connected', deviceName: device.name };
      return { state: 'disconnected', detail: 'Printer tidak dapat dijangkau.' };
    },
    async check() { log.push('check'); return this.live ? { state: 'connected' } : { state: 'disconnected', detail: 'putus' }; },
    async disconnect() { log.push('disconnect'); this.live = false; },
    watch(handler) { handlers.add(handler); return () => handlers.delete(handler); },
    emit(event) { handlers.forEach((h) => h(event)); },
  };
  return adapter;
}

function harness(adapterScripts = {}, stored = null) {
  const adapters = {};
  for (const t of ['bluetooth', 'usb', 'network']) adapters[t] = fakeAdapter(t, adapterScripts[t]);
  let saved = stored;
  const tasks = [];
  const store = { read: () => saved, write: (v) => { saved = v; }, remove: () => { saved = null; } };
  const manager = Mg.createPrinterManager({
    adapters, storage: store, now: () => 1000, retryDelaysMs: [10, 20, 30], pollMs: 5, minNoticeGapMs: 0, pageProtocol: () => 'https:',
    schedule: (fn, ms) => { const task = { fn, ms, off: false }; tasks.push(task); return () => { task.off = true; }; },
  });
  const notices = [];
  const states = [];
  manager.onNotice((n) => notices.push(n.text));
  manager.subscribe(() => states.push(manager.getSnapshot().state));
  const runNext = async () => { const task = tasks.find((x) => !x.off); if (!task) return false; task.off = true; await task.fn(); return true; };
  return { manager, adapters, notices, states, tasks, runNext, saved: () => saved };
}

test('first launch with nothing saved: "not configured", and no toast', async () => {
  const h = harness();
  await h.manager.init();
  assert.equal(h.manager.getSnapshot().state, 'unconfigured');
  assert.deepEqual(h.notices, []);
});

test('connecting a Bluetooth printer: checking -> connected, one honest notice each, config saved without anything sensitive', async () => {
  const h = harness({ bluetooth: { live: true } });
  await h.manager.init();
  const outcome = await h.manager.connect('bluetooth');
  assert.deepEqual(outcome, { ok: true });
  const snap = h.manager.getSnapshot();
  assert.equal(snap.state, 'connected');
  assert.equal(snap.transport, 'bluetooth');
  assert.equal(snap.deviceName, 'Printer Kasir');
  assert.deepEqual(h.notices, ['Memeriksa koneksi printer...', 'Printer berhasil terhubung.']);
  const stored = JSON.parse(h.saved());
  assert.deepEqual(Object.keys(stored).sort(), ['bridgeUrl', 'deviceId', 'deviceName', 'transport', 'usb']);
  assert.equal(stored.deviceId, 'dev-1');
});

test('a saved name alone is NOT "connected": the real link must answer', async () => {
  const saved = JSON.stringify({ transport: 'bluetooth', deviceName: 'Printer Kasir', deviceId: 'dev-1' });
  const h = harness({ bluetooth: { live: false } }, saved);
  await h.manager.init();
  assert.equal(h.manager.getSnapshot().state, 'disconnected');
  assert.equal(h.manager.getSnapshot().deviceName, 'Printer Kasir');
  assert.deepEqual(h.notices, ['Koneksi printer terputus.']);
});

test('launching with a saved printer that answers restores it as connected', async () => {
  const saved = JSON.stringify({ transport: 'bluetooth', deviceName: 'Printer Kasir', deviceId: 'dev-1' });
  const h = harness({ bluetooth: { live: true } }, saved);
  await h.manager.init();
  assert.equal(h.manager.getSnapshot().state, 'connected');
  assert.deepEqual(h.notices, ['Printer berhasil terhubung.']);
});

test('a saved device the browser no longer lists is disconnected with a clear instruction', async () => {
  const saved = JSON.stringify({ transport: 'bluetooth', deviceName: 'Lama', deviceId: 'hilang' });
  const h = harness({ bluetooth: { live: true } }, saved);
  await h.manager.init();
  assert.equal(h.manager.getSnapshot().state, 'disconnected');
  assert.match(h.manager.getSnapshot().detail, /Pilih perangkat lagi/);
});

test('a configured type the device cannot do is "unsupported"', async () => {
  const saved = JSON.stringify({ transport: 'bluetooth', deviceName: 'X', deviceId: 'dev-1' });
  const h = harness({ bluetooth: { supported: false } }, saved);
  await h.manager.init();
  assert.equal(h.manager.getSnapshot().state, 'unsupported');
  const direct = harness({ usb: { supported: false } });
  const outcome = await direct.manager.connect('usb');
  assert.equal(outcome.ok, false);
  assert.equal(direct.manager.getSnapshot().state, 'unsupported');
});

test('cancelling the browser\'s device chooser changes nothing and shows nothing', async () => {
  const h = harness({ bluetooth: { cancel: true } });
  await h.manager.init();
  const outcome = await h.manager.connect('bluetooth');
  assert.equal(outcome.ok, false);
  assert.equal(outcome.cancelled, true);
  assert.equal(h.manager.getSnapshot().state, 'unconfigured');
  assert.deepEqual(h.notices, []);
  assert.equal(h.saved(), null);
});

test('a lost link is reported once, retried a limited number of times, and reconnecting is announced once', async () => {
  const h = harness({ bluetooth: { live: true } });
  await h.manager.init();
  await h.manager.connect('bluetooth');
  h.notices.length = 0;

  h.adapters.bluetooth.live = false;
  h.adapters.bluetooth.emit('lost');
  assert.equal(h.manager.getSnapshot().state, 'disconnected');
  assert.deepEqual(h.notices, ['Koneksi printer terputus.']);

  // two failed retries: the state is unchanged, so NO further toast
  await h.runNext();
  await h.runNext();
  assert.deepEqual(h.notices, ['Koneksi printer terputus.'], 'retries never repeat the notice');
  assert.equal(h.manager.getSnapshot().state, 'disconnected');
  assert.equal(h.manager.getSnapshot().reconnecting, true);

  // the printer comes back before the last retry
  h.adapters.bluetooth.live = true;
  await h.runNext();
  assert.equal(h.manager.getSnapshot().state, 'connected');
  assert.equal(h.manager.getSnapshot().reconnecting, false);
  assert.deepEqual(h.notices, ['Koneksi printer terputus.', 'Printer berhasil terhubung.']);
});

test('after the last failed retry it stops trying and tells the cashier what to do', async () => {
  const h = harness({ bluetooth: { live: true } });
  await h.manager.init();
  await h.manager.connect('bluetooth');
  h.adapters.bluetooth.live = false;
  h.adapters.bluetooth.emit('lost');
  for (let i = 0; i < 6; i++) await h.runNext();
  const snap = h.manager.getSnapshot();
  assert.equal(snap.state, 'disconnected');
  assert.equal(snap.reconnecting, false);
  assert.match(snap.detail, /Hubungkan ulang/);
  assert.equal(h.tasks.filter((t) => !t.off).length, 0, 'no timers left running');
  assert.equal(h.notices.filter((t) => t === 'Koneksi printer terputus.').length, 1);
});

test('the periodic check is silent while nothing changes and reports a drop exactly once', async () => {
  const h = harness({ bluetooth: { live: true } });
  await h.manager.init();
  await h.manager.connect('bluetooth');
  h.notices.length = 0;
  for (let i = 0; i < 4; i++) await h.runNext(); // poll ticks while healthy
  assert.deepEqual(h.notices, [], 'a healthy poll never shows a toast');
  assert.equal(h.manager.getSnapshot().state, 'connected');
  h.adapters.bluetooth.live = false;
  await h.runNext();
  assert.equal(h.manager.getSnapshot().state, 'disconnected');
  assert.deepEqual(h.notices, ['Koneksi printer terputus.']);
});

test('manual disconnect keeps the printer saved and stops every automatic retry; reconnect brings it back', async () => {
  const h = harness({ bluetooth: { live: true } });
  await h.manager.init();
  await h.manager.connect('bluetooth');
  await h.manager.disconnect();
  assert.equal(h.manager.getSnapshot().state, 'disconnected');
  assert.ok(h.saved(), 'the printer is still remembered');
  h.adapters.bluetooth.emit('lost'); // the browser event that follows a deliberate disconnect
  assert.equal(h.tasks.filter((t) => !t.off).length, 0, 'no retry after a deliberate disconnect');
  h.adapters.bluetooth.live = true;
  await h.manager.reconnect();
  assert.equal(h.manager.getSnapshot().state, 'connected');
});

test('forget disconnects and removes the saved printer', async () => {
  const h = harness({ bluetooth: { live: true } });
  await h.manager.init();
  await h.manager.connect('bluetooth');
  await h.manager.forget();
  assert.equal(h.manager.getSnapshot().state, 'unconfigured');
  assert.equal(h.saved(), null);
  assert.equal(h.manager.getConfig(), null);
  assert.equal(h.notices.at(-1), 'Printer belum dikonfigurasi.');
});

test('manual check announces "Memeriksa koneksi printer..." and settles on the real result', async () => {
  const h = harness({ bluetooth: { live: true } });
  await h.manager.init();
  await h.manager.connect('bluetooth');
  h.notices.length = 0;
  await h.manager.check();
  assert.deepEqual(h.notices, ['Memeriksa koneksi printer...', 'Printer berhasil terhubung.'], 'the check the person asked for is announced and its result is reported');
  h.adapters.bluetooth.live = false;
  await h.manager.check();
  assert.equal(h.manager.getSnapshot().state, 'disconnected');
});

test('manual check without a printer says "not configured"', async () => {
  const h = harness();
  await h.manager.init();
  await h.manager.check();
  assert.deepEqual(h.notices, ['Printer belum dikonfigurasi.']);
});

test('network printer: the address is validated first, a bad or unsafe one never changes the state', async () => {
  const h = harness({ network: { live: true } });
  await h.manager.init();
  const bad = await h.manager.connect('network', { networkUrl: 'http://user:pw@192.168.1.5' });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /kata sandi/);
  const mixed = await h.manager.connect('network', { networkUrl: 'http://192.168.1.50:9100' });
  assert.equal(mixed.ok, false);
  assert.match(mixed.error, /HTTPS/);
  assert.equal(h.manager.getSnapshot().state, 'unconfigured');
  assert.equal(h.saved(), null);
  const ok = await h.manager.connect('network', { networkUrl: 'https://print.toko.local/bridge/' });
  assert.deepEqual(ok, { ok: true });
  assert.equal(JSON.parse(h.saved()).bridgeUrl, 'https://print.toko.local/bridge');
});

test('the adapter contract has no way to print: the feature only knows about the connection', () => {
  const a = fakeAdapter('bluetooth');
  const methods = Object.keys(a).filter((k) => typeof a[k] === 'function');
  assert.ok(!methods.some((m) => /print|write|send|cetak/i.test(m)));
});
