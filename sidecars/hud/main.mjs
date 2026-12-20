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
import { spawn } from 'node:child_process';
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
  sound: { done: 'assets/sounds/task-done.wav', ask: 'assets/sounds/need-input.wav', volume: 1 },
  banner: 'background',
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
let account = null;
let accountAt = 0;
let accountTimer = null;
let viewing = { conv: '', modelLabel: '', focused: false, visible: false, at: 0 };
let lastError = '';
const startedAt = Date.now();

const rootOf = (c) => (c.parent ? (c.root || c.parent) : c.id);

function markUnread(conv, kind) {
  const c = convs.get(conv);
  if (kind === 'done' && viewing.conv === conv && viewing.focused && viewing.visible) return;
  unread.set(conv, { kind, at: Date.now(), title: c?.title || '' });
}

function clearUnread(conv, kind) {
  const u = unread.get(conv);
  if (u && (!kind || u.kind === kind)) unread.delete(conv);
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
    if (ev.reason === 'SIDECAR' || !ev.conv || String(ev.conv).startsWith('test-')) continue;
    if (ev.kind === 'ask') lastHookAsk.set(ev.conv, ev.ts);
    if (initial && Date.now() - ev.ts > 2 * 3600_000) continue;
    const c = convs.get(ev.conv);
    if (c && c.lastView > ev.ts) continue;
    if (c && c.parent) continue;
    if (ev.kind === 'ask') { if (c && c.status === 'running') markUnread(ev.conv, 'ask'); }
    else if (!c || c.status !== 'running') markUnread(ev.conv, 'done');
    if (ev.kind === 'done') scheduleAccount(2000, true);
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
    convs = await fetchConversations();
    lastError = '';
    const now = Date.now();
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
        if (isRoot && c.reason !== 'USER_CANCELED') { markUnread(c.id, 'done'); scheduleAccount(2000, true); }
      }
      // Viewed in the app after it finished: no dot.
      const u = unread.get(c.id);
      if (u && c.lastView && c.lastView > u.at + 1000) unread.delete(c.id);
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
  window.__ZH_HUD_CFG__ = ${JSON.stringify({ hud: cfg.hud, translate: cfg.translate })};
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
    if (viewing.conv && viewing.focused && viewing.visible) clearUnread(viewing.conv, 'done');
    const stateKey = `${viewing.conv}|${viewing.modelLabel}`;
    if (session._stateKey !== stateKey) {
      session._stateKey = stateKey;
      pushSession(session).catch(() => {});
    }
  } else if (data.type === 'seen' && data.conv) {
    clearUnread(data.conv);
  } else if (data.type === 'missing' && Array.isArray(data.strings)) {
    for (const s of data.strings.slice(0, 500)) {
      if (typeof s === 'string' && s.length <= 120 && missing.size < 5000 && !missing.has(s)) { missing.add(s); missingDirty = true; }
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

scheduleAccount(0);
await poll();
setInterval(poll, 2000);
setInterval(() => { injector.tick().catch((e) => log('tick', e.message)); }, 3000);
setInterval(() => { injector.refreshBundle().catch(() => {}); }, 2000);
setInterval(() => { pushAll().catch(() => {}); }, 1500);
setInterval(() => {
  if (!missingDirty) return;
  missingDirty = false;
  try { writeFileSync(MISSING, JSON.stringify([...missing].sort(), null, 1)); } catch {}
}, 10_000);
injector.tick().catch(() => {});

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

app.api('/api/seen', (data) => { if (data.conversationId) clearUnread(data.conversationId); return { ok: true }; }, 'POST');

app.run();
log('started; data dir', DATA, 'root', ROOT);
