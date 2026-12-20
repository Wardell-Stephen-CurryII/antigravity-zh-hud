/* Shared renderer for the usage card (side pane + in-app floating HUD).
 * Plain script, no modules: defines window.ZhHudCard.
 *
 * Data contract (see dev/sample-usage.json):
 *   d.limits       = [{ id: 'fiveHour'|'weekly', label, remaining: 0..1, reset: epochMs, scope: 'Gemini'|'Claude' }]
 *   d.quota.limits = same shape, current model's group only
 * Falls back to the legacy d.quota { pct, reset, pool } / d.pools when limits are absent. */
(function () {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function tok(n) {
    n = Number(n) || 0;
    if (n < 1000) return String(n);
    if (n < 1e6) return (n / 1000).toFixed(n < 10000 ? 1 : 0).replace(/\.0$/, '') + 'k';
    return (n / 1e6).toFixed(n < 1e7 ? 2 : 1).replace(/\.?0+$/, '') + 'M';
  }
  // Whole percentages use Math.round so they match Antigravity's Settings > Models page.
  const pct = (f, digits = 0) => (f === null || f === undefined ? '—' : digits ? (Math.max(0, f) * 100).toFixed(digits) + '%' : Math.round(Math.max(0, f) * 100) + '%');

  function clock(ms) {
    if (!ms) return '';
    const d = new Date(ms), now = new Date();
    const hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diff = Math.round((day(d) - day(now)) / 86400000);
    if (diff === 0) return hm;
    if (diff === 1) return `明天 ${hm}`;
    if (diff === -1) return `昨天 ${hm}`;
    const wk = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()];
    if (diff > 1 && diff < 7) return `${wk} ${hm}`;
    return `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
  }
  function span(msLeft) {
    const m = Math.round(msLeft / 60000);
    if (m <= 0) return '即将';
    if (m < 60) return `${m} 分钟`;
    const h = Math.floor(m / 60), r = m % 60;
    if (h < 48) return r ? `${h} 小时 ${r} 分` : `${h} 小时`;
    return `${Math.floor(h / 24)} 天 ${h % 24} 小时`;
  }
  /** Tight countdown for inline use: "3小时18分" / "2天5小时". */
  function spanShort(msLeft) {
    const m = Math.round(msLeft / 60000);
    if (m <= 0) return '即将';
    if (m < 60) return `${m}分钟`;
    const h = Math.floor(m / 60), r = m % 60;
    if (h < 24) return r ? `${h}小时${r}分` : `${h}小时`;
    return h % 24 ? `${Math.floor(h / 24)}天${h % 24}小时` : `${Math.floor(h / 24)}天`;
  }
  function elapsed(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}`;
  }
  function ago(ms) {
    const m = Math.round((Date.now() - ms) / 60000);
    if (m < 1) return '刚刚';
    if (m < 60) return `${m} 分钟前`;
    return clock(ms);
  }

  function level(f, warn, danger) {
    if (f === null || f === undefined) return 'none';
    if (f >= danger) return 'danger';
    if (f >= warn) return 'warn';
    return 'ok';
  }
  // Quota is "remaining": low remaining is bad.
  const quotaLevel = (rem) => (rem === null || rem === undefined ? 'none' : rem <= 0.05 ? 'danger' : rem <= 0.2 ? 'warn' : 'ok');

  const GROUP_ZH = {
    'System Prompt': '系统提示', 'Tools': '工具', 'Skills': '技能', 'Plugins': '插件', 'Subagents': '子智能体',
    'Chat Messages': '对话', 'Rules': '规则', 'Memories': '记忆', 'Files': '文件', 'MCP': 'MCP', 'Workflows': '工作流',
  };
  // Tuned to read well on both the dark (#131317) and light card surfaces.
  const GROUP_COLORS = {
    'Chat Messages': '#4C8DFF', 'Tools': '#A07CFE', 'System Prompt': '#2EC4B6', 'Skills': '#F0B429',
    'Plugins': '#F06BA8', 'Subagents': '#8FA3BF', 'Rules': '#7BC86C', 'Memories': '#E58A5B', 'Files': '#5BC0EB', 'MCP': '#C792EA', 'Workflows': '#B4C454',
  };
  const FALLBACK_COLORS = ['#4C8DFF', '#A07CFE', '#2EC4B6', '#F0B429', '#F06BA8', '#8FA3BF', '#7BC86C', '#E58A5B'];
  const groupColor = (name, i) => GROUP_COLORS[name] || FALLBACK_COLORS[i % FALLBACK_COLORS.length];

  const STATUS = {
    running: ['运行中', 'run'],
    waiting: ['等你确认', 'ask'],
    idle: ['空闲', 'idle'],
    none: ['无对话', 'idle'],
  };

  // ---- icons (inline, stroke = currentColor) ------------------------------------
  const svg = (body, cls = '', size = 12, fill = false) =>
    `<svg class="zh-ic ${cls}" width="${size}" height="${size}" viewBox="0 0 16 16" fill="${fill ? 'currentColor' : 'none'}" stroke="${fill ? 'none' : 'currentColor'}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  const IC = {
    reset: (s) => svg('<path d="M13.2 9.2A5.3 5.3 0 1 1 11.7 4"/><path d="M12.4 1.9v2.6H9.8"/>', '', s || 11),
    chev: () => svg('<path d="M6 3.5 10.5 8 6 12.5"/>', 'zh-chev', 12),
    warn: () => svg('<path d="M8 2.2 14.3 13.3H1.7Z"/><path d="M8 6.6v3"/><path d="M8 11.7h.01"/>', '', 14),
    spark: () => svg('<path d="M8 1c.5 3.6 2.4 5.6 6 6.2v1.6c-3.6.6-5.5 2.6-6 6.2h-.1c-.5-3.6-2.4-5.6-6-6.2V7.2c3.6-.6 5.5-2.6 6-6.2Z"/>', 'zh-spark', 10, true),
  };

  // ---- quota normalisation ------------------------------------------------------
  const LIMIT_SHORT = { fiveHour: '5 小时', daily: '每日', weekly: '每周', monthly: '每月', quota: '剩余' };
  const LIMIT_FULL = { fiveHour: '5 小时额度', daily: '每日额度', weekly: '每周额度', monthly: '每月额度', quota: '额度剩余' };
  const ORDER = { fiveHour: 0, daily: 1, weekly: 2, monthly: 3, quota: 4 };
  const byOrder = (a, b) => (ORDER[a.id] ?? 9) - (ORDER[b.id] ?? 9);
  const limitShort = (l) => LIMIT_SHORT[l.id] || String(l.label || '额度').replace(/额度$/, '').trim() || '额度';
  const limitFull = (l) => l.label || LIMIT_FULL[l.id] || '额度';

  function normLimit(l, scope) {
    const r = typeof l.remaining === 'number' ? l.remaining : typeof l.pct === 'number' ? l.pct : null;
    return { id: l.id || 'quota', label: l.label || '', remaining: l.disabled ? null : r, reset: Number(l.reset) || 0, scope: l.scope || scope || '', disabled: !!l.disabled };
  }
  /** Limits of the current model's group, ordered (5 h first). */
  function currentLimits(d) {
    const q = d?.quota;
    if (q?.limits?.length) return q.limits.map((l) => normLimit(l, q.pool)).sort(byOrder);
    if (d?.limits?.length && q?.pool) {
      const m = d.limits.filter((l) => l.scope === q.pool);
      if (m.length) return m.map((l) => normLimit(l)).sort(byOrder);
    }
    if (q && (q.pct !== undefined || q.reset)) return [normLimit({ id: 'quota', remaining: q.pct, reset: q.reset }, q.pool)];
    return [];
  }
  /** All model groups: [{ scope, families, limits }]. */
  function quotaGroups(d) {
    const fam = {};
    for (const p of d?.pools || []) fam[p.name] = p.families || [];
    const groups = new Map();
    if (d?.limits?.length) {
      for (const l of d.limits) {
        const s = l.scope || '其他';
        if (!groups.has(s)) groups.set(s, []);
        groups.get(s).push(normLimit(l));
      }
    } else if ((d?.pools || []).some((p) => p.limits?.length)) {
      for (const p of d.pools) groups.set(p.name, (p.limits?.length ? p.limits : [{ id: 'quota', remaining: p.pct, reset: p.reset }]).map((l) => normLimit(l, p.name)));
    } else {
      for (const p of d?.pools || []) groups.set(p.name, [normLimit({ id: 'quota', remaining: p.pct, reset: p.reset }, p.name)]);
    }
    return [...groups].map(([scope, limits]) => ({ scope, families: fam[scope] || [], limits: limits.sort(byOrder) }));
  }
  /** The limit that binds first: the backend's `binding` hint, else lowest remaining. */
  function bindingLimit(list, hint) {
    if (hint) { const h = list.find((l) => l.id === hint && l.remaining !== null); if (h) return h; }
    let best = null;
    for (const l of list) if (l.remaining !== null && (!best || l.remaining < best.remaining - 1e-9)) best = l;
    return best || list[0] || null;
  }

  // ---- primitives ---------------------------------------------------------------
  const clamp01 = (f) => Math.max(0, Math.min(1, Number(f) || 0));
  function ring(f, lvl, size = 14, stroke = 2, kind = '') {
    const r = (size - stroke) / 2, c = 2 * Math.PI * r, v = clamp01(f), h = size / 2;
    return `<svg class="zh-ring zh-${lvl}${kind ? ' zh-ring-' + kind : ''}" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">`
      + `<circle class="zh-ring-t" cx="${h}" cy="${h}" r="${r}" stroke-width="${stroke}"/>`
      + (v > 0.004 ? `<circle class="zh-ring-f" cx="${h}" cy="${h}" r="${r}" stroke-width="${stroke}" stroke-dasharray="${(c * v).toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 ${h} ${h})"/>` : '')
      + '</svg>';
  }
  const meter = (f, lvl, cls = '') => `<div class="zh-meter ${cls} zh-${lvl}"><i style="width:${(clamp01(f) * 100).toFixed(1)}%"></i></div>`;
  const resetText = (reset) => (reset ? `${span(reset - Date.now())}后重置 · ${clock(reset)}` : '');

  // ---- sections -----------------------------------------------------------------
  function header(d) {
    const title = d.conversation?.title || (d.conversation ? '当前对话' : '暂无对话');
    const t = d.task || { status: d.conversation ? 'idle' : 'none' };
    const [label, cls] = STATUS[t.status] || STATUS.idle;
    let meta = '';
    if ((t.status === 'running' || t.status === 'waiting') && t.runningSince) meta = `<span class="zh-meta" data-since="${Number(t.runningSince)}">${elapsed(Date.now() - t.runningSince)}</span>`;
    else if (t.lastDoneAt) meta = `<span class="zh-meta">上次完成 ${esc(clock(t.lastDoneAt))}</span>`;
    const model = d.model?.label ? `<span class="zh-model" title="当前模型：${esc(d.model.label)}">${IC.spark()}<span>${esc(d.model.label)}</span></span>` : '';
    return `<header class="zh-hd"><div class="zh-title" title="${esc(title)}">${esc(title)}</div>`
      + `<div class="zh-hd-row"><span class="zh-st zh-${cls}"><i></i>${label}</span>${meta}${model}</div></header>`;
  }

  function contextSection(d, th) {
    const c = d.context;
    if (!(c && c.max)) {
      return '<section class="zh-sec"><div class="zh-sh"><span>上下文</span></div><div class="zh-empty">发送第一条消息后显示</div></section>';
    }
    const lvl = level(c.pct, th.warn, th.danger);
    const out = ['<section class="zh-sec">'];
    const left = Math.max(0, c.max - c.used);
    out.push(`<div class="zh-row"><span class="zh-row-l">上下文</span><span class="zh-row-m">${tok(c.used)} / ${tok(c.max)}</span><span class="zh-row-v zh-${lvl}-t">${pct(c.pct, 1)}</span></div>`);
    const groups = (c.groups || []).filter((g) => g.tokens > 0);
    const fill = (clamp01(c.pct) * 100).toFixed(2);
    if (groups.length) {
      out.push(`<div class="zh-ctx zh-${lvl}" role="img" aria-label="上下文已用 ${pct(c.pct, 1)}"><div class="zh-ctx-fill" style="width:${fill}%">`
        + groups.map((g, i) => `<i style="flex-grow:${g.tokens};background:${groupColor(g.name, i)}" title="${esc(GROUP_ZH[g.name] || g.name)} ${tok(g.tokens)}"></i>`).join('')
        + '</div></div>');
      out.push('<div class="zh-legend">' + groups.map((g, i) => `<span><i style="background:${groupColor(g.name, i)}"></i><em>${esc(GROUP_ZH[g.name] || g.name)}</em><b>${tok(g.tokens)}</b></span>`).join('') + '</div>');
    } else {
      out.push(`<div class="zh-ctx zh-${lvl}"><div class="zh-ctx-fill zh-solid" style="width:${fill}%"><i style="flex-grow:1"></i></div></div>`);
    }
    if (lvl === 'ok' || lvl === 'none') out.push(`<div class="zh-foot-note">还能容纳约 ${tok(left)} tokens</div>`);
    if (lvl === 'warn' || lvl === 'danger') {
      out.push(`<div class="zh-alert zh-${lvl}">${IC.warn()}<div><b>${lvl === 'danger' ? '上下文几乎满了' : '上下文快满了'}</b>`
        + `<span>输入 <code>/compact</code> 压缩历史，或新开一个对话。</span></div></div>`);
    }
    out.push('</section>');
    return out.join('');
  }

  function quotaSection(d) {
    const cur = currentLimits(d);
    const groups = quotaGroups(d);
    const scope = d.quota?.pool || cur[0]?.scope || '';
    if (!cur.length && !groups.length) {
      return d.model ? '<section class="zh-sec"><div class="zh-sh"><span>额度</span></div><div class="zh-empty">此模型暂无额度信息</div></section>' : '';
    }
    const out = ['<section class="zh-sec">'];
    out.push(`<div class="zh-sh"><span>额度</span>${scope ? `<span class="zh-sh-r">${esc(scope)} 额度池</span>` : ''}</div>`);
    if (cur.length) {
      const bind = cur.length > 1 ? bindingLimit(cur, d.quota?.binding) : null;
      out.push('<div class="zh-lims">');
      for (const l of cur) {
        const ql = quotaLevel(l.remaining);
        out.push(`<div class="zh-lim${l.disabled ? ' zh-off' : ''}"><div class="zh-lim-top"><span class="zh-lim-name">${esc(limitFull(l))}${l === bind ? '<i class="zh-tag" title="这个窗口剩余最少，实际可用额度以它为准">以此为准</i>' : ''}</span>`
          + (l.reset ? `<span class="zh-lim-reset" title="${esc(resetText(l.reset))}">${esc(spanShort(l.reset - Date.now()))}后重置 · ${esc(clock(l.reset))}</span>` : '')
          + `<span class="zh-lim-val zh-${ql}-t">${l.disabled ? '未启用' : pct(l.remaining)}</span></div>`
          + meter(l.remaining, ql, 'zh-q')
          + '</div>');
      }
      out.push('</div>');
    } else if (d.model) {
      out.push('<div class="zh-empty">此模型暂无额度信息</div>');
    }

    // Overview of every model group.
    if (groups.length > 1 || (groups.length === 1 && groups[0].scope !== scope)) {
      const ids = [];
      for (const g of groups) for (const l of g.limits) if (!ids.includes(l.id)) ids.push(l.id);
      ids.sort((a, b) => (ORDER[a] ?? 9) - (ORDER[b] ?? 9));
      const single = ids.length === 1;
      const cols = single ? 2 : ids.length;
      out.push(`<div class="zh-ov" style="--zh-cols:${cols}">`);
      out.push('<div class="zh-ov-h"><span>全部模型</span>' + (single ? '<span>剩余</span><span>重置</span>' : ids.map((id) => `<span>${esc(LIMIT_SHORT[id] || id)}</span>`).join('')) + '</div>');
      for (const g of groups) {
        const isCur = g.scope === scope;
        out.push(`<div class="zh-ov-r${isCur ? ' zh-cur' : ''}" title="${esc(g.families.join('、'))}"><span class="zh-ov-n">${esc(g.scope)}${isCur ? '<i>当前</i>' : ''}</span>`);
        for (const id of ids) {
          const l = g.limits.find((x) => x.id === id);
          if (!l) { out.push('<span class="zh-ov-c zh-na">—</span>'); continue; }
          const ql = quotaLevel(l.remaining);
          out.push(`<span class="zh-ov-c" title="${esc(limitFull(l))}${l.reset ? ' · ' + esc(resetText(l.reset)) : ''}">${meter(l.remaining, ql, 'zh-mini')}<b class="zh-${ql}-t">${pct(l.remaining)}</b></span>`);
        }
        if (single) {
          const l = g.limits[0];
          out.push(`<span class="zh-ov-t">${l?.reset ? esc(clock(l.reset)) : '—'}</span>`);
        }
        out.push('</div>');
      }
      out.push('</div>');
    }
    out.push('</section>');
    return out.join('');
  }

  function usageSection(d) {
    const lt = d.lastTurn, pl = d.plan;
    const hasTurn = lt && (lt.input || lt.output || lt.cacheRead);
    const has = (v) => v !== null && v !== undefined;
    const hasPlan = pl && (pl.name || has(pl.promptCredits) || has(pl.flowCredits));
    if (!hasTurn && !hasPlan) return '';
    const out = ['<section class="zh-sec">'];
    if (hasTurn) {
      const denom = (lt.input || 0) + (lt.cacheRead || 0) + (lt.cacheWrite || 0);
      const hit = denom ? lt.cacheRead / denom : null;
      out.push(`<div class="zh-sh"><span>上一轮</span>${hit !== null && lt.cacheRead ? `<span class="zh-sh-r">缓存命中率 <b>${pct(hit)}</b></span>` : ''}</div>`);
      out.push(`<div class="zh-kv"><span>输入 <b>${tok(lt.input)}</b></span><span>输出 <b>${tok(lt.output)}</b></span><span>缓存命中 <b>${tok(lt.cacheRead)}</b></span></div>`);
    }
    if (hasPlan) {
      const bits = [];
      if (has(pl.promptCredits)) bits.push(`<span class="zh-credit">Prompt <b>${esc(Number(pl.promptCredits).toLocaleString('en-US'))}</b></span>`);
      if (has(pl.flowCredits)) bits.push(`<span class="zh-credit">Flow <b>${esc(Number(pl.flowCredits).toLocaleString('en-US'))}</b></span>`);
      out.push(`<div class="zh-plan${hasTurn ? ' zh-gap' : ''}"><span class="zh-plan-l">套餐</span><span class="zh-plan-name" title="${esc(pl.name || '')}">${esc(pl.name || '—')}</span><span class="zh-credits">${bits.join('')}</span></div>`);
    }
    out.push('</section>');
    return out.join('');
  }

  function unreadSection(d) {
    if (!d.unread?.length) return '';
    const out = [`<section class="zh-sec"><div class="zh-sh"><span>新消息</span><span class="zh-count">${d.unread.length}</span></div><div class="zh-list">`];
    for (const u of d.unread.slice(0, 5)) {
      const ask = u.kind === 'ask';
      out.push(`<div class="zh-unread" role="button" tabindex="0" data-conv="${esc(u.id)}" title="打开对话">`
        + `<i class="zh-dot zh-${ask ? 'ask' : 'done'}"></i><span class="zh-utitle">${esc(u.title || '未命名对话')}</span>`
        + `<span class="zh-umeta">${ask ? '等你确认' : '已完成'} · ${esc(ago(u.at))}</span>${IC.chev()}</div>`);
    }
    if (d.unread.length > 5) out.push(`<div class="zh-more">还有 ${d.unread.length - 5} 个</div>`);
    out.push('</div></section>');
    return out.join('');
  }

  function renderCard(d) {
    if (!d) return '<div class="zh-card zh-skel" aria-busy="true" aria-label="正在读取用量"><header class="zh-hd"><i style="width:62%"></i><i style="width:38%"></i></header><section class="zh-sec"><i style="width:30%"></i><i style="width:100%;height:8px"></i></section><section class="zh-sec"><i style="width:24%"></i><i style="width:100%;height:6px"></i><i style="width:100%;height:6px"></i></section></div>';
    const th = d.thresholds || { warn: 0.85, danger: 0.95 };
    const out = [header(d), contextSection(d, th), quotaSection(d), usageSection(d), unreadSection(d)];
    if (d.error) out.push(`<div class="zh-err">${IC.warn()}<span>${esc(d.error)}</span></div>`);
    return `<div class="zh-card">${out.join('')}</div>`;
  }

  /** Compact quota summary for the pill: every window of the current group + the binding one. */
  function pillQuota(d) {
    const list = currentLimits(d).filter((l) => !l.disabled);
    const b = bindingLimit(list, d?.quota?.binding);
    return b ? { list, binding: b, remaining: b.remaining, reset: b.reset, label: limitFull(b) } : null;
  }
  const PILL_SHORT = { fiveHour: '5h', daily: '日', weekly: '周', monthly: '月', quota: '额度' };

  /** Collapsed capsule: status · 上下文 % · 5h % · 周 % · binding reset clock. */
  function renderPill(d) {
    if (!d) return '<span class="zh-pdot zh-idle"></span><span class="zh-pl">读取中…</span>';
    const th = d.thresholds || { warn: 0.85, danger: 0.95 };
    const c = d.context, q = pillQuota(d);
    const st = d.task?.status || 'idle';
    const hasC = c && c.max;
    const cl = hasC ? level(c.pct, th.warn, th.danger) : 'none';
    const ql = q ? quotaLevel(q.remaining) : 'none';
    const parts = [`<span class="zh-pdot zh-${(STATUS[st] || STATUS.idle)[1]}" title="${(STATUS[st] || STATUS.idle)[0]}"></span>`];
    parts.push(`<span class="zh-pm" title="上下文${hasC ? ` ${tok(c.used)} / ${tok(c.max)}` : ''}">${ring(hasC ? c.pct : 0, cl, 13, 2)}<span class="zh-pl">上下文</span><b class="zh-${cl}-t">${hasC ? pct(c.pct) : '—'}</b></span>`);
    parts.push('<span class="zh-pdiv"></span>');
    if (!q) {
      parts.push(`<span class="zh-pm" title="额度">${ring(0, 'none', 13, 2, 'q')}<span class="zh-pl">额度</span><b>—</b></span>`);
      return parts.join('');
    }
    const tip = q.list.map((l) => `${limitFull(l)} ${pct(l.remaining)}${l.reset ? '，' + resetText(l.reset) : ''}`).join('\n');
    const vals = q.list.map((l) => {
      const lv = quotaLevel(l.remaining), isB = l === q.binding && q.list.length > 1;
      const name = q.list.length > 1 ? (PILL_SHORT[l.id] || limitShort(l)) : '额度';
      return `<span class="zh-pq${isB ? ' zh-bind' : ''}"><span class="zh-pl">${esc(name)}</span><b class="zh-${lv}-t">${pct(l.remaining)}</b></span>`;
    }).join('');
    parts.push(`<span class="zh-pm" title="${esc(tip)}">${ring(q.remaining, ql, 13, 2, 'q')}${vals}</span>`);
    if (q.reset) parts.push(`<span class="zh-preset" title="${esc(q.label)} · ${esc(resetText(q.reset))}">${IC.reset(10)}${esc(clock(q.reset))}</span>`);
    return parts.join('');
  }

  /** Refresh live counters ([data-since]) without a full re-render. */
  function tick(rootEl) {
    if (!rootEl) return;
    for (const el of rootEl.querySelectorAll('[data-since]')) {
      const t = elapsed(Date.now() - Number(el.getAttribute('data-since')));
      if (el.textContent !== t) el.textContent = t;
    }
  }

  // ---- styles -------------------------------------------------------------------
  // Tokens are derived from the host theme variables (Antigravity defines
  // --background/--foreground/--card/--primary/--muted-foreground/--card-border)
  // with dark fallbacks; the side pane adds light fallbacks of its own.
  const css = `
  :root,:host{
    --zh-fg:var(--foreground,#fff);--zh-bg:var(--background,#070708);--zh-surface:var(--card,#131317);
    --zh-muted:var(--muted-foreground,#87888f);--zh-border:var(--card-border,rgb(255 255 255 / .08));--zh-primary:var(--primary,#2f71e3);
    --zh-fg2:color-mix(in srgb,var(--zh-fg) 78%,transparent);
    --zh-line:color-mix(in srgb,var(--zh-fg) 7%,transparent);
    --zh-fill:color-mix(in srgb,var(--zh-fg) 4.5%,transparent);
    --zh-fill2:color-mix(in srgb,var(--zh-fg) 8%,transparent);
    --zh-track:color-mix(in srgb,var(--zh-fg) 10%,transparent);
    --zh-blue:color-mix(in srgb,var(--zh-primary) 82%,#6aa5ff);
    --zh-green:#3dbb7c;--zh-amber:#f5a524;--zh-red:#f0484e;
    --zh-qok:color-mix(in srgb,var(--zh-fg) 78%,transparent);
    --zh-font:var(--font-sans,"Google Sans Flex","Google Sans",system-ui,-apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Helvetica Neue",sans-serif);
    --zh-mono:var(--font-mono,ui-monospace,"SF Mono",SFMono-Regular,Menlo,monospace);
  }
  .zh-card{container-type:inline-size;font:12px/1.45 var(--zh-font);color:var(--zh-fg);display:flex;flex-direction:column;font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased;letter-spacing:.01em}
  .zh-card *{box-sizing:border-box}
  .zh-card b{font-weight:600}
  .zh-ic{flex:none;display:block}

  /* header */
  .zh-hd{padding:14px 16px 12px;display:flex;flex-direction:column;gap:8px}
  .zh-title{font-size:13.5px;font-weight:600;line-height:1.3;letter-spacing:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .zh-hd-row{display:flex;align-items:center;gap:8px;min-width:0}
  .zh-st{display:inline-flex;align-items:center;gap:6px;height:20px;padding:0 8px 0 7px;border-radius:6px;font-size:11px;font-weight:500;flex:none;background:var(--zh-fill2);color:var(--zh-fg2)}
  .zh-st i{width:6px;height:6px;border-radius:50%;background:currentColor;flex:none}
  .zh-st.zh-run{color:var(--zh-blue);background:color-mix(in srgb,var(--zh-blue) 14%,transparent)}
  .zh-st.zh-run i{animation:zhBreath 1.6s ease-in-out infinite}
  .zh-st.zh-ask{color:var(--zh-amber);background:color-mix(in srgb,var(--zh-amber) 14%,transparent)}
  .zh-st.zh-ask i{animation:zhBreath 1s ease-in-out infinite}
  .zh-st.zh-idle{color:var(--zh-muted)}
  .zh-meta{font-size:11px;color:var(--zh-muted);white-space:nowrap;flex:none}
  .zh-model{margin-left:auto;display:inline-flex;align-items:center;gap:5px;min-width:0;font-size:11px;color:var(--zh-fg2)}
  .zh-model span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .zh-spark{color:var(--zh-muted)}

  /* sections */
  .zh-sec{padding:12px 16px 14px;border-top:1px solid var(--zh-line);display:flex;flex-direction:column;gap:8px}
  .zh-sh{display:flex;align-items:baseline;justify-content:space-between;gap:10px;font-size:11px;font-weight:500;color:var(--zh-muted)}
  .zh-sh-r{font-weight:400;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .zh-sh-r b{color:var(--zh-fg);font-weight:600}
  .zh-count{min-width:16px;height:16px;padding:0 5px;border-radius:8px;background:var(--zh-red);color:#fff;font-size:10px;font-weight:600;line-height:16px;text-align:center}
  .zh-empty{font-size:11.5px;color:var(--zh-muted)}

  /* context */
  .zh-row{display:flex;align-items:baseline;gap:8px;min-width:0}
  .zh-row-l{font-size:12px;font-weight:500;flex:none}
  .zh-row-m{margin-left:auto;font-size:11px;color:var(--zh-muted);white-space:nowrap}
  .zh-row-v{font-size:13px;font-weight:600;flex:none}
  .zh-foot-note{font-size:11px;color:var(--zh-muted)}
  .zh-ctx{height:8px;border-radius:4px;background:var(--zh-track);overflow:hidden;margin-top:2px}
  .zh-ctx-fill{display:flex;gap:2px;height:100%;min-width:3px;transition:width .5s cubic-bezier(.2,.8,.2,1)}
  .zh-ctx-fill i{flex:1 1 0;min-width:2px;height:100%}
  .zh-ctx-fill i:first-child{border-radius:4px 0 0 4px}
  .zh-ctx-fill i:last-child{border-radius:0 2px 2px 0}
  .zh-ctx-fill.zh-solid i{background:var(--zh-blue)}
  .zh-ctx.zh-warn .zh-ctx-fill i{background:var(--zh-amber)!important}
  .zh-ctx.zh-danger .zh-ctx-fill i{background:var(--zh-red)!important}
  .zh-legend{display:grid;grid-template-columns:repeat(auto-fill,minmax(94px,1fr));gap:4px 12px;font-size:11px;margin-top:2px}
  .zh-legend span{display:flex;align-items:center;gap:6px;min-width:0}
  .zh-legend i{width:6px;height:6px;border-radius:2px;flex:none}
  .zh-legend em{font-style:normal;color:var(--zh-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .zh-legend b{margin-left:auto;font-weight:500;color:var(--zh-fg2)}
  .zh-alert{display:flex;gap:9px;align-items:flex-start;padding:9px 10px;border-radius:8px;font-size:11.5px;line-height:1.5;margin-top:2px}
  .zh-alert .zh-ic{margin-top:1px}
  .zh-alert div{display:flex;flex-direction:column;gap:1px;color:var(--zh-fg2);text-wrap:pretty}
  .zh-alert b{color:var(--zh-fg)}
  .zh-alert code{font:500 11px var(--zh-mono);padding:0 4px;border-radius:4px;background:var(--zh-fill2);color:var(--zh-fg)}
  .zh-alert.zh-warn{background:color-mix(in srgb,var(--zh-amber) 11%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--zh-amber) 22%,transparent)}
  .zh-alert.zh-warn .zh-ic{color:var(--zh-amber)}
  .zh-alert.zh-danger{background:color-mix(in srgb,var(--zh-red) 11%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--zh-red) 25%,transparent)}
  .zh-alert.zh-danger .zh-ic{color:var(--zh-red)}

  /* level colours */
  .zh-ok-t,.zh-none-t{color:inherit}
  .zh-warn-t{color:color-mix(in srgb,var(--zh-amber) 88%,var(--zh-fg))}
  .zh-danger-t{color:color-mix(in srgb,var(--zh-red) 90%,var(--zh-fg))}

  /* meters */
  .zh-meter{position:relative;height:4px;border-radius:2px;background:var(--zh-track);overflow:hidden}
  .zh-meter i{position:absolute;left:0;top:0;bottom:0;border-radius:inherit;background:var(--zh-qok);transition:width .5s cubic-bezier(.2,.8,.2,1)}
  .zh-meter.zh-warn i{background:var(--zh-amber)}
  .zh-meter.zh-danger i{background:var(--zh-red)}
  .zh-meter.zh-none i{background:var(--zh-muted)}
  .zh-meter.zh-mini{height:3px;border-radius:1.5px;flex:1;min-width:20px}

  /* quota */
  .zh-lims{display:flex;flex-direction:column;gap:11px}
  .zh-lim{display:flex;flex-direction:column;gap:7px}
  .zh-lim-top{display:flex;align-items:baseline;gap:10px;min-width:0}
  .zh-lim-reset{margin-left:auto;font-size:11px;color:var(--zh-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
  .zh-lim-val{flex:none}
  .zh-lim-reset+.zh-lim-val{margin-left:0}
  .zh-lim-name+.zh-lim-val{margin-left:auto}
  .zh-lim-name{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:500;flex:none}
  .zh-tag{font-style:normal;font-size:10px;font-weight:500;padding:0 5px;height:16px;line-height:16px;border-radius:4px;color:var(--zh-fg2);background:var(--zh-fill2)}
  .zh-off{opacity:.5}
  .zh-lim-val{font-size:13px;font-weight:600;line-height:1}
  .zh-lim-val small{font-size:inherit;font-weight:inherit}
  .zh-ov{display:grid;grid-template-columns:minmax(64px,auto) repeat(var(--zh-cols),minmax(0,1fr));column-gap:14px;row-gap:0;margin-top:6px;padding-top:10px;border-top:1px dashed var(--zh-line);font-size:11.5px}
  .zh-ov-h,.zh-ov-r{display:contents}
  .zh-ov-h span{font-size:10.5px;color:var(--zh-muted);padding-bottom:5px}
  .zh-ov-h span:not(:first-child){text-align:right}
  .zh-ov-r>span{display:flex;align-items:center;min-height:24px}
  .zh-ov-n{gap:6px;font-weight:500;white-space:nowrap}
  .zh-ov-n i{font-style:normal;font-size:9.5px;font-weight:500;padding:0 5px;height:15px;line-height:15px;border-radius:4px;color:var(--zh-blue);background:color-mix(in srgb,var(--zh-blue) 14%,transparent)}
  .zh-ov-c{gap:8px}
  .zh-ov-c b{width:34px;text-align:right;font-weight:500;flex:none}
  .zh-ov-c.zh-na{justify-content:flex-end;color:var(--zh-muted)}
  .zh-ov-t{justify-content:flex-end;color:var(--zh-muted);white-space:nowrap}

  /* last turn + plan */
  .zh-kv{display:flex;flex-wrap:wrap;gap:4px 16px;font-size:11.5px;color:var(--zh-muted)}
  .zh-kv b{color:var(--zh-fg);font-weight:600;margin-left:3px}
  .zh-kv small{font-size:11px;margin-left:5px;padding:0 5px;border-radius:4px;background:var(--zh-fill2);color:var(--zh-fg2)}
  .zh-plan{display:flex;align-items:center;gap:8px;font-size:11.5px;min-width:0}
  .zh-plan.zh-gap{margin-top:6px;padding-top:10px;border-top:1px dashed var(--zh-line)}
  .zh-plan-l{font-size:11px;font-weight:500;color:var(--zh-muted);flex:none}
  .zh-plan-name{font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
  .zh-credits{margin-left:auto;display:flex;gap:10px;flex:none;color:var(--zh-muted)}
  .zh-credit b{color:var(--zh-fg2);font-weight:500;margin-left:2px}

  /* unread */
  .zh-list{display:flex;flex-direction:column;margin:0 -8px}
  .zh-unread{display:flex;align-items:center;gap:9px;height:30px;padding:0 6px 0 9px;border-radius:7px;font-size:12px;cursor:pointer;outline:none;transition:background .12s}
  .zh-unread:hover,.zh-unread:focus-visible{background:var(--zh-fill2)}
  .zh-utitle{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .zh-umeta{font-size:11px;color:var(--zh-muted);white-space:nowrap;flex:none}
  .zh-chev{color:var(--zh-muted);opacity:0;transform:translateX(-3px);transition:opacity .12s,transform .12s}
  .zh-unread:hover .zh-chev{opacity:1;transform:none}
  .zh-dot{width:7px;height:7px;border-radius:50%;flex:none}
  .zh-dot.zh-done{background:var(--zh-red)}
  .zh-dot.zh-ask{background:var(--zh-amber)}
  .zh-more{font-size:11px;color:var(--zh-muted);padding:4px 9px 0}

  .zh-err{display:flex;align-items:flex-start;gap:8px;margin:0 12px 12px;padding:8px 10px;border-radius:8px;font-size:11.5px;color:color-mix(in srgb,var(--zh-red) 85%,var(--zh-fg));background:color-mix(in srgb,var(--zh-red) 10%,transparent)}
  .zh-skel .zh-hd,.zh-skel .zh-sec{gap:9px}
  .zh-skel i{display:block;height:10px;border-radius:4px;background:linear-gradient(90deg,var(--zh-fill2) 30%,var(--zh-track) 50%,var(--zh-fill2) 70%) 0 0/300% 100%;animation:zhShimmer 1.4s ease-in-out infinite}

  /* rings (pill + anywhere) */
  .zh-ring{flex:none;display:block}
  .zh-ring circle{fill:none}
  .zh-ring-t{stroke:var(--zh-track)}
  .zh-ring-f{stroke-linecap:round;transition:stroke-dasharray .5s cubic-bezier(.2,.8,.2,1)}
  .zh-ring.zh-ok .zh-ring-f{stroke:var(--zh-qok)}
  .zh-ring.zh-ok.zh-ring-q .zh-ring-f{stroke:var(--zh-qok)}
  .zh-ring.zh-warn .zh-ring-f{stroke:var(--zh-amber)}
  .zh-ring.zh-danger .zh-ring-f{stroke:var(--zh-red)}
  .zh-ring.zh-none .zh-ring-f{stroke:var(--zh-muted)}

  @container (max-width:340px){
    .zh-lim-top{flex-wrap:wrap;row-gap:3px}
    .zh-lim-val{margin-left:auto}
    .zh-lim-reset{order:3;flex-basis:100%;margin-left:0}
  }
  @keyframes zhBreath{0%,100%{opacity:1}50%{opacity:.35}}
  @keyframes zhShimmer{0%{background-position:100% 0}100%{background-position:0 0}}
  @media (prefers-reduced-motion:reduce){.zh-card *,.zh-ring *{animation:none!important;transition:none!important}}
  `;

  window.ZhHudCard = {
    renderCard, renderPill, css, esc, tok, pct, clock, span, level, quotaLevel,
    elapsed, ago, tick, ring, currentLimits, quotaGroups, bindingLimit, pillQuota, spanShort,
  };
})();
