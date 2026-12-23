// antigravity-zh-hud sidecar backend.
//
//  * polls the local language server for conversations, context window usage,
//    model quota and plan (read-only),
//  * serves the side pane (official UI, always available),
//  * in enhanced mode, injects the floating HUD + UI translation into the app
//    windows through the app's own DevTools endpoint (see lib/cdp.mjs),
//  * tracks finished / waiting conversations for the red dots and plays the
//    "waiting for you" sound for approvals the hooks cannot see.

import { SidecarApp, Response } from 'sidecar_sdk';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync, openSync, readSync, closeSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contextFrom, fetchAccount, fetchConversations, isWaiting, lastGenerator, quotaFor, resolveModelByLabel } from './lib/ls.mjs';
import { Injector } from './lib/cdp.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.PLUGIN_ROOT || resolve(__dirname, '..', '..');
const DATA = process.env.PLUGIN_DATA || join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'antigravity-zh-hud');
const WEB = join(__dirname, 'web');
mkdirSync(DATA, { recursive: true });

const log = (...a) => console.log(new Date().toISOString(), '[zh-hud]', ...a);
const readJson = (p, fb) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return fb; } };

// ---------------------------------------------------------------------------
// Config (repo defaults + user overrides in PLUGIN_DATA/config.json)
// ---------------------------------------------------------------------------

