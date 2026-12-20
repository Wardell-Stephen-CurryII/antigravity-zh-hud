// Data layer: talks to the local Antigravity language server (read-only RPCs)
// and turns its responses into the compact "usage" object the HUD renders.
//
// RPCs used (all read-only):
//   GetAllCascadeTrajectories            conversation list, status, titles
//   GetCascadeTrajectorySteps            tail of steps (detect "waiting for you")
//   GetCascadeTrajectoryGeneratorMetadata context window + token usage per model call
//   GetUserStatus                        plan, credits, model list (+ legacy per-model quota)
//   RetrieveUserQuotaSummary             5-hour / weekly limits per model group; this is
//                                        exactly what Settings > Models shows in the app

const LS = process.env.ANTIGRAVITY_LS_ADDRESS;
const CSRF = process.env.ANTIGRAVITY_CSRF_TOKEN;

export async function rpc(method, body = {}, timeoutMs = 8000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(`http://${LS}/exa.language_server_pb.LanguageServerService/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-codeium-csrf-token': CSRF },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
    const text = await r.text();
    if (!r.ok) throw new Error(`${method} ${r.status}: ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : {};
  } finally {
    clearTimeout(t);
  }
}

const num = (v) => (v === undefined || v === null || v === '' ? 0 : Number(v) || 0);
const ms = (iso) => (iso ? Date.parse(iso) || 0 : 0);

// ---------------------------------------------------------------------------
// Conversations
// ---------------------------------------------------------------------------

/** Map<convId, {id,title,status,stepCount,lastModified,lastUserInput,lastView,parent,root,reason}> */
export async function fetchConversations() {
  const res = await rpc('GetAllCascadeTrajectories', {});
  const out = new Map();
  for (const [id, s] of Object.entries(res.trajectorySummaries || {})) {
    const md = s.trajectoryMetadata || {};
    out.set(id, {
      id,
      title: s.annotations?.title || s.summary || '',
      status: (s.status || '').replace('CASCADE_RUN_STATUS_', '').toLowerCase(), // running | idle | ...
      stepCount: num(s.stepCount),
      lastModified: ms(s.lastModifiedTime),
      lastUserInput: ms(s.lastUserInputTime),
      lastView: ms(s.annotations?.lastUserViewTime),
      parent: md.parentConversationId || '',
      root: md.rootConversationId || '',
      reason: (s.latestExecutorTerminationReason || '').replace('EXECUTOR_TERMINATION_REASON_', ''),
      created: ms(s.createdTime),
    });
  }
  return out;
}

/** True when one of the last few steps waits for the user (approval / question). */
export async function isWaiting(convId, stepCount) {
  const res = await rpc('GetCascadeTrajectorySteps', {
    cascadeId: convId,
    stepOffset: Math.max(0, stepCount - 4),
  });
  return (res.steps || []).some((s) => s.status === 'CORTEX_STEP_STATUS_WAITING');
}

// ---------------------------------------------------------------------------
// Context window (last generator metadata), cached per conversation
// ---------------------------------------------------------------------------

const genCache = new Map(); // convId -> {count, last, stepCount, lastModified, settled}

async function genAt(convId, offset) {
  const res = await rpc('GetCascadeTrajectoryGeneratorMetadata', {
    cascadeId: convId,
    generatorMetadataOffset: offset,
  }, 15000);
  return res.generatorMetadata || [];
}

/** Last chat-model generator metadata of a conversation (cheap incremental fetch). */
export async function lastGenerator(convOrId, legacyStepCount) {
  const conv = typeof convOrId === 'string'
    ? { id: convOrId, stepCount: num(legacyStepCount), lastModified: 0, status: '' }
    : convOrId;
  const convId = conv?.id;
  if (!convId) return null;
  const stepCount = num(conv.stepCount);
  const lastModified = num(conv.lastModified);
  const running = conv.status === 'running';

  let c = genCache.get(convId);
  // Only freeze the cache once idle and settled (>3s past lastModified) with
  // unchanged stepCount + lastModified. While a turn is running, stepCount
  // increments BEFORE the new turn's generatorMetadata is appended (and the
  // tail entry can also update in place as streaming finishes).
  if (
    c && !running && c.settled
    && c.stepCount === stepCount
    && c.lastModified === lastModified
  ) {
    return c.last;
  }
  if (c && stepCount < c.stepCount) { genCache.delete(convId); c = undefined; } // reverted

  let count = c?.count || 0;
  let last = c?.last || null;
  let list = [];
  let needProbe = count <= 0;

  if (!needProbe) {
    // Re-read from count - 1 to catch both appended entries and in-place
    // updates to the latest generatorMetadata item.
    const off = Math.max(0, count - 1);
    list = await genAt(convId, off);
    if (list.length > 0) {
      count = off + list.length;
    } else if (off > 0) {
      // Trajectory shrank or was reset: fall back to a fresh backward probe.
      needProbe = true;
      count = 0;
      last = null;
    }
  }

  if (needProbe) {
    // Unknown count: probe backwards from stepCount so long conversations do
    // not transfer every prompt section ever sent. Keep backing off until we
    // see an actual chatModel entry (skipping trailing auxiliary metadata).
    let back = 2;
    const hi = Math.max(1, stepCount);
    let totalCount = 0;
    for (;;) {
      const off = Math.max(0, hi - back);
      list = await genAt(convId, off);
      if (list.length) totalCount = Math.max(totalCount, off + list.length);
      if (list.some((x) => x?.chatModel) || off === 0) {
        count = totalCount || (off + list.length);
        break;
      }
      back *= 2;
    }
  }

  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i]?.chatModel) { last = list[i].chatModel; break; }
  }

  const settled = !running && lastModified > 0 && (Date.now() - lastModified > 3000);
  genCache.set(convId, { count, last, stepCount, lastModified, settled });
  if (genCache.size > 50) genCache.delete(genCache.keys().next().value);
  return last;
}

