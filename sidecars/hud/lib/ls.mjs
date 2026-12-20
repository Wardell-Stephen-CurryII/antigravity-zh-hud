// Data layer: talks to the local Antigravity language server (read-only RPCs)
// and turns its responses into the compact "usage" object the HUD renders.
//
// RPCs used (all read-only):
//   GetAllCascadeTrajectories            conversation list, status, titles
//   GetCascadeTrajectorySteps            tail of steps (detect "waiting for you")
//   GetCascadeTrajectoryGeneratorMetadata context window + token usage per model call
//   GetUserStatus                        plan, credits, per-model quota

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

const genCache = new Map(); // convId -> {count, last, stepCount}

async function genAt(convId, offset) {
  const res = await rpc('GetCascadeTrajectoryGeneratorMetadata', {
    cascadeId: convId,
    generatorMetadataOffset: offset,
  }, 15000);
  return res.generatorMetadata || [];
}

/** Last chat-model generator metadata of a conversation (cheap incremental fetch). */
export async function lastGenerator(convId, stepCount) {
  let c = genCache.get(convId);
  if (c && c.stepCount === stepCount) return c.last;
  if (c && stepCount < c.stepCount) { genCache.delete(convId); c = undefined; } // reverted
  let count = c?.count || 0;
  let list = [];
  if (count > 0) {
    list = await genAt(convId, count);
    if (list.length) count += list.length;
  } else {
    // Unknown count: probe backwards from stepCount so long conversations do
    // not transfer every prompt section ever sent.
    let back = 2;
    let hi = Math.max(1, stepCount);
    for (;;) {
      const off = Math.max(0, hi - back);
      list = await genAt(convId, off);
      if (list.length || off === 0) { count = off + list.length; break; }
      back *= 2;
    }
  }
  let last = c?.last || null;
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i]?.chatModel) { last = list[i].chatModel; break; }
  }
  genCache.set(convId, { count, last, stepCount });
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

export async function fetchAccount() {
  const res = await rpc('GetUserStatus', {}, 15000);
  const us = res.userStatus || {};
  const configs = us.cascadeModelConfigData?.clientModelConfigs || [];
  const models = new Map(); // modelId -> {label, family, pct, reset}
  const pools = new Map();  // key -> {families:Set, pct, reset}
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
    if (!pools.has(key)) pools.set(key, { families: new Set(), pct: entry.pct, reset: entry.reset });
    pools.get(key).families.add(entry.family);
  }
  const poolList = [...pools.values()].map((p) => {
    const fams = [...p.families];
    const heads = [...new Set(fams.map((f) => f.split(/\s+/)[0]))];
    // Orchestrator runs on Gemini models and shares its pool.
    const name = heads.includes('Gemini') ? 'Gemini' : heads.join(' · ');
    return { name, families: fams, pct: p.pct, reset: p.reset };
  }).sort((a, b) => a.name.localeCompare(b.name));
  const ps = us.planStatus || {};
  return {
    plan: {
      name: us.userTier?.name || ps.planInfo?.planName || '',
      promptCredits: ps.availablePromptCredits ?? null,
      flowCredits: ps.availableFlowCredits ?? null,
      monthlyPromptCredits: ps.planInfo?.monthlyPromptCredits ?? null,
      monthlyFlowCredits: ps.planInfo?.monthlyFlowCredits ?? null,
    },
    models,
    pools: poolList,
  };
}

/** Quota entry for the model a conversation uses; falls back by label. */
export function quotaFor(account, model) {
  if (!account || !model) return null;
  let m = model.id ? account.models.get(model.id) : null;
  if (!m && model.label) {
    for (const v of account.models.values()) if (v.label === model.label) { m = v; break; }
  }
  if (!m || m.pct === null) return null;
  const pool = account.pools.find((p) => p.families.includes(m.family) && p.reset === m.reset);
  return { pct: m.pct, reset: m.reset, pool: pool?.name || m.family };
}
