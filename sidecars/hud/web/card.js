/* Shared renderer for the usage card (side pane + in-app floating HUD).
 * Plain script, no modules: defines window.ZhHudCard.
 *
 * Color grammar (dark & light tuned):
 *   5 小时额度 (fiveHour) -> Sky Cyan   (--zh-c5h)
 *   每周 / 7 天额度 (weekly) -> Indigo Violet (--zh-c7d)
 *   Low quota / high context overrides -> Amber (warn) / Coral Rose (danger)
 *   Connected / cache hit / healthy context -> Emerald Mint (--zh-green) */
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

  /** Detect light/dark theme from the host page's --background color. */
  function detectTheme(el) {
    try {
      const target = el || document.body || document.documentElement;
      const probe = document.createElement('span');
      probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;color:var(--background,#070708)';
      target.appendChild(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      const nums = (c.match(/[\d.]+/g) || []).map(Number);
      if (nums.length >= 3) {
        const scale = c.startsWith('color(') ? 1 : 255;
        const [r, g, b] = nums.slice(0, 3).map((v) => v / scale);
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        return lum > 0.5 ? 'light' : 'dark';
      }
    } catch (e) {}
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }

  const GROUP_ZH = {
    'System Prompt': '系统提示', 'Tools': '工具', 'Skills': '技能', 'Plugins': '插件', 'Subagents': '子智能体',
    'Chat Messages': '对话', 'Rules': '规则', 'Memories': '记忆', 'Files': '文件', 'MCP': 'MCP', 'Workflows': '工作流',
  };
  const GROUP_COLORS = {
    'Chat Messages': '#38BDF8', 'Tools': '#A78BFA', 'System Prompt': '#2DD4BF', 'Skills': '#FBBF24',
    'Plugins': '#F472B6', 'Subagents': '#60A5FA', 'Rules': '#4ADE80', 'Memories': '#FB923C', 'Files': '#22D3EE', 'MCP': '#C084FC', 'Workflows': '#A3E635',
  };
  const FALLBACK_COLORS = ['#38BDF8', '#A78BFA', '#2DD4BF', '#FBBF24', '#F472B6', '#60A5FA', '#4ADE80', '#FB923C'];
  const groupColor = (name, i) => GROUP_COLORS[name] || FALLBACK_COLORS[i % FALLBACK_COLORS.length];

  const STATUS = {
    running: ['运行中', 'run'],
    waiting: ['等你确认', 'ask'],
    idle: ['空闲', 'idle'],
    none: ['无对话', 'idle'],
  };

  // ---- icons (inline, crisp 1.5px stroke) ---------------------------------------
  const svg = (body, cls = '', size = 12, fill = false) =>
    `<svg class="zh-ic ${cls}" width="${size}" height="${size}" viewBox="0 0 16 16" fill="${fill ? 'currentColor' : 'none'}" stroke="${fill ? 'none' : 'currentColor'}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  const IC = {
    reset: (s) => svg('<path d="M13.2 9.2A5.3 5.3 0 1 1 11.7 4"/><path d="M12.4 1.9v2.6H9.8"/>', '', s || 11),
    chev: () => svg('<path d="M6 3.5 10.5 8 6 12.5"/>', 'zh-chev', 12),
    warn: () => svg('<path d="M8 2.2 14.3 13.3H1.7Z"/><path d="M8 6.6v3"/><path d="M8 11.7h.01"/>', '', 14),
    spark: () => svg('<path d="M8 1c.5 3.6 2.4 5.6 6 6.2v1.6c-3.6.6-5.5 2.6-6 6.2h-.1c-.5-3.6-2.4-5.6-6-6.2V7.2c3.6-.6 5.5-2.6 6-6.2Z"/>', 'zh-spark', 10, true),
    clock: () => svg('<circle cx="8" cy="8" r="5.5"/><path d="M8 5v3.2l2.1 1.4"/>', '', 11),
    cal: () => svg('<rect x="2.2" y="3.2" width="11.6" height="10.6" rx="2"/><path d="M5.2 1.8v2.6M10.8 1.8v2.6M2.2 6.8h11.6"/>', '', 11),
  };

  // ---- quota normalisation ------------------------------------------------------
  const LIMIT_SHORT = { fiveHour: '5 小时', daily: '每日', weekly: '每周 · 7天', monthly: '每月', quota: '剩余' };
  const LIMIT_FULL = { fiveHour: '5 小时额度', daily: '每日额度', weekly: '每周 · 7天', monthly: '每月额度', quota: '额度剩余' };
  const ORDER = { fiveHour: 0, daily: 1, weekly: 2, monthly: 3, quota: 4 };
  const byOrder = (a, b) => (ORDER[a.id] ?? 9) - (ORDER[b.id] ?? 9);
  const limitShort = (l) => LIMIT_SHORT[l.id] || String(l.label || '额度').replace(/额度$/, '').trim() || '额度';
  const limitFull = (l) => LIMIT_FULL[l.id] || l.label || '额度';
  const winTone = (id) => (id === 'fiveHour' || id === 'daily' ? 'w5h' : id === 'weekly' || id === 'monthly' ? 'w7d' : 'wdef');
  const winIcon = (id) => (id === 'weekly' || id === 'monthly' ? IC.cal() : IC.clock());

  function normLimit(l, scope) {
    const r = typeof l.remaining === 'number' ? l.remaining : typeof l.pct === 'number' ? l.pct : null;
    return { id: l.id || 'quota', label: l.label || '', remaining: l.disabled ? null : r, reset: Number(l.reset) || 0, scope: l.scope || scope || '', disabled: !!l.disabled };
  }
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
  function bindingLimit(list, hint) {
    if (hint) { const h = list.find((l) => l.id === hint && l.remaining !== null); if (h) return h; }
    let best = null;
    for (const l of list) if (l.remaining !== null && (!best || l.remaining < best.remaining - 1e-9)) best = l;
    return best || list[0] || null;
  }

  // ---- primitives ---------------------------------------------------------------
  const clamp01 = (f) => Math.max(0, Math.min(1, Number(f) || 0));
  function ring(f, lvl, size = 14, stroke = 2, tone = '') {
    const r = (size - stroke) / 2, c = 2 * Math.PI * r, v = clamp01(f), h = size / 2;
    return `<svg class="zh-ring zh-${lvl}${tone ? ' zh-' + tone : ''}" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">`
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
    out.push(`<div class="zh-row"><span class="zh-row-l">上下文</span><span class="zh-row-m">${tok(c.used)} / ${tok(c.max)}</span><span class="zh-row-v zh-ctx-${lvl}-t">${pct(c.pct, 1)}</span></div>`);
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
    if (lvl === 'ok' || lvl === 'none') out.push(`<div class="zh-foot-note">还能容纳约 <b>${tok(left)}</b> tokens</div>`);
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
    out.push(`<div class="zh-sh"><span>当前模型额度</span>${scope ? `<span class="zh-pool-pill">${esc(scope)} 额度池</span>` : ''}</div>`);

    // Current model's 5h & weekly limits as two side-by-side framed cards.
    if (cur.length) {
      const bind = cur.length > 1 ? bindingLimit(cur, d.quota?.binding) : null;
      const twoCol = cur.length >= 2;
      out.push(`<div class="zh-qgrid${twoCol ? ' zh-qgrid-2' : ''}">`);
      for (const l of cur) {
        const ql = quotaLevel(l.remaining);
        const wt = winTone(l.id);
        const boxState = ql === 'warn' || ql === 'danger' ? ` zh-st-${ql}` : '';
        out.push(`<div class="zh-qbox zh-${wt}${boxState}${l.disabled ? ' zh-off' : ''}" title="${esc(limitFull(l))}${l.reset ? ' · ' + esc(resetText(l.reset)) : ''}">`
          + `<div class="zh-qbox-h"><span class="zh-qbox-lbl">${winIcon(l.id)}<span>${esc(limitShort(l))}</span></span>`
          + (l === bind ? '<i class="zh-tag" title="这个窗口剩余最少，实际可用额度以它为准">以此为准</i>' : '')
          + '</div>'
          + `<div class="zh-qbox-val zh-${wt}-v zh-${ql}-t">${l.disabled ? '未启用' : pct(l.remaining)}</div>`
          + meter(l.remaining, ql, `zh-q zh-m-${wt}`)
          + (l.reset ? `<div class="zh-qbox-r">${esc(spanShort(l.reset - Date.now()))}后 · ${esc(clock(l.reset))}</div>` : '<div class="zh-qbox-r">—</div>')
          + '</div>');
      }
      out.push('</div>');
    } else if (d.model) {
      out.push('<div class="zh-empty">此模型暂无额度信息</div>');
    }

    // All model groups: framed column boxes for 5h and 7d (side-by-side).
    if (groups.length > 1 || (groups.length === 1 && groups[0].scope !== scope)) {
      const ids = [];
      for (const g of groups) for (const l of g.limits) if (!ids.includes(l.id)) ids.push(l.id);
      ids.sort((a, b) => (ORDER[a] ?? 9) - (ORDER[b] ?? 9));
      out.push('<div class="zh-ov-wrap">');
      // Col 1: model names aligned pixel-for-pixel with the framed column boxes.
      out.push('<div class="zh-ov-names"><div class="zh-ov-cap">全部模型</div>');
      for (const g of groups) {
        const isCur = g.scope === scope;
        out.push(`<div class="zh-ov-name${isCur ? ' zh-cur' : ''}" title="${esc(g.families.join('、'))}"><span>${esc(g.scope)}</span>${isCur ? '<i>当前</i>' : ''}</div>`);
      }
      out.push('</div>');
      // Col 2..N: one framed tinted box per quota window (5 小时 / 每周 · 7天).
      for (const id of ids) {
        const wt = winTone(id);
        out.push(`<div class="zh-ov-box zh-${wt}"><div class="zh-ov-bh">${winIcon(id)}<span>${esc(LIMIT_SHORT[id] || id)}</span></div>`);
        for (const g of groups) {
          const l = g.limits.find((x) => x.id === id);
          if (!l) { out.push('<div class="zh-ov-cell zh-na">—</div>'); continue; }
          const ql = quotaLevel(l.remaining);
          out.push(`<div class="zh-ov-cell" title="${esc(g.scope)} · ${esc(limitFull(l))}${l.reset ? ' · ' + esc(resetText(l.reset)) : ''}">`
            + meter(l.remaining, ql, `zh-mini zh-m-${wt}`)
            + `<b class="zh-${wt}-v zh-${ql}-t">${pct(l.remaining)}</b></div>`);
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
      out.push(`<div class="zh-sh"><span>上一轮</span>${hit !== null && lt.cacheRead ? `<span class="zh-hit">缓存命中率 <b>${pct(hit)}</b></span>` : ''}</div>`);
      out.push(`<div class="zh-kv"><span>输入 <b>${tok(lt.input)}</b></span><span>输出 <b>${tok(lt.output)}</b></span><span>缓存命中 <b>${tok(lt.cacheRead)}</b></span></div>`);
    }
    if (hasPlan) {
      const bits = [];
      if (has(pl.promptCredits)) bits.push(`<span class="zh-credit">Prompt <b>${esc(Number(pl.promptCredits).toLocaleString('en-US'))}</b></span>`);
      if (has(pl.flowCredits)) bits.push(`<span class="zh-credit">Flow <b>${esc(Number(pl.flowCredits).toLocaleString('en-US'))}</b></span>`);
      out.push(`<div class="zh-plan${hasTurn ? ' zh-gap' : ''}"><span class="zh-plan-l">套餐</span><span class="zh-plan-badge" title="${esc(pl.name || '')}">${esc(pl.name || '—')}</span><span class="zh-credits">${bits.join('')}</span></div>`);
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
    if (!d) return '<div class="zh-card zh-skel" aria-busy="true" aria-label="正在读取用量"><header class="zh-hd"><i style="width:62%"></i><i style="width:38%"></i></header><section class="zh-sec"><i style="width:30%"></i><i style="width:100%;height:8px"></i></section><section class="zh-sec"><i style="width:24%"></i><i style="width:100%;height:56px"></i></section></div>';
    const th = d.thresholds || { warn: 0.85, danger: 0.95 };
    const out = [header(d), contextSection(d, th), quotaSection(d), usageSection(d), unreadSection(d)];
    if (d.error) out.push(`<div class="zh-err">${IC.warn()}<span>${esc(d.error)}</span></div>`);
    return `<div class="zh-card">${out.join('')}</div>`;
  }

  function pillQuota(d) {
    const list = currentLimits(d).filter((l) => !l.disabled);
    const b = bindingLimit(list, d?.quota?.binding);
    return b ? { list, binding: b, remaining: b.remaining, reset: b.reset, label: limitFull(b) } : null;
  }
  const PILL_SHORT = { fiveHour: '5h', daily: '日', weekly: '周', monthly: '月', quota: '额度' };

  /** Collapsed capsule: status · 上下文 % · 5h % (cyan) · 周 % (violet) · reset clock. */
  function renderPill(d) {
    if (!d) return '<span class="zh-pdot zh-idle"></span><span class="zh-pl">读取中…</span>';
    const th = d.thresholds || { warn: 0.85, danger: 0.95 };
    const c = d.context, q = pillQuota(d);
    const st = d.task?.status || 'idle';
    const hasC = c && c.max;
    const cl = hasC ? level(c.pct, th.warn, th.danger) : 'none';
    const ql = q ? quotaLevel(q.remaining) : 'none';
    const qTone = q ? winTone(q.binding.id) : 'wdef';
    const parts = [`<span class="zh-pdot zh-${(STATUS[st] || STATUS.idle)[1]}" title="${(STATUS[st] || STATUS.idle)[0]}"></span>`];
    parts.push(`<span class="zh-pm" title="上下文${hasC ? ` ${tok(c.used)} / ${tok(c.max)}` : ''}">${ring(hasC ? c.pct : 0, cl, 13, 2.2, 'wctx')}<span class="zh-pl">上下文</span><b class="zh-ctx-${cl}-t">${hasC ? pct(c.pct) : '—'}</b></span>`);
    parts.push('<span class="zh-pdiv"></span>');
    if (!q) {
      parts.push(`<span class="zh-pm" title="额度">${ring(0, 'none', 13, 2.2, 'wdef')}<span class="zh-pl">额度</span><b>—</b></span>`);
      return parts.join('');
    }
    const tip = q.list.map((l) => `${limitFull(l)} ${pct(l.remaining)}${l.reset ? '，' + resetText(l.reset) : ''}`).join('\n');
    const vals = q.list.map((l) => {
      const lv = quotaLevel(l.remaining), isB = l === q.binding && q.list.length > 1;
      const wt = winTone(l.id);
      const name = q.list.length > 1 ? (PILL_SHORT[l.id] || limitShort(l)) : '额度';
      return `<span class="zh-pq zh-pq-${wt}${isB ? ' zh-bind' : ''}"><span class="zh-pl">${esc(name)}</span><b class="zh-${wt}-v zh-${lv}-t">${pct(l.remaining)}</b></span>`;
    }).join('');
    parts.push(`<span class="zh-pm" title="${esc(tip)}">${ring(q.remaining, ql, 13, 2.2, qTone)}${vals}</span>`);
    if (q.reset) parts.push(`<span class="zh-preset" title="${esc(q.label)} · ${esc(resetText(q.reset))}">${IC.reset(10)}${esc(clock(q.reset))}</span>`);
    return parts.join('');
  }

  function tick(rootEl) {
    if (!rootEl) return;
    for (const el of rootEl.querySelectorAll('[data-since]')) {
      const t = elapsed(Date.now() - Number(el.getAttribute('data-since')));
      if (el.textContent !== t) el.textContent = t;
    }
  }

  // ---- styles -------------------------------------------------------------------
  const css = `
  :root,:host{
    --zh-fg:var(--foreground,#f4f5f8);--zh-bg:var(--background,#070708);--zh-surface:var(--card,#131317);
    --zh-muted:var(--muted-foreground,#8c8e99);--zh-border:var(--card-border,rgb(255 255 255 / .09));--zh-primary:var(--primary,#3b82f6);
    --zh-fg2:color-mix(in srgb,var(--zh-fg) 80%,transparent);
    --zh-line:color-mix(in srgb,var(--zh-fg) 7.5%,transparent);
    --zh-fill:color-mix(in srgb,var(--zh-fg) 4%,transparent);
    --zh-fill2:color-mix(in srgb,var(--zh-fg) 8%,transparent);
    --zh-track:color-mix(in srgb,var(--zh-fg) 11%,transparent);

    /* Semantic & window color roles (dark default) */
    --zh-blue:#60a5fa;
    --zh-green:#34d399;
    --zh-amber:#fbbf24;
    --zh-red:#fb7185;
    --zh-c5h:#38bdf8;--zh-c5h-b:#0ea5e9;--zh-c5h-t:#7dd3fc;
    --zh-c7d:#a78bfa;--zh-c7d-b:#8b5cf6;--zh-c7d-t:#c4b5fd;
    --zh-ctx-ok:#38bdf8;
    --zh-qok:#34d399;

    --zh-font:var(--font-sans,"Google Sans Flex","Google Sans",system-ui,-apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Helvetica Neue",sans-serif);
    --zh-mono:var(--font-mono,ui-monospace,"SF Mono",SFMono-Regular,Menlo,monospace);
  }
  :root[data-theme="light"],:host([data-theme="light"]),[data-theme="light"]{
    --zh-blue:#2563eb;
    --zh-green:#059669;
    --zh-amber:#d97706;
    --zh-red:#e11d48;
    --zh-c5h:#0284c7;--zh-c5h-b:#0369a1;--zh-c5h-t:#0369a1;
    --zh-c7d:#7c3aed;--zh-c7d-b:#6d28d9;--zh-c7d-t:#6d28d9;
    --zh-ctx-ok:#0284c7;
    --zh-qok:#059669;
  }

  .zh-card{container-type:inline-size;font:12px/1.45 var(--zh-font);color:var(--zh-fg);display:flex;flex-direction:column;font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased;letter-spacing:.01em}
  .zh-card *{box-sizing:border-box}
  .zh-card b{font-weight:600}
  .zh-ic{flex:none;display:block}

  /* header with subtle dual-hue aurora tint */
  .zh-hd{padding:14px 16px 12px;display:flex;flex-direction:column;gap:8px;
    background:radial-gradient(95% 120% at 8% 0%,color-mix(in srgb,var(--zh-c5h) 11%,transparent),transparent 60%),
               radial-gradient(90% 120% at 96% 0%,color-mix(in srgb,var(--zh-c7d) 11%,transparent),transparent 60%)}
  .zh-title{font-size:13.5px;font-weight:600;line-height:1.3;letter-spacing:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .zh-hd-row{display:flex;align-items:center;gap:8px;min-width:0}
  .zh-st{display:inline-flex;align-items:center;gap:6px;height:21px;padding:0 8px 0 7px;border-radius:6px;font-size:11px;font-weight:500;flex:none;background:var(--zh-fill2);color:var(--zh-fg2)}
  .zh-st i{width:6px;height:6px;border-radius:50%;background:currentColor;flex:none}
  .zh-st.zh-run{color:var(--zh-c5h-t);background:color-mix(in srgb,var(--zh-c5h) 15%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--zh-c5h) 22%,transparent)}
  .zh-st.zh-run i{animation:zhBreath 1.6s ease-in-out infinite}
  .zh-st.zh-ask{color:var(--zh-amber);background:color-mix(in srgb,var(--zh-amber) 15%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--zh-amber) 24%,transparent)}
  .zh-st.zh-ask i{animation:zhBreath 1s ease-in-out infinite}
  .zh-st.zh-idle{color:var(--zh-muted)}
  .zh-meta{font-size:11px;color:var(--zh-muted);white-space:nowrap;flex:none}
  .zh-model{margin-left:auto;display:inline-flex;align-items:center;gap:5px;min-width:0;height:21px;padding:0 8px;border-radius:6px;font-size:11px;font-weight:500;
    color:var(--zh-fg2);background:var(--zh-fill);box-shadow:inset 0 0 0 1px var(--zh-line)}
  .zh-model span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .zh-spark{color:var(--zh-c7d)}

  /* sections */
  .zh-sec{padding:12px 16px 13px;border-top:1px solid var(--zh-line);display:flex;flex-direction:column;gap:8px}
  .zh-sh{display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:11px;font-weight:500;color:var(--zh-muted)}
  .zh-pool-pill{font-size:10.5px;font-weight:500;padding:1px 7px;border-radius:99px;color:var(--zh-fg2);background:var(--zh-fill2);box-shadow:inset 0 0 0 1px var(--zh-line)}
  .zh-hit{font-size:11px;font-weight:500;padding:1px 7px;border-radius:99px;color:var(--zh-green);background:color-mix(in srgb,var(--zh-green) 13%,transparent)}
  .zh-hit b{color:var(--zh-green);font-weight:600}
  .zh-count{min-width:17px;height:17px;padding:0 5px;border-radius:9px;background:var(--zh-red);color:#fff;font-size:10px;font-weight:600;line-height:17px;text-align:center}
  .zh-empty{font-size:11.5px;color:var(--zh-muted)}

  /* context */
  .zh-row{display:flex;align-items:baseline;gap:8px;min-width:0}
  .zh-row-l{font-size:12px;font-weight:600;flex:none}
  .zh-row-m{margin-left:auto;font-size:11px;color:var(--zh-muted);white-space:nowrap}
  .zh-row-v{font-size:13.5px;font-weight:700;flex:none}
  .zh-ctx-ok-t{color:var(--zh-c5h-t)}
  .zh-ctx-warn-t{color:var(--zh-amber)}
  .zh-ctx-danger-t{color:var(--zh-red)}
  .zh-ctx-none-t{color:var(--zh-muted)}
  .zh-foot-note{font-size:11px;color:var(--zh-muted)}
  .zh-foot-note b{color:var(--zh-fg2);font-weight:500}
  .zh-ctx{height:8px;border-radius:4px;background:var(--zh-track);overflow:hidden;margin-top:1px}
  .zh-ctx-fill{display:flex;gap:2px;height:100%;min-width:3px;transition:width .5s cubic-bezier(.2,.8,.2,1)}
  .zh-ctx-fill i{flex:1 1 0;min-width:2px;height:100%}
  .zh-ctx-fill i:first-child{border-radius:4px 0 0 4px}
  .zh-ctx-fill i:last-child{border-radius:0 3px 3px 0}
  .zh-ctx-fill.zh-solid i{background:linear-gradient(90deg,var(--zh-c5h-b),var(--zh-c5h))}
  .zh-ctx.zh-warn .zh-ctx-fill i{background:var(--zh-amber)!important}
  .zh-ctx.zh-danger .zh-ctx-fill i{background:var(--zh-red)!important}
  .zh-legend{display:grid;grid-template-columns:repeat(auto-fill,minmax(98px,1fr));gap:4px 12px;font-size:11px;margin-top:2px}
  .zh-legend span{display:flex;align-items:center;gap:6px;min-width:0}
  .zh-legend i{width:6px;height:6px;border-radius:2px;flex:none}
  .zh-legend em{font-style:normal;color:var(--zh-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .zh-legend b{margin-left:auto;font-weight:500;color:var(--zh-fg2)}
  .zh-alert{display:flex;gap:9px;align-items:flex-start;padding:9px 10px;border-radius:9px;font-size:11.5px;line-height:1.5;margin-top:2px}
  .zh-alert .zh-ic{margin-top:1px}
  .zh-alert div{display:flex;flex-direction:column;gap:1px;color:var(--zh-fg2);text-wrap:pretty}
  .zh-alert b{color:var(--zh-fg)}
  .zh-alert code{font:500 11px var(--zh-mono);padding:0 4px;border-radius:4px;background:var(--zh-fill2);color:var(--zh-fg)}
  .zh-alert.zh-warn{background:color-mix(in srgb,var(--zh-amber) 12%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--zh-amber) 28%,transparent)}
  .zh-alert.zh-warn .zh-ic{color:var(--zh-amber)}
  .zh-alert.zh-danger{background:color-mix(in srgb,var(--zh-red) 12%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--zh-red) 30%,transparent)}
  .zh-alert.zh-danger .zh-ic{color:var(--zh-red)}

  /* window value colours (healthy -> window hue; low -> amber/coral override) */
  .zh-w5h-v{color:var(--zh-c5h-t)}
  .zh-w7d-v{color:var(--zh-c7d-t)}
  .zh-wdef-v{color:var(--zh-green)}
  .zh-ok-t{color:var(--zh-green)}
  .zh-w5h-v.zh-ok-t{color:var(--zh-c5h-t)}
  .zh-w7d-v.zh-ok-t{color:var(--zh-c7d-t)}
  .zh-none-t{color:var(--zh-muted)}
  .zh-warn-t,.zh-w5h-v.zh-warn-t,.zh-w7d-v.zh-warn-t{color:var(--zh-amber)}
  .zh-danger-t,.zh-w5h-v.zh-danger-t,.zh-w7d-v.zh-danger-t{color:var(--zh-red)}

  /* meters */
  .zh-meter{position:relative;height:5px;border-radius:99px;background:var(--zh-track);overflow:hidden}
  .zh-meter i{position:absolute;left:0;top:0;bottom:0;border-radius:inherit;background:var(--zh-qok);transition:width .5s cubic-bezier(.2,.8,.2,1)}
  .zh-meter.zh-m-w5h i{background:linear-gradient(90deg,var(--zh-c5h-b),var(--zh-c5h))}
  .zh-meter.zh-m-w7d i{background:linear-gradient(90deg,var(--zh-c7d-b),var(--zh-c7d))}
  .zh-meter.zh-warn i{background:linear-gradient(90deg,color-mix(in srgb,var(--zh-amber) 82%,#ea580c),var(--zh-amber))}
  .zh-meter.zh-danger i{background:linear-gradient(90deg,color-mix(in srgb,var(--zh-red) 82%,#be123c),var(--zh-red))}
  .zh-meter.zh-none i{background:var(--zh-muted)}
  .zh-meter.zh-mini{height:4px;flex:1;min-width:22px}

  /* current model quota: side-by-side framed bento cards */
  .zh-qgrid{display:grid;grid-template-columns:1fr;gap:8px}
  .zh-qgrid-2{grid-template-columns:repeat(2,minmax(0,1fr))}
  .zh-qbox{display:flex;flex-direction:column;gap:6px;padding:10px 11px;border-radius:10px;
    border:1px solid var(--zh-line);background:var(--zh-fill);transition:border-color .15s,background .15s}
  .zh-qbox.zh-w5h{border-color:color-mix(in srgb,var(--zh-c5h) 30%,transparent);background:color-mix(in srgb,var(--zh-c5h) 6.5%,transparent)}
  .zh-qbox.zh-w5h:hover{border-color:color-mix(in srgb,var(--zh-c5h) 48%,transparent);background:color-mix(in srgb,var(--zh-c5h) 9%,transparent)}
  .zh-qbox.zh-w7d{border-color:color-mix(in srgb,var(--zh-c7d) 30%,transparent);background:color-mix(in srgb,var(--zh-c7d) 6.5%,transparent)}
  .zh-qbox.zh-w7d:hover{border-color:color-mix(in srgb,var(--zh-c7d) 48%,transparent);background:color-mix(in srgb,var(--zh-c7d) 9%,transparent)}
  .zh-qbox.zh-st-warn{border-color:color-mix(in srgb,var(--zh-amber) 38%,transparent);background:color-mix(in srgb,var(--zh-amber) 7%,transparent)}
  .zh-qbox.zh-st-danger{border-color:color-mix(in srgb,var(--zh-red) 42%,transparent);background:color-mix(in srgb,var(--zh-red) 8%,transparent)}
  .zh-qbox-h{display:flex;align-items:center;justify-content:space-between;gap:4px;min-height:16px}
  .zh-qbox-lbl{display:inline-flex;align-items:center;gap:5px;font-size:11px;font-weight:600;white-space:nowrap}
  .zh-qbox.zh-w5h .zh-qbox-lbl{color:var(--zh-c5h-t)}
  .zh-qbox.zh-w7d .zh-qbox-lbl{color:var(--zh-c7d-t)}
  .zh-qbox-val{font-size:19px;font-weight:700;line-height:1.1;letter-spacing:-.02em}
  .zh-qbox-r{font-size:10.5px;color:var(--zh-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .zh-tag{font-style:normal;font-size:9.5px;font-weight:600;padding:0 5px;height:15px;line-height:15px;border-radius:4px;white-space:nowrap;
    color:var(--zh-fg);background:color-mix(in srgb,var(--zh-fg) 12%,transparent)}
  .zh-off{opacity:.5}

  /* all models matrix: left names + two distinct framed column boxes (5h & 7d) */
  .zh-ov-wrap{display:flex;align-items:stretch;gap:7px;margin-top:4px;padding-top:10px;border-top:1px dashed var(--zh-line)}
  .zh-ov-names{display:flex;flex-direction:column;flex:0 0 auto;min-width:84px;max-width:118px;padding:7px 2px 7px 0}
  .zh-ov-cap{height:20px;line-height:20px;font-size:10.5px;font-weight:500;color:var(--zh-muted);margin-bottom:3px;white-space:nowrap}
  .zh-ov-name{height:26px;display:flex;align-items:center;gap:5px;font-size:11.5px;font-weight:500;color:var(--zh-fg2);white-space:nowrap;overflow:hidden}
  .zh-ov-name.zh-cur{color:var(--zh-fg);font-weight:600}
  .zh-ov-name span{overflow:hidden;text-overflow:ellipsis}
  .zh-ov-name i{font-style:normal;font-size:9px;font-weight:600;padding:0 4px;height:14px;line-height:14px;border-radius:4px;flex:none;
    color:var(--zh-c5h-t);background:color-mix(in srgb,var(--zh-c5h) 16%,transparent)}
  .zh-ov-box{flex:1 1 0;min-width:0;display:flex;flex-direction:column;padding:6px 8px;border-radius:10px;
    border:1px solid var(--zh-line);background:var(--zh-fill)}
  .zh-ov-box.zh-w5h{border-color:color-mix(in srgb,var(--zh-c5h) 34%,transparent);background:color-mix(in srgb,var(--zh-c5h) 5.5%,transparent)}
  .zh-ov-box.zh-w7d{border-color:color-mix(in srgb,var(--zh-c7d) 34%,transparent);background:color-mix(in srgb,var(--zh-c7d) 5.5%,transparent)}
  .zh-ov-bh{height:20px;display:flex;align-items:center;gap:4px;font-size:10.5px;font-weight:600;margin-bottom:3px;white-space:nowrap}
  .zh-ov-box.zh-w5h .zh-ov-bh{color:var(--zh-c5h-t)}
  .zh-ov-box.zh-w7d .zh-ov-bh{color:var(--zh-c7d-t)}
  .zh-ov-cell{height:26px;display:flex;align-items:center;gap:7px;min-width:0}
  .zh-ov-cell b{width:32px;text-align:right;font-size:11.5px;font-weight:600;flex:none}
  .zh-ov-cell.zh-na{justify-content:flex-end;color:var(--zh-muted);font-size:11px}

  /* last turn + plan */
  .zh-kv{display:flex;flex-wrap:wrap;gap:6px;font-size:11px;color:var(--zh-muted)}
  .zh-kv>span{display:inline-flex;align-items:center;gap:4px;padding:3px 8px;border-radius:6px;background:var(--zh-fill);box-shadow:inset 0 0 0 1px var(--zh-line)}
  .zh-kv b{color:var(--zh-fg);font-weight:600}
  .zh-plan{display:flex;align-items:center;gap:8px;font-size:11.5px;min-width:0}
  .zh-plan.zh-gap{margin-top:4px;padding-top:10px;border-top:1px dashed var(--zh-line)}
  .zh-plan-l{font-size:11px;font-weight:500;color:var(--zh-muted);flex:none}
  .zh-plan-badge{font-size:11px;font-weight:600;padding:2px 8px;border-radius:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;
    color:var(--zh-c7d-t);background:color-mix(in srgb,var(--zh-c7d) 12%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--zh-c7d) 24%,transparent)}
  .zh-credits{margin-left:auto;display:flex;gap:8px;flex:none;color:var(--zh-muted);font-size:11px}
  .zh-credit b{color:var(--zh-fg);font-weight:600;margin-left:2px}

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

  .zh-err{display:flex;align-items:flex-start;gap:8px;margin:0 12px 12px;padding:8px 10px;border-radius:8px;font-size:11.5px;color:var(--zh-red);background:color-mix(in srgb,var(--zh-red) 10%,transparent)}
  .zh-skel .zh-hd,.zh-skel .zh-sec{gap:9px}
  .zh-skel i{display:block;height:10px;border-radius:4px;background:linear-gradient(90deg,var(--zh-fill2) 30%,var(--zh-track) 50%,var(--zh-fill2) 70%) 0 0/300% 100%;animation:zhShimmer 1.4s ease-in-out infinite}

  /* rings */
  .zh-ring{flex:none;display:block}
  .zh-ring circle{fill:none}
  .zh-ring-t{stroke:var(--zh-track)}
  .zh-ring-f{stroke-linecap:round;transition:stroke-dasharray .5s cubic-bezier(.2,.8,.2,1)}
  .zh-ring.zh-ok.zh-wctx .zh-ring-f{stroke:var(--zh-c5h)}
  .zh-ring.zh-ok.zh-w5h .zh-ring-f{stroke:var(--zh-c5h)}
  .zh-ring.zh-ok.zh-w7d .zh-ring-f{stroke:var(--zh-c7d)}
  .zh-ring.zh-ok.zh-wdef .zh-ring-f{stroke:var(--zh-green)}
  .zh-ring.zh-warn .zh-ring-f{stroke:var(--zh-amber)}
  .zh-ring.zh-danger .zh-ring-f{stroke:var(--zh-red)}
  .zh-ring.zh-none .zh-ring-f{stroke:var(--zh-muted)}

  @container (max-width:320px){
    .zh-qgrid-2{grid-template-columns:1fr}
    .zh-ov-wrap{flex-wrap:wrap}
    .zh-ov-names{min-width:70px}
  }
  @keyframes zhBreath{0%,100%{opacity:1}50%{opacity:.35}}
  @keyframes zhShimmer{0%{background-position:100% 0}100%{background-position:0 0}}
  @media (prefers-reduced-motion:reduce){.zh-card *,.zh-ring *{animation:none!important;transition:none!important}}
  `;

  window.ZhHudCard = {
    renderCard, renderPill, css, esc, tok, pct, clock, span, level, quotaLevel,
    elapsed, ago, tick, ring, currentLimits, quotaGroups, bindingLimit, pillQuota, spanShort, detectTheme,
  };
})();