export function contextFrom(chatModel) {
  if (!chatModel) return null;
  const cw = chatModel.chatStartMetadata?.contextWindowMetadata || {};
  const used = num(cw.estimatedTokensUsed);
  const max = num(cw.maxContextTokens);
  const groups = (cw.tokenBreakdown?.groups || [])
    .map((g) => ({ name: g.name || '', tokens: num(g.numTokens) }))
    .filter((g) => g.tokens > 0)
    .sort((a, b) => b.tokens - a.tokens);
  const usage = (chatModel.retryInfos || []).slice(-1)[0]?.usage || {};
  return {
    model: { id: chatModel.model || '', label: chatModel.modelDisplayName || '' },
    context: { used, max, pct: max ? used / max : 0, groups },
    lastTurn: {
      input: num(usage.inputTokens),
      output: num(usage.outputTokens),
      cacheRead: num(usage.cacheReadTokens),
      cacheWrite: num(usage.cacheCreationTokens || usage.cacheWriteTokens),
    },
  };
}

// ---------------------------------------------------------------------------
// Plan + quota
// ---------------------------------------------------------------------------

const family = (label) => String(label || '').replace(/\s*\([^)]*\)\s*$/, '').trim();

// RetrieveUserQuotaSummary.response =
//   { groups: [{ displayName: 'Gemini Models', description: 'Models within this group: A, B, ...',
//                buckets: [{ bucketId: 'gemini-5h', displayName: 'Five Hour Limit Remaining',
//                            window: '5h' | 'weekly' | 'daily' | '<n><s|m|h|d>',
//                            remainingFraction, resetTime, description, disabled }] }],
//     description, bankedResets, modelAvailabilities }
// The app renders each bucket as `${Math.round(remainingFraction * 100)}%`.

const UNIT_S = { s: 1, m: 60, h: 3600, d: 86400 };
const UNIT_ZH = { s: '秒', m: '分钟', h: '小时', d: '天' };

/** Mirrors the app's own window parser: 'daily' | 'weekly' | '<n><s|m|h|d>'. */
function parseWindow(w) {
  const s = String(w || '').trim().toLowerCase();
  if (s === 'daily') return { id: 'daily', label: '每日额度', seconds: 86400 };
  if (s === 'weekly') return { id: 'weekly', label: '每周额度', seconds: 604800 };
  const m = s.match(/^(\d+)([smhd])$/);
  if (!m) return null;
  const n = Number(m[1]);
  const id = s === '5h' ? 'fiveHour' : s;
  return { id, label: `${n} ${UNIT_ZH[m[2]]}额度`, seconds: n * UNIT_S[m[2]] };
}

/** 'Gemini Models' -> 'Gemini', 'Claude and GPT models' -> 'Claude · GPT'. */
function scopeName(displayName) {
  const s = String(displayName || '').replace(/\s+models?\s*$/i, '').trim();
  return s.split(/\s+and\s+|\s*[,&/]\s*/i).filter(Boolean).join(' · ') || String(displayName || '');
}

function groupModels(description) {
  const m = String(description || '').match(/models within this group:\s*(.+)$/i);
  return m ? m[1].split(/\s*,\s*/).map((x) => x.trim().replace(/\.$/, '')).filter(Boolean) : [];
}

