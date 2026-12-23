// Enhanced mode: connects to Antigravity's own Chrome DevTools endpoint
// (only present when the app was started with --remote-debugging-port, see
// scripts/launch-enhanced.sh) and injects the HUD + translation bundle into
// the app windows. Nothing here modifies the app bundle.
//
// A tiny dependency-free WebSocket client is used (no Origin header is sent,
// which keeps Chromium's --remote-allow-origins check out of the way).

import net from 'node:net';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const ACTIVE_PORT_FILE = join(homedir(), 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort');

// ---------------------------------------------------------------------------
// Minimal WebSocket client (RFC 6455, text frames only)
// ---------------------------------------------------------------------------

export class MiniWS {
  constructor(url, { onMessage, onClose }) {
    const u = new URL(url);
    this.onMessage = onMessage;
    this.onClose = onClose;
    this.buf = Buffer.alloc(0);
    this.frags = [];
    this.open = false;
    this.closed = false;
    const key = crypto.randomBytes(16).toString('base64');
    this.sock = net.connect(Number(u.port), u.hostname);
    this.sock.setNoDelay(true);
    this.ready = new Promise((resolve, reject) => {
      this.sock.once('error', (e) => { reject(e); this.#close(); });
      this.sock.on('connect', () => {
        this.sock.write(
          `GET ${u.pathname}${u.search} HTTP/1.1\r\n` +
          `Host: ${u.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
          `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
      });
      let handshake = true;
      this.sock.on('data', (chunk) => {
        this.buf = Buffer.concat([this.buf, chunk]);
        if (handshake) {
          const end = this.buf.indexOf('\r\n\r\n');
          if (end < 0) return;
          const head = this.buf.subarray(0, end).toString();
          this.buf = this.buf.subarray(end + 4);
          if (!/^HTTP\/1\.1 101/.test(head)) { reject(new Error(head.split('\r\n')[0])); this.#close(); return; }
          handshake = false;
          this.open = true;
          resolve();
        }
        this.#parse();
      });
      this.sock.on('close', () => this.#close());
    });
  }

  #parse() {
    for (;;) {
      if (this.buf.length < 2) return;
      const b0 = this.buf[0], b1 = this.buf[1];
      const fin = (b0 & 0x80) !== 0, op = b0 & 0x0f;
      let len = b1 & 0x7f, off = 2;
      if (len === 126) { if (this.buf.length < 4) return; len = this.buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (this.buf.length < 10) return; len = Number(this.buf.readBigUInt64BE(2)); off = 10; }
      const masked = (b1 & 0x80) !== 0;
      const maskOff = off; if (masked) off += 4;
      if (this.buf.length < off + len) return;
      let payload = this.buf.subarray(off, off + len);
      if (masked) { const m = this.buf.subarray(maskOff, maskOff + 4); payload = Buffer.from(payload.map((x, i) => x ^ m[i & 3])); }
      this.buf = this.buf.subarray(off + len);
      if (op === 0x8) { this.#close(); return; }
      if (op === 0x9) { this.#send(0xA, payload); continue; }
      if (op === 0xA) continue;
      if (op === 0x1 || op === 0x2 || op === 0x0) {
        this.frags.push(payload);
        if (fin) {
          const msg = Buffer.concat(this.frags).toString('utf8');
          this.frags = [];
          try { this.onMessage?.(msg); } catch (e) { console.error('[cdp] handler', e); }
        }
      }
    }
  }

  #send(op, data) {
    if (!this.open || this.closed) return false;
    const payload = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
    const len = payload.length;
    let head;
    if (len < 126) { head = Buffer.alloc(2); head[1] = 0x80 | len; }
    else if (len < 65536) { head = Buffer.alloc(4); head[1] = 0x80 | 126; head.writeUInt16BE(len, 2); }
    else { head = Buffer.alloc(10); head[1] = 0x80 | 127; head.writeBigUInt64BE(BigInt(len), 2); }
    head[0] = 0x80 | op;
    const mask = crypto.randomBytes(4);
    const body = Buffer.allocUnsafe(len);
    for (let i = 0; i < len; i++) body[i] = payload[i] ^ mask[i & 3];
    this.sock.write(Buffer.concat([head, mask, body]));
    return true;
  }

  send(text) { return this.#send(0x1, text); }

  #close() {
    if (this.closed) return;
    this.closed = true;
    this.open = false;
    try { this.sock.destroy(); } catch {}
    this.onClose?.();
  }

  close() { this.#close(); }
}

// ---------------------------------------------------------------------------
// CDP session per page target
// ---------------------------------------------------------------------------

class Session {
  constructor(target, injector) {
    this.target = target;
    this.injector = injector;
    this.id = 0;
    this.pending = new Map();
    this.state = { conv: '', modelLabel: '', focused: false, visible: false };
    this.lastPush = '';
    this.bundleVersion = '';
    this.ws = new MiniWS(target.webSocketDebuggerUrl, {
      onMessage: (m) => this.#onMessage(m),
      onClose: () => injector.dropSession(target.id),
    });
  }

  call(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      if (!this.ws.send(JSON.stringify({ id, method, params }))) {
        this.pending.delete(id);
        reject(new Error('socket closed'));
      }
      setTimeout(() => {
        if (this.pending.has(id)) { this.pending.delete(id); reject(new Error(`${method} timeout`)); }
      }, 10000);
    });
  }

  #onMessage(raw) {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (msg.id && this.pending.has(msg.id)) {
      const p = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
      return;
    }
    if (msg.method === 'Runtime.bindingCalled' && msg.params?.name === '__zhHudEmit') {
      let data;
      try { data = JSON.parse(msg.params.payload); } catch { return; }
      if (data.type === 'state') {
        this.state = {
          conv: data.conv || '',
          modelLabel: data.modelLabel || '',
          focused: !!data.focused,
          visible: !!data.visible,
          href: data.href || '',
        };
        this.lastPush = ''; // force a fresh push for the new conversation/model
      }
      this.injector.onPageEvent(this, data);
    }
    if (msg.method === 'Runtime.executionContextsCleared') {
      this.lastPush = ''; // page reloaded: the registered script re-runs, push data again
    }
  }

  async init() {
    await this.ws.ready;
    await this.call('Runtime.enable');
    await this.call('Runtime.addBinding', { name: '__zhHudEmit' });
    await this.call('Page.enable').catch(() => {});
    await this.inject();
  }

  async inject() {
    const { source, version } = this.injector.bundle();
    if (this.scriptId) await this.call('Page.removeScriptToEvaluateOnNewDocument', { identifier: this.scriptId }).catch(() => {});
    const r = await this.call('Page.addScriptToEvaluateOnNewDocument', { source }).catch(() => null);
    this.scriptId = r?.identifier;
    await this.eval(source);
    this.bundleVersion = version;
    this.lastPush = '';
  }

  eval(expression) {
    return this.call('Runtime.evaluate', { expression, awaitPromise: false, returnByValue: true });
  }

  async push(payload) {
    const json = JSON.stringify(payload);
    if (json === this.lastPush) return;
    this.lastPush = json;
    await this.eval(`window.__zhHud && window.__zhHud.update(${json})`).catch(() => { this.lastPush = ''; });
  }
}

// ---------------------------------------------------------------------------
// Injector: discovers app windows and keeps one session per window
// ---------------------------------------------------------------------------

export class Injector {
  /**
   * @param {{bundle: () => {source: string, version: string}, onPageEvent: Function, log: Function}} opts
   */
  constructor(opts) {
    this.opts = opts;
    this.sessions = new Map();
    this.port = 0;
    this.status = { enabled: false, port: 0, windows: 0, error: '' };
    const ls = String(process.env.ANTIGRAVITY_LS_ADDRESS || '');
    this.lsPort = ls.split(':').pop();
  }

  bundle() { return this.opts.bundle(); }
  onPageEvent(session, data) { this.opts.onPageEvent(session, data); }
  dropSession(id) { this.sessions.delete(id); this.status.windows = this.sessions.size; }

  #readPort() {
    try {
      const port = Number(readFileSync(ACTIVE_PORT_FILE, 'utf8').split('\n')[0]);
      return Number.isInteger(port) && port > 0 ? port : 0;
    } catch { return 0; }
  }

  isHubTarget(t) {
    if (t.type !== 'page' || !t.webSocketDebuggerUrl) return false;
    let u;
    try { u = new URL(t.url); } catch { return false; }
    if (!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname)) return false;
    // The main UI is served by the language server; sidecar panes and
    // previews live on other ports.
    return !this.lsPort || u.port === this.lsPort;
  }

  async tick() {
    const port = this.#readPort();
    this.status.enabled = port > 0;
    this.status.port = port;
    if (!port) {
      for (const s of this.sessions.values()) s.ws.close();
      this.sessions.clear();
      this.status.windows = 0;
      return;
    }
    let targets;
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3000) });
      targets = await r.json();
      this.status.error = '';
    } catch (e) {
      this.status.error = `无法连接调试端口 ${port}: ${e.message}`;
      return;
    }
    this.lastTargets = targets.map((t) => ({ type: t.type, url: String(t.url).replace(/#.*/, '').slice(0, 160), title: t.title }));
    const live = new Set();
    for (const t of targets) {
      if (!this.isHubTarget(t)) continue;
      live.add(t.id);
      if (this.sessions.has(t.id)) continue;
      const s = new Session(t, this);
      this.sessions.set(t.id, s);
      s.init().then(() => this.opts.log(`injected into ${t.url.replace(/#.*/, '')}`))
        .catch((e) => { this.opts.log(`inject failed: ${e.message}`); s.ws.close(); this.sessions.delete(t.id); });
    }
    for (const [id, s] of this.sessions) if (!live.has(id)) { s.ws.close(); this.sessions.delete(id); }
    this.status.windows = this.sessions.size;
  }

  /** Re-inject when the bundle changed on disk (development hot reload). */
  async refreshBundle() {
    const { version } = this.bundle();
    for (const s of this.sessions.values()) {
      if (s.ws.open && s.bundleVersion && s.bundleVersion !== version) await s.inject().catch(() => {});
    }
  }

  #pickSession() {
    for (const s of this.sessions.values()) {
      if (s.ws.open && s.bundleVersion) return s;
    }
    return null;
  }

  /** Temporarily flash a Dock badge count (for the side-pane test button). */
  async flashDockBadge(count = 1, durationMs = 4000) {
    const s = this.#pickSession();
    if (!s) return false;
    try {
      const r = await s.eval(`window.__zhHud && window.__zhHud.flashBadge(${Number(count) || 1}, ${Number(durationMs) || 4000})`);
      return r?.result?.value === true;
    } catch { return false; }
  }

  /** Reset the floating HUD capsule position across all connected hub windows. */
  async resetHudPos() {
    const calls = [];
    for (const s of this.sessions.values()) {
      if (!s.ws.open || !s.bundleVersion) continue;
      calls.push(
        s.eval('window.__zhHud && window.__zhHud.resetPos()')
          .then((r) => r?.result?.value === true)
          .catch(() => false),
      );
    }
    if (!calls.length) return false;
    const results = await Promise.all(calls);
    return results.some(Boolean);
  }

  /** Cleanly remove injected HUD & i18n hooks from all connected windows (e.g. when plugin is disabled). */
  async teardownAll(timeoutMs = 500) {
    const tasks = [];
    for (const s of this.sessions.values()) {
      if (!s.ws.open) continue;
      tasks.push((async () => {
        if (s.scriptId) {
          await s.call('Page.removeScriptToEvaluateOnNewDocument', { identifier: s.scriptId }).catch(() => {});
          s.scriptId = null;
        }
        await s.eval('try { window.__zhHud && window.__zhHud.destroy && window.__zhHud.destroy(); window.__zhI18n && window.__zhI18n.destroy && window.__zhI18n.destroy(); delete window.__zhHudVersion; } catch (e) {}').catch(() => {});
      })());
    }
    if (tasks.length) {
      await Promise.race([
        Promise.allSettled(tasks),
        new Promise((r) => setTimeout(r, timeoutMs)),
      ]);
    }
    for (const s of this.sessions.values()) s.ws.close();
    this.sessions.clear();
    this.status.windows = 0;
  }
}