const DEFAULT_CONFIG = {
  enabled: true,
  autoEnhance: true,
  sound: { done: 'assets/sounds/task-done.wav', ask: 'assets/sounds/need-input.wav', volume: 1 },
  dockBadge: true,
  hud: { enabled: true, contextWarn: 0.85, contextDanger: 0.95 },
  translate: { enabled: true },
};
function deepMerge(a, b) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b || {})) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && a?.[k] && typeof a[k] === 'object' ? deepMerge(a[k], v) : v;
  }
  return out;
}
function config() {
  return deepMerge(deepMerge(DEFAULT_CONFIG, readJson(join(ROOT, 'config.default.json'), {})), readJson(join(DATA, 'config.json'), {}));
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let convs = new Map();
const prevStatus = new Map();
const runningSince = new Map();
const lastDone = new Map();
const waiting = new Set();        // root conversation ids waiting for the user
const unread = new Map();         // root conv id -> {kind, at, title}
const lastHookAsk = new Map();    // conv -> ts of the hook's ask event
const SEEN_FILE = join(DATA, 'seen.json');
const seenAt = new Map(Object.entries(readJson(SEEN_FILE, {})).map(([k, v]) => [k, Number(v) || 0]));
let seenDirty = false;
let account = null;
let accountAt = 0;
let accountTimer = null;
let viewing = { conv: '', modelLabel: '', focused: false, visible: false, at: 0 };
let lastError = '';
const startedAt = Date.now();

const rootOf = (c) => (c.parent ? (c.root || c.parent) : c.id);

function markSeen(conv) {
  if (!conv) return;
  seenAt.set(conv, Date.now());
  seenDirty = true;
}

let osFrontmost = false;
let osFrontGen = 0;
let osFrontPromise = null;
const AUTO_SEEN_DWELL_MS = 1200;
const autoSeenTimers = new Map(); // conv -> timer

function execFileText(cmd, args, timeout = 1500) {
  return new Promise((res, rej) => {
    execFile(cmd, args, { timeout, encoding: 'utf8' }, (err, stdout) => {
      if (err) rej(err);
      else res(String(stdout || ''));
    });
  });
}

export function parseEtimeSec(raw) {
  const s = String(raw || '').trim();
  const m = s.match(/^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/);
  if (!m) return Infinity;
  return Number(m[1] || 0) * 86400 + Number(m[2] || 0) * 3600 + Number(m[3] || 0) * 60 + Number(m[4] || 0);
}

async function getAntigravityMainProcess() {
  if (process.platform !== 'darwin') return null;
  try {
    const pidsOut = (await execFileText('/usr/bin/pgrep', ['-x', 'Antigravity'], 1500)).trim();
    if (!pidsOut) return null;
    const pids = pidsOut.split(/\s+/).filter((p) => /^\d+$/.test(p));
    if (!pids.length) return null;
    const psOut = await execFileText('/bin/ps', ['-ww', '-o', 'pid=,etime=,command=', '-p', pids.join(',')], 1500);
    for (const line of psOut.split('\n')) {
      const m = line.trim().match(/^(\d+)\s+(\S+)\s+(.+)$/);
      if (!m) continue;
      const pid = Number(m[1]);
      const uptimeSec = parseEtimeSec(m[2]);
      const command = m[3];
      if (command.includes('/Contents/MacOS/Antigravity') && !command.includes('--type=')) {
        return { pid, uptimeSec, command };
      }
    }
  } catch {}
  return null;
}

const AUTO_ENHANCE_FILE = join(DATA, 'auto-enhance.json');
const AUTO_ENHANCE_COOLDOWN_MS = 45_000;
const COLD_START_MAX_UPTIME_SEC = 45;

function spawnEnhancedRelaunch({ silent = false, busy = false } = {}) {
  const args = [];
  if (silent) args.push('--yes');
  else if (busy) args.push('--busy');
  try {
    const p = spawn(join(ROOT, 'scripts', 'launch-enhanced.sh'), args, {
      env: { ...process.env, PLUGIN_DATA: DATA },
      stdio: 'ignore',
      detached: true,
    });
    p.unref();
    return true;
  } catch (e) {
    log('relaunch spawn failed:', e.message);
    return false;
  }
}

async function maybeAutoEnhance() {
  try {
    await Promise.all([injector.tick().catch(() => {}), poll().catch(() => {})]);
    if (injector.status.enabled) return;
    const cfg = config();
    if (cfg.enabled === false || cfg.autoEnhance === false) return;
    const mainProc = await getAntigravityMainProcess();
    if (!mainProc) return;
    if (mainProc.command.includes('--remote-debugging-port')) return;

    const now = Date.now();
    const guard = readJson(AUTO_ENHANCE_FILE, {});
    if (now - (Number(guard.lastAttemptAt) || 0) < AUTO_ENHANCE_COOLDOWN_MS) {
      log('auto-enhance skipped: cooldown active');
      return;
    }
    if (guard.dismissedPid && Number(guard.dismissedPid) === mainProc.pid) {
      log('auto-enhance skipped: already prompted for pid', mainProc.pid);
      return;
    }

    const hasRunning = [...convs.values()].some((c) => c.status === 'running');
    const isColdStart = mainProc.uptimeSec <= COLD_START_MAX_UPTIME_SEC && !hasRunning;

    if (isColdStart) {
      writeFileSync(AUTO_ENHANCE_FILE, JSON.stringify({
        lastAttemptAt: now,
        lastAttemptPid: mainProc.pid,
      }, null, 2));
      log(`auto-enhance: cold start (pid=${mainProc.pid}, uptime=${mainProc.uptimeSec}s), relaunching in enhanced mode`);
      spawnEnhancedRelaunch({ silent: true });
    } else {
      writeFileSync(AUTO_ENHANCE_FILE, JSON.stringify({
        lastAttemptAt: now,
        lastAttemptPid: mainProc.pid,
        dismissedPid: mainProc.pid,
      }, null, 2));
      log(`auto-enhance: mid-session enablement (pid=${mainProc.pid}, uptime=${mainProc.uptimeSec}s, busy=${hasRunning}), prompting user`);
      spawnEnhancedRelaunch({ silent: false, busy: hasRunning });
    }
  } catch (e) {
    log('auto-enhance check failed:', e.message);
  }
}

async function checkOsFrontmost() {
  if (process.platform !== 'darwin') return isWindowFocusedAndVisible();
  try {
    const asn = (await execFileText('/usr/bin/lsappinfo', ['front'], 1500)).trim();
    if (!asn) return false;
    const info = await execFileText('/usr/bin/lsappinfo', ['info', '-only', 'bundleid', asn], 1500);
    return info.includes('com.google.antigravity');
  } catch {
    return false;
  }
}

function setOsFrontmostImmediate(val) {
  osFrontGen++;
  osFrontPromise = null;
  osFrontmost = !!val;
}

function refreshOsFrontmost() {
  if (!osFrontPromise) {
    const gen = ++osFrontGen;
    const p = checkOsFrontmost()
      .then((v) => {
        if (osFrontGen === gen) osFrontmost = v;
        return osFrontmost;
      })
      .finally(() => {
        if (osFrontPromise === p) osFrontPromise = null;
      });
    osFrontPromise = p;
  }
  return osFrontPromise;
}

function isWindowFocusedAndVisible() {
  for (const s of injector.sessions.values()) {
    if (s.ws.open && s.state.focused && s.state.visible) return true;
  }
  return false;
}

function hasFocusedVisibleSession(conv) {
  if (!conv) return false;
  for (const s of injector.sessions.values()) {
    if (s.ws.open && s.state.conv === conv && s.state.focused && s.state.visible) return true;
  }
  return false;
}

function isAppInForeground() {
  return osFrontmost && (injector.status.windows > 0 ? isWindowFocusedAndVisible() : true);
}

function isActivelyViewing(conv) {
  return !!(conv && osFrontmost && hasFocusedVisibleSession(conv));
}

function cancelAutoSeen(conv) {
  if (!conv) return;
  const t = autoSeenTimers.get(conv);
  if (t) {
    clearTimeout(t);
    autoSeenTimers.delete(conv);
  }
}

function scheduleAutoSeen(conv) {
  if (!conv || !hasFocusedVisibleSession(conv)) return;
  if (autoSeenTimers.has(conv)) return;
  const timer = setTimeout(async () => {
    autoSeenTimers.delete(conv);
    if (!hasFocusedVisibleSession(conv)) return;
    await refreshOsFrontmost();
    if (isActivelyViewing(conv)) clearUnread(conv);
  }, AUTO_SEEN_DWELL_MS);
  autoSeenTimers.set(conv, timer);
}

function markUnread(conv, kind) {
  if (!conv) return;
  if (isActivelyViewing(conv)) { markSeen(conv); return; }
  cancelAutoSeen(conv);
  const c = convs.get(conv);
  unread.set(conv, { kind, at: Date.now(), title: c?.title || '' });
  pushAll().catch(() => {});
}

function clearUnread(conv, kind) {
  const u = unread.get(conv);
  if (conv && (!kind || !u || u.kind === kind)) markSeen(conv);
  if (u && (!kind || u.kind === kind)) {
    cancelAutoSeen(conv);
    unread.delete(conv);
    pushAll().catch(() => {});
  } else if (!kind && conv) {
    cancelAutoSeen(conv);
  }
}

function playAlert(kind, conv, text) {
  try {
    const p = spawn(join(ROOT, 'scripts', 'alert.sh'), [kind, conv || '', text || '', 'SIDECAR'], {
      env: { ...process.env, PLUGIN_DATA: DATA },
      stdio: 'ignore',
      detached: true,
    });
    p.unref();
  } catch (e) { log('alert failed', e.message); }
}

// force: ask the language server to refetch the quota summary from the backend
// (used right after a task finishes so the HUD matches the app immediately).
function scheduleAccount(delay = 0, force = false) {
  clearTimeout(accountTimer);
  accountTimer = setTimeout(async () => {
    try {
      account = await fetchAccount({ force });
      accountAt = Date.now();
      if (account.summaryError) log('quota summary unavailable, using GetUserStatus quota:', account.summaryError);
    }
    catch (e) { lastError = `额度读取失败: ${e.message}`; log(lastError); }
    scheduleAccount(60_000);
  }, delay);
}

// ---------------------------------------------------------------------------
// Hook events (PLUGIN_DATA/events.jsonl, appended by scripts/alert.sh)
// ---------------------------------------------------------------------------

const EVENTS = join(DATA, 'events.jsonl');
let eventsPos = 0;

function readEvents(initial = false) {
  let size;
  try { size = statSync(EVENTS).size; } catch { return; }
  if (size < eventsPos) eventsPos = 0;
  if (size === eventsPos) return;
  const fd = openSync(EVENTS, 'r');
  const buf = Buffer.alloc(size - eventsPos);
  readSync(fd, buf, 0, buf.length, eventsPos);
  closeSync(fd);
  eventsPos = size;
  for (const line of buf.toString('utf8').split('\n')) {
    if (!line.trim()) continue;
    let ev;
    try { ev = JSON.parse(line); } catch { continue; }
    if (!initial) {
      if (ev.osFront === 0 || ev.osFront === false) setOsFrontmostImmediate(false);
      else if (ev.osFront === 1 || ev.osFront === true) setOsFrontmostImmediate(true);
    }
    const isTest = String(ev.conv || '').startsWith('test-');
    if (!ev.conv || isTest) continue;
    if (ev.kind === 'ask' && ev.reason !== 'SIDECAR') lastHookAsk.set(ev.conv, ev.ts);
    if (ev.reason === 'SIDECAR') continue;
    const c = convs.get(ev.conv);
    if (initial && (Date.now() - ev.ts > 2 * 3600_000 || Math.max(c?.lastView || 0, seenAt.get(ev.conv) || 0) >= ev.ts)) continue;
    if (!initial && (seenAt.get(ev.conv) || 0) > ev.ts + 500) continue;
    if (c && c.parent) continue;
    if (ev.kind === 'ask') {
      if (!initial || (c && c.status === 'running')) markUnread(ev.conv, 'ask');
    } else if (!initial || !(c && c.status === 'running' && c.lastUserInput > ev.ts)) {
      markUnread(ev.conv, 'done');
    }
    if (!initial && ev.kind === 'done') scheduleAccount(2000, true);
  }
}

// ---------------------------------------------------------------------------
// Conversation polling
// ---------------------------------------------------------------------------

let polling = false;
let firstPoll = true;
async function poll() {
  if (polling) return;
  polling = true;
  try {
    const [nextConvs] = await Promise.all([
      fetchConversations(),
      refreshOsFrontmost(),
    ]);
    convs = nextConvs;
    lastError = '';
    const now = Date.now();
    const runningRoots = new Set();
    for (const c of convs.values()) if (c.status === 'running') runningRoots.add(rootOf(c));
    const waitingNow = new Set();
    const checks = [];
    for (const c of convs.values()) {
      const prev = prevStatus.get(c.id);
      prevStatus.set(c.id, c.status);
      const isRoot = !c.parent;
      if (c.status === 'running') {
        if (prev !== 'running') runningSince.set(c.id, c.lastUserInput || now);
        if (isRoot && prev !== undefined && prev !== 'running') clearUnread(c.id, 'done');
        checks.push(isWaiting(c.id, c.stepCount).then((w) => { if (w) waitingNow.add(rootOf(c)); }).catch(() => {}));
      } else if (prev === 'running') {
        lastDone.set(c.id, now);
        if (isRoot && c.reason !== 'USER_CANCELED' && !runningRoots.has(c.id)) {
          markUnread(c.id, 'done');
          scheduleAccount(2000, true);
        }
      }
      // Fallback only when Enhanced Mode has no connected windows: in Enhanced
      // Mode, a mounted background tab auto-updates lastUserViewTime without
      // the user actually viewing the window.
      const u = unread.get(c.id);
      if (injector.status.windows === 0 && u && c.lastView && c.lastView > u.at + 1000) clearUnread(c.id);
    }
    if (!osFrontmost) {
      for (const cId of autoSeenTimers.keys()) cancelAutoSeen(cId);
    } else {
      for (const cId of autoSeenTimers.keys()) {
        if (!hasFocusedVisibleSession(cId)) cancelAutoSeen(cId);
      }
      for (const s of injector.sessions.values()) {
        if (s.ws.open && s.state.conv && s.state.focused && s.state.visible) scheduleAutoSeen(s.state.conv);
      }
    }
    await Promise.all(checks);
    for (const id of waitingNow) {
      if (!waiting.has(id)) {
        markUnread(id, 'ask');
        const hookTs = lastHookAsk.get(id) || 0;
        if (!firstPoll && now - hookTs > 20_000) playAlert('ask', id, convs.get(id)?.title || '');
      }
    }
    for (const id of waiting) if (!waitingNow.has(id)) clearUnread(id, 'ask');
    waiting.clear();
    for (const id of waitingNow) waiting.add(id);
    if (firstPoll) { readEvents(true); firstPoll = false; } else readEvents();
  } catch (e) {
    lastError = `对话状态读取失败: ${e.message}`;
  } finally {
    polling = false;
  }
}

// ---------------------------------------------------------------------------
// Usage object for one conversation
// ---------------------------------------------------------------------------

function pickConversation(convId) {
  if (convId && convs.has(convId)) return convs.get(convId);
  let best = null;
  for (const c of convs.values()) if (!c.parent && (!best || c.lastModified > best.lastModified)) best = c;
  return best;
}

async function usage(convId, uiModelLabel = '') {
  const c = pickConversation(convId);
  let ctx = null;
  if (c) {
    try { ctx = contextFrom(await lastGenerator(c)); }
    catch (e) { lastError = `上下文读取失败: ${e.message}`; }
  }
  let model = ctx?.model || null;
  if (model && !model.label && model.id && account?.models.has(model.id)) {
    model = { id: model.id, label: account.models.get(model.id).label };
  }
  // When the live window viewing this conversation has a model selected in its
  // composer picker (e.g., switched before sending the next message), prefer
  // that model so the HUD immediately displays the active model & its quota.
  const exactConv = !!(c && convId && convId === c.id);
  const uiModel = (exactConv || !c) && uiModelLabel ? resolveModelByLabel(account, uiModelLabel) : null;
  if (uiModel) model = uiModel;

  const cfg = config();
  const status = !c ? 'none' : waiting.has(c.id) ? 'waiting' : c.status === 'running' ? 'running' : 'idle';
  return {
    now: Date.now(),
    conversation: c ? { id: c.id, title: c.title, guessed: !convId || convId !== c.id } : null,
    model,
    context: ctx?.context || null,
    lastTurn: ctx?.lastTurn || null,
    quota: account ? quotaFor(account, model) : null,
    pools: account?.pools || [],
    limits: account?.limits || [],
    quotaNote: account?.quotaNote || '',
    plan: account?.plan || null,
    accountAt,
    task: c ? {
      status,
      runningSince: status === 'running' || status === 'waiting' ? runningSince.get(c.id) || c.lastUserInput : 0,
      lastDoneAt: lastDone.get(c.id) || (c.status !== 'running' ? c.lastModified : 0),
      steps: c.stepCount,
    } : null,
    unread: [...unread.entries()].map(([id, u]) => ({ id, ...u })).sort((a, b) => b.at - a.at),
    thresholds: { warn: cfg.hud.contextWarn, danger: cfg.hud.contextDanger },
    enhanced: { ...injector.status },
    error: lastError,
  };
}

// ---------------------------------------------------------------------------
// Enhanced mode bundle + injector
// ---------------------------------------------------------------------------

let bundleCache = { key: '', source: '', version: '' };
function bundle() {
  const files = [join(WEB, 'card.js'), join(WEB, 'i18n.js'), join(WEB, 'hud.js'), join(ROOT, 'i18n', 'zh-CN.json'), join(DATA, 'config.json')];
  const key = files.map((f) => { try { return statSync(f).mtimeMs; } catch { return 0; } }).join('|');
  if (key === bundleCache.key) return bundleCache;
  const read = (f) => { try { return readFileSync(f, 'utf8'); } catch { return ''; } };
  let dict = '{}';
  try { dict = JSON.stringify(JSON.parse(read(files[3]) || '{}')); } catch (e) { log('i18n/zh-CN.json is not valid JSON:', e.message); }
  const cfg = config();
  const body = [read(files[0]), read(files[1]), read(files[2])].join('\n;\n');
  const version = createHash('sha1').update(body + dict + JSON.stringify(cfg)).digest('hex').slice(0, 12);
  const source = `(() => {
  if (window.__zhHudVersion === ${JSON.stringify(version)}) {
    try { window.__zhHud && window.__zhHud.report && window.__zhHud.report(); } catch (e) {}
    return;
  }
  try { window.__zhHud && window.__zhHud.destroy && window.__zhHud.destroy(); } catch (e) {}
  try { window.__zhI18n && window.__zhI18n.destroy && window.__zhI18n.destroy(); } catch (e) {}
  window.__zhHudVersion = ${JSON.stringify(version)};
  window.__ZH_HUD_DICT__ = ${dict};
  window.__ZH_HUD_CFG__ = ${JSON.stringify({ dockBadge: cfg.dockBadge !== false, hud: cfg.hud, translate: cfg.translate })};
  try {
${body}
  } catch (e) { console.error('[zh-hud]', e); }
})();`;
  bundleCache = { key, source, version };
  return bundleCache;
}

const MISSING = join(DATA, 'missing-i18n.json');
const missing = new Set(readJson(MISSING, []));
let missingDirty = false;

function onPageEvent(session, data) {
  if (data.type === 'state') {
    viewing = {
      conv: data.conv || '',
      modelLabel: data.modelLabel || '',
      focused: !!data.focused,
      visible: !!data.visible,
      at: Date.now(),
    };
    if (viewing.conv && viewing.focused && viewing.visible) scheduleAutoSeen(viewing.conv);
    for (const cId of autoSeenTimers.keys()) {
      if (!hasFocusedVisibleSession(cId)) cancelAutoSeen(cId);
    }
    const stateKey = `${viewing.conv}|${viewing.modelLabel}`;
    if (session._stateKey !== stateKey) {
      session._stateKey = stateKey;
      pushSession(session).catch(() => {});
    }
  } else if (data.type === 'seen' && data.conv) {
    clearUnread(data.conv);
  } else if (data.type === 'missing' && Array.isArray(data.strings)) {
    for (const s of data.strings.slice(0, 500)) {
      if (typeof s === 'string' && s.length <= 220 && missing.size < 5000 && !missing.has(s)) { missing.add(s); missingDirty = true; }
    }
  } else if (data.type === 'log') {
    log('[page]', String(data.msg).slice(0, 500));
  }
}

const injector = new Injector({ bundle, onPageEvent, log });
const pushing = new Set();

async function pushSession(s) {
  if (!s || !s.ws.open || !s.bundleVersion || pushing.has(s)) return;
  pushing.add(s);
  try { await s.push(await usage(s.state.conv, s.state.modelLabel)); }
  catch (e) { log('push failed', e.message); }
  finally { pushing.delete(s); }
}

async function pushAll() {
  for (const s of injector.sessions.values()) await pushSession(s);
}

function sessionModelFor(convId) {
  let fallback = '';
  for (const s of injector.sessions.values()) {
    if (!s.ws.open || s.state.conv !== convId) continue;
    if (s.state.focused && s.state.modelLabel) return s.state.modelLabel;
    if (!fallback && s.state.modelLabel) fallback = s.state.modelLabel;
  }
  return fallback;
}

// ---------------------------------------------------------------------------
// Loops
// ---------------------------------------------------------------------------

function flushSeen() {
  if (!seenDirty) return;
  seenDirty = false;
  try {
    const entries = [...seenAt.entries()].sort((a, b) => b[1] - a[1]).slice(0, 200);
    writeFileSync(SEEN_FILE, JSON.stringify(Object.fromEntries(entries), null, 1));
  } catch {}
}

scheduleAccount(0);
await injector.tick().catch(() => {});
await poll();
setTimeout(() => { maybeAutoEnhance().catch(() => {}); }, 1500);
setInterval(poll, 2000);
setInterval(() => { if (!firstPoll) readEvents(false); }, 400);
setInterval(() => { injector.tick().catch((e) => log('tick', e.message)); }, 3000);
setInterval(() => { injector.refreshBundle().catch(() => {}); }, 2000);
setInterval(() => { pushAll().catch(() => {}); }, 1500);
setInterval(flushSeen, 2000);
setInterval(() => {
  if (!missingDirty) return;
  missingDirty = false;
  try { writeFileSync(MISSING, JSON.stringify([...missing].sort(), null, 1)); } catch {}
}, 10_000);

// ---------------------------------------------------------------------------
// HTTP routes (side pane)
// ---------------------------------------------------------------------------

const app = new SidecarApp();
const STATIC = {
  '/card.js': ['card.js', 'application/javascript'],
  '/pane.js': ['pane.js', 'application/javascript'],
  '/pane.css': ['pane.css', 'text/css'],
};
app.page('/', () => readFileSync(join(WEB, 'pane.html'), 'utf8'));
for (const [route, [file, type]] of Object.entries(STATIC)) {
  app.api(route, () => new Response(readFileSync(join(WEB, file), 'utf8'), { contentType: type, headers: { 'Cache-Control': 'no-store' } }), 'GET');
}

app.api('/api/usage', (data) => {
  const id = data.conversationId || '';
  if (id) return usage(id, sessionModelFor(id));
  const active = viewing.conv && convs.has(viewing.conv) ? viewing.conv : '';
  return usage(active, active ? sessionModelFor(active) : '');
}, 'GET');

app.api('/api/status', () => ({
  startedAt,
  osFrontmost,
  foreground: isAppInForeground(),
  enhanced: injector.status,
  targets: injector.lastTargets || [],
  sessions: [...injector.sessions.values()].map((s) => ({ url: String(s.target.url).replace(/#.*/, ''), state: s.state, version: s.bundleVersion })),
  viewing,
  unread: [...unread.entries()],
  waiting: [...waiting],
  missingCount: missing.size,
  dataDir: DATA,
  root: ROOT,
  error: lastError,
}), 'GET');

app.api('/api/config', () => config(), 'GET');

app.api('/api/config', (data) => {
  const current = readJson(join(DATA, 'config.json'), {});
  const next = deepMerge(current, data.patch || {});
  writeFileSync(join(DATA, 'config.json'), JSON.stringify(next, null, 2));
  return config();
}, 'POST');

app.api('/api/test-sound', (data) => {
  const kind = data.kind === 'ask' ? 'ask' : 'done';
  // A unique fake conversation id so the 3 s de-duplication never swallows a test.
  playAlert(kind, `test-${Date.now()}`, kind === 'ask' ? '测试：Agent 正在等你回复' : '测试：任务已结束');
  return { ok: true };
}, 'POST');

app.api('/api/test-dock-badge', async () => {
  const badged = await injector.flashDockBadge(Math.max(1, unread.size || 1), 4000);
  return { ok: badged, enhanced: injector.status.windows > 0 };
}, 'POST');

app.api('/api/seen', (data) => { if (data.conversationId) clearUnread(data.conversationId); return { ok: true }; }, 'POST');

app.api('/api/reset-hud-pos', async () => {
  const reset = await injector.resetHudPos();
  return { ok: reset, enhanced: injector.status.windows > 0 };
}, 'POST');

app.api('/api/relaunch-enhanced', async () => {
  if (injector.status.enabled && injector.status.windows > 0) {
    return { ok: true, already: true };
  }
  const mainProc = await getAntigravityMainProcess();
  try {
    writeFileSync(AUTO_ENHANCE_FILE, JSON.stringify({
      lastAttemptAt: Date.now(),
      lastAttemptPid: mainProc?.pid || 0,
    }, null, 2));
  } catch {}
  const ok = spawnEnhancedRelaunch({ silent: true });
  return { ok, already: false };
}, 'POST');

let shuttingDown = false;
async function handleShutdown(sig) {
  if (shuttingDown) return;
  shuttingDown = true;
  log(`received ${sig}, cleaning up injected HUD/i18n`);
  flushSeen();
  try { await injector.teardownAll(500); } catch {}
  process.exit(0);
}
process.once('SIGTERM', () => { handleShutdown('SIGTERM'); });
process.once('SIGINT', () => { handleShutdown('SIGINT'); });

app.run();
log('started; data dir', DATA, 'root', ROOT);