function parseQuotaSummary(res) {
  const r = res?.response || res || {};
  const groups = [];
  for (const g of r.groups || []) {
    const scope = scopeName(g.displayName);
    const limits = [];
    for (const b of g.buckets || []) {
      if (!b.displayName) continue; // the app skips these too
      const w = parseWindow(b.window);
      const rf = b.remainingFraction ?? b.remaining?.remainingFraction;
      limits.push({
        id: w?.id || b.bucketId || String(b.window || ''),
        label: w?.label || b.displayName,
        remaining: rf === undefined ? null : num(rf),
        reset: ms(b.resetTime),
        scope,
        group: g.displayName || '',
        bucketId: b.bucketId || '',
        window: b.window || '',
        windowSeconds: w?.seconds || 0,
        appLabel: b.displayName,
        description: b.description || '',
        disabled: !!b.disabled,
      });
    }
    limits.sort((a, b) => (a.windowSeconds || 1e12) - (b.windowSeconds || 1e12));
    groups.push({ name: scope, displayName: g.displayName || '', families: groupModels(g.description), limits });
  }
  return { groups, description: r.description || '', overageEnabled: !!res?.overageInfo?.enabled };
}

/** The most constraining (lowest remaining) enabled limit; ties -> the one resetting later. */
function binding(limits) {
  let best = null;
  for (const l of limits) {
    if (l.disabled || l.remaining === null) continue;
    if (!best || l.remaining < best.remaining || (l.remaining === best.remaining && l.reset > best.reset)) best = l;
  }
  return best;
}

export async function fetchAccount({ force = false } = {}) {
  const [res, qs] = await Promise.all([
    rpc('GetUserStatus', {}, 15000),
    rpc('RetrieveUserQuotaSummary', force ? { forceRefresh: true } : {}, 15000).catch((e) => ({ __error: e.message })),
  ]);
  const us = res.userStatus || {};
  const configs = us.cascadeModelConfigData?.clientModelConfigs || [];
  const models = new Map(); // modelId -> {label, family, pct, reset}
  const legacy = new Map(); // key -> {families:Set, pct, reset}
  for (const c of configs) {
    const id = c.modelOrAlias?.model || c.modelId || '';
    const q = c.quotaInfo;
    const entry = {
      label: c.label || id,
      family: family(c.label),
      pct: q ? num(q.remainingFraction) : null,
      reset: q ? ms(q.resetTime) : 0,
    };
    if (id) models.set(id, entry);
    if (!q) continue;
    const key = `${q.resetTime || ''}|${q.remainingFraction ?? ''}`;
    if (!legacy.has(key)) legacy.set(key, { families: new Set(), pct: entry.pct, reset: entry.reset });
    legacy.get(key).families.add(entry.family);
  }
  const poolList = [...legacy.values()].map((p) => {
    const fams = [...p.families];
    const heads = [...new Set(fams.map((f) => f.split(/\s+/)[0]))];
    // Orchestrator runs on Gemini models and shares its pool.
    const name = heads.includes('Gemini') ? 'Gemini' : heads.join(' · ');
    return { name, families: fams, pct: p.pct, reset: p.reset };
  }).sort((a, b) => a.name.localeCompare(b.name));
  // Prefer the quota summary (what the app shows); keep the legacy pools as fallback.
  let summary = null;
  let summaryError = '';
  if (qs && !qs.__error) summary = parseQuotaSummary(qs);
  else summaryError = qs?.__error || '';
  let pools = poolList;
  let limits = [];
  if (summary?.groups.length) {
    limits = summary.groups.flatMap((g) => g.limits);
    pools = summary.groups.map((g) => {
      const b = binding(g.limits);
      return {
        name: g.name,
        group: g.displayName,
        families: g.families,
        pct: b ? b.remaining : null,
        reset: b ? b.reset : 0,
        binding: b?.id || '',
        limits: g.limits,
      };
    });
  }
  const ps = us.planStatus || {};
  return {
    summary,
    summaryError,
    limits,
    quotaNote: summary?.description || '',
    plan: {
      name: us.userTier?.name || ps.planInfo?.planName || '',
      promptCredits: ps.availablePromptCredits ?? null,
      flowCredits: ps.availableFlowCredits ?? null,
      monthlyPromptCredits: ps.planInfo?.monthlyPromptCredits ?? null,
      monthlyFlowCredits: ps.planInfo?.monthlyFlowCredits ?? null,
    },
    models,
    pools,
  };
}

/** Summary group a model belongs to: by listed family, then by legacy reset time, then by vendor. */
function groupFor(summary, m) {
  const groups = summary?.groups || [];
  if (!groups.length || !m) return null;
  const fam = m.family.toLowerCase();
  const label = String(m.label || '').toLowerCase();
  let g = groups.find((x) => x.families.some((f) => f.toLowerCase() === fam || f.toLowerCase() === label));
  if (g) return g;
  if (m.reset) g = groups.find((x) => x.limits.some((l) => l.reset === m.reset));
  if (g) return g;
  const head = fam.split(/\s+/)[0];
  return groups.find((x) => head && x.displayName.toLowerCase().includes(head)) || null;
}

const EFFORT_ALIASES = {
  none: 'none', '无': 'none',
  minimal: 'minimal', '极低': 'minimal', '最低': 'minimal',
  low: 'low', '低': 'low',
  medium: 'medium', '中': 'medium', '中等': 'medium',
  high: 'high', '高': 'high',
  xhigh: 'xhigh', 'extra high': 'xhigh', extra: 'xhigh', '极高': 'xhigh', '超高': 'xhigh',
  max: 'max', '最大': 'max',
  thinking: 'thinking', '思考': 'thinking',
};
const EFFORT_PAT = '(?:extra\\s+high|xhigh|minimal|medium|thinking|none|low|high|extra|max|极高|超高|极低|最低|中等|最大|思考|无|低|中|高)';
const PAREN_EFFORT_RE = new RegExp(`^(.*?)\\s*\\((${EFFORT_PAT})(?:\\s+thinking)?\\)\\s*$`, 'i');
const SPACE_EFFORT_RE = new RegExp(`^(.*?)\\s+(${EFFORT_PAT})\\s*$`, 'i');

function parseModelLabel(raw) {
  // Drop optional trailing context-window suffix like " · 1M" / " · 200k" / " · Standard".
  const clean = String(raw || '').replace(/\s*[·•]\s*(?:\d+(?:\.\d+)?\s*[kKmM]|standard|extended|标准|扩展)\s*$/i, '').trim();
  if (!clean) return { clean: '', base: '', effort: '' };
  let m = clean.match(PAREN_EFFORT_RE);
  if (m) return { clean, base: m[1].trim(), effort: EFFORT_ALIASES[m[2].toLowerCase().replace(/\s+/g, ' ')] || '' };
  m = clean.match(SPACE_EFFORT_RE);
  if (m) return { clean, base: m[1].trim(), effort: EFFORT_ALIASES[m[2].toLowerCase().replace(/\s+/g, ' ')] || '' };
  return { clean, base: clean, effort: '' };
}

/** Resolve a UI model-picker label (EN or ZH, e.g. "Gemini Neon Extra High") to an account model. */
export function resolveModelByLabel(account, rawLabel) {
  if (!account || !rawLabel) return null;
  const parsed = parseModelLabel(rawLabel);
  if (!parsed.clean) return null;
  const cleanLo = parsed.clean.toLowerCase();
  const baseLo = parsed.base.toLowerCase();

  for (const [id, v] of account.models.entries()) {
    if (v.label.toLowerCase() === cleanLo) return { id, label: v.label };
  }
  let familyHit = null;
  for (const [id, v] of account.models.entries()) {
    const vp = parseModelLabel(v.label);
    if (vp.base.toLowerCase() !== baseLo && v.family.toLowerCase() !== baseLo) continue;
    if (parsed.effort && vp.effort === parsed.effort) return { id, label: v.label };
    if (!familyHit) familyHit = { id, label: v.label };
  }
  if (familyHit) return familyHit;

  if (/^orchestrator\b/i.test(parsed.clean)) {
    for (const [id, v] of account.models.entries()) {
      if (!/^orchestrator\b/i.test(v.label)) continue;
      const inner = v.label.match(/\(([^)]+)\)/)?.[1];
      if (inner && cleanLo.includes(inner.toLowerCase())) return { id, label: v.label };
      if (!familyHit) familyHit = { id, label: v.label };
    }
    if (familyHit) return familyHit;
  }

  let best = null;
  for (const [id, v] of account.models.entries()) {
    const fam = v.family.toLowerCase();
    if (!fam || fam.length < 4 || !cleanLo.includes(fam)) continue;
    const vp = parseModelLabel(v.label);
    const score = fam.length * 10 + (parsed.effort && vp.effort === parsed.effort ? 5 : 0);
    if (!best || score > best.score) best = { id, label: v.label, score };
  }
  return best ? { id: best.id, label: best.label } : null;
}

/** Quota entry for the model a conversation uses; falls back by label. */
export function quotaFor(account, model) {
  if (!account || !model) return null;
  let m = model.id ? account.models.get(model.id) : null;
  if (!m && model.label) {
    for (const v of account.models.values()) if (v.label === model.label) { m = v; break; }
  }
  if (!m && model.label) m = { label: model.label, family: family(model.label), pct: null, reset: 0 };
  if (!m) return null;
  const g = groupFor(account.summary, m);
  if (g) {
    const b = binding(g.limits);
    if (b) {
      return {
        pct: b.remaining,
        reset: b.reset,
        pool: g.name,
        scope: g.name,
        group: g.displayName,
        binding: b.id,
        bindingLabel: b.label,
        limits: g.limits,
        source: 'summary',
      };
    }
  }
  if (m.pct === null) return null;
  const pool = account.pools.find((p) => p.families.includes(m.family) && p.reset === m.reset);
  return { pct: m.pct, reset: m.reset, pool: pool?.name || m.family, limits: [], source: 'status' };
}
