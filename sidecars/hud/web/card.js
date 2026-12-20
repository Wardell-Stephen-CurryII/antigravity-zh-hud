/* Shared renderer for the usage card (side pane + in-app floating HUD).
 * Plain script, no modules: defines window.ZhHudCard. */
(function () {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function tok(n) {
    n = Number(n) || 0;
    if (n < 1000) return String(n);
    if (n < 1e6) return (n / 1000).toFixed(n < 10000 ? 1 : 0).replace(/\.0$/, '') + 'k';
    return (n / 1e6).toFixed(n < 1e7 ? 2 : 1).replace(/\.?0+$/, '') + 'M';
  }
  const pct = (f, digits = 0) => (f === null || f === undefined ? '—' : (Math.max(0, f) * 100).toFixed(digits) + '%');

  function clock(ms) {
    if (!ms) return '';
    const d = new Date(ms), now = new Date();
    const hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diff = Math.round((day(d) - day(now)) / 86400000);
    if (diff === 0) return hm;
    if (diff === 1) return `明天 ${hm}`;
    if (diff === -1) return `昨天 ${hm}`;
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
  function elapsed(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}`;
  }
  const resetText = (reset) => (reset ? `${span(reset - Date.now())}后重置（${clock(reset)}）` : '');

  function level(f, warn, danger) {
    if (f === null || f === undefined) return 'none';
    if (f >= danger) return 'danger';
    if (f >= warn) return 'warn';
    return 'ok';
  }
  // Quota is "remaining": low remaining is bad.
  const quotaLevel = (rem) => (rem === null || rem === undefined ? 'none' : rem <= 0.05 ? 'danger' : rem <= 0.2 ? 'warn' : 'ok');

  const GROUP_ZH = {
    'System Prompt': '系统提示', 'Tools': '工具', 'Skills': '技能', 'Plugins': '插件', 'Subagents': '子代理',
    'Chat Messages': '对话', 'Rules': '规则', 'Memories': '记忆', 'Files': '文件', 'MCP': 'MCP', 'Workflows': '工作流',
  };
  const GROUP_COLORS = ['#4f8cff', '#9b6bff', '#2bb3a3', '#f2a541', '#e5679a', '#7aa0c4', '#a0b85a', '#c48a6a'];

  const STATUS = {
    running: ['运行中', 'run'],
    waiting: ['等你确认', 'ask'],
    idle: ['空闲', 'idle'],
    none: ['无对话', 'idle'],
  };

  function taskLine(d) {
    const t = d.task;
    if (!t) return '';
    const [label, cls] = STATUS[t.status] || STATUS.idle;
    let extra = '';
    if ((t.status === 'running' || t.status === 'waiting') && t.runningSince) extra = `已运行 ${elapsed(Date.now() - t.runningSince)}`;
    else if (t.lastDoneAt) extra = `上次完成 ${clock(t.lastDoneAt)}`;
    return `<span class="zh-chip zh-${cls}"><i></i>${label}</span>${extra ? `<span class="zh-muted">${esc(extra)}</span>` : ''}`;
  }

  function bar(fraction, lvl) {
    const w = Math.max(0, Math.min(1, fraction || 0)) * 100;
    return `<div class="zh-bar"><div class="zh-fill zh-${lvl}" style="width:${w.toFixed(1)}%"></div></div>`;
  }

  function renderCard(d) {
    if (!d) return '<div class="zh-card"><div class="zh-muted">正在读取…</div></div>';
    const th = d.thresholds || { warn: 0.85, danger: 0.95 };
    const out = [];
    const title = d.conversation?.title || (d.conversation ? '当前对话' : '暂无对话');
    out.push(`<div class="zh-head"><div class="zh-title" title="${esc(title)}">${esc(title)}</div><div class="zh-task">${taskLine(d)}</div></div>`);

    // Context window
    const c = d.context;
    if (c && c.max) {
      const lvl = level(c.pct, th.warn, th.danger);
      out.push(`<div class="zh-sec"><div class="zh-row"><span class="zh-label">上下文</span><span class="zh-val zh-${lvl}-t">${tok(c.used)} / ${tok(c.max)}<b>${pct(c.pct, 1)}</b></span></div>${bar(c.pct, lvl)}`);
      if (c.groups?.length) {
        const total = c.groups.reduce((s, g) => s + g.tokens, 0) || 1;
        out.push('<div class="zh-stack">' + c.groups.map((g, i) => `<span style="width:${(g.tokens / total * 100).toFixed(2)}%;background:${GROUP_COLORS[i % GROUP_COLORS.length]}" title="${esc(GROUP_ZH[g.name] || g.name)} ${tok(g.tokens)}"></span>`).join('') + '</div>');
        out.push('<div class="zh-legend">' + c.groups.map((g, i) => `<span><i style="background:${GROUP_COLORS[i % GROUP_COLORS.length]}"></i>${esc(GROUP_ZH[g.name] || g.name)} ${tok(g.tokens)}</span>`).join('') + '</div>');
      }
      if (lvl !== 'ok') out.push(`<div class="zh-alert zh-${lvl}-bg">上下文已用 ${pct(c.pct)}，快满了：建议用 <code>/compact</code> 压缩，或开一个新对话。</div>`);
      out.push('</div>');
    } else {
      out.push('<div class="zh-sec"><div class="zh-row"><span class="zh-label">上下文</span><span class="zh-muted">发送第一条消息后显示</span></div></div>');
    }

    // Current model quota
    const q = d.quota;
    out.push('<div class="zh-sec">');
    out.push(`<div class="zh-row"><span class="zh-label">当前模型</span><span class="zh-val">${esc(d.model?.label || '—')}</span></div>`);
    if (q) {
      const ql = quotaLevel(q.pct);
      out.push(`<div class="zh-row"><span class="zh-label">额度剩余</span><span class="zh-val zh-${ql}-t">${pct(q.pct)}</span></div>${bar(q.pct, ql)}`);
      out.push(`<div class="zh-row zh-sub"><span>${esc(q.pool)} 额度池</span><span>${esc(resetText(q.reset))}</span></div>`);
    } else if (d.model) {
      out.push('<div class="zh-row zh-sub"><span>此模型暂无额度信息</span></div>');
    }
    out.push('</div>');

    // All pools
    if (d.pools?.length) {
      out.push('<div class="zh-sec"><div class="zh-label zh-block">全部模型额度</div>');
      for (const p of d.pools) {
        const ql = quotaLevel(p.pct);
        out.push(`<div class="zh-pool" title="${esc(p.families.join('、'))}"><span class="zh-pname">${esc(p.name)}</span><div class="zh-bar zh-mini"><div class="zh-fill zh-${ql}" style="width:${(Math.max(0, Math.min(1, p.pct || 0)) * 100).toFixed(1)}%"></div></div><span class="zh-pval zh-${ql}-t">${pct(p.pct)}</span><span class="zh-preset">${p.reset ? '⏱ ' + esc(clock(p.reset)) : ''}</span></div>`);
      }
      out.push('</div>');
    }

    // Last turn tokens
    const lt = d.lastTurn;
    if (lt && (lt.input || lt.output || lt.cacheRead)) {
      out.push(`<div class="zh-sec"><div class="zh-row"><span class="zh-label">上一轮</span><span class="zh-val zh-small">输入 ${tok(lt.input)} · 输出 ${tok(lt.output)} · 缓存命中 ${tok(lt.cacheRead)}</span></div></div>`);
    }

    // Plan
    const pl = d.plan;
    if (pl && (pl.name || pl.promptCredits !== null)) {
      const bits = [];
      if (pl.promptCredits !== null && pl.promptCredits !== undefined) bits.push(`Prompt ${pl.promptCredits}`);
      if (pl.flowCredits !== null && pl.flowCredits !== undefined) bits.push(`Flow ${pl.flowCredits}`);
      out.push(`<div class="zh-sec"><div class="zh-row"><span class="zh-label">套餐</span><span class="zh-val zh-small">${esc(pl.name || '—')}${bits.length ? ' · ' + esc(bits.join(' · ')) : ''}</span></div></div>`);
    }

    // Unread conversations
    if (d.unread?.length) {
      out.push('<div class="zh-sec"><div class="zh-label zh-block">新消息</div>');
      for (const u of d.unread.slice(0, 4)) {
        out.push(`<div class="zh-unread" data-conv="${esc(u.id)}"><i class="zh-dot zh-${u.kind === 'ask' ? 'ask' : 'done'}"></i><span class="zh-utitle">${esc(u.title || '未命名对话')}</span><span class="zh-muted">${u.kind === 'ask' ? '等你确认' : '已结束'} ${esc(clock(u.at))}</span></div>`);
      }
      out.push('</div>');
    }

    if (d.error) out.push(`<div class="zh-err">${esc(d.error)}</div>`);
    return `<div class="zh-card">${out.join('')}</div>`;
  }

  /** Collapsed capsule text: "● 上下文 9% · 额度 98%". */
  function renderPill(d) {
    if (!d) return '<span class="zh-pdot zh-idle"></span><span>读取中</span>';
    const th = d.thresholds || { warn: 0.85, danger: 0.95 };
    const c = d.context, q = d.quota;
    const st = d.task?.status || 'idle';
    const cl = c && c.max ? level(c.pct, th.warn, th.danger) : 'none';
    const ql = q ? quotaLevel(q.pct) : 'none';
    const parts = [`<span class="zh-pdot zh-${(STATUS[st] || STATUS.idle)[1]}"></span>`];
    parts.push(`<span class="zh-${cl}-t">上下文 ${c && c.max ? pct(c.pct) : '—'}</span>`);
    parts.push('<span class="zh-sep">·</span>');
    parts.push(`<span class="zh-${ql}-t">额度 ${q ? pct(q.pct) : '—'}</span>`);
    if (q?.reset) parts.push(`<span class="zh-sep">·</span><span class="zh-muted">${esc(clock(q.reset))} 重置</span>`);
    return parts.join('');
  }

  const css = `
  .zh-card{font:12px/1.45 var(--font-family,-apple-system,BlinkMacSystemFont,"PingFang SC","Helvetica Neue",sans-serif);color:var(--foreground,#1d1f21);display:flex;flex-direction:column;gap:10px}
  .zh-head{display:flex;flex-direction:column;gap:4px}
  .zh-title{font-weight:600;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .zh-task{display:flex;gap:8px;align-items:center}
  .zh-chip{display:inline-flex;align-items:center;gap:5px;padding:1px 8px;border-radius:999px;font-size:11px;background:color-mix(in srgb,var(--foreground,#888) 8%,transparent)}
  .zh-chip i{width:6px;height:6px;border-radius:50%;background:currentColor}
  .zh-chip.zh-run{color:#3b82f6}.zh-chip.zh-ask{color:#f59e0b}.zh-chip.zh-idle{color:var(--muted-foreground,#7a828a)}
  .zh-chip.zh-run i{animation:zhPulse 1.2s ease-in-out infinite}
  .zh-sec{display:flex;flex-direction:column;gap:5px;padding-top:9px;border-top:1px solid color-mix(in srgb,var(--foreground,#888) 9%,transparent)}
  .zh-row{display:flex;justify-content:space-between;align-items:baseline;gap:10px}
  .zh-sub{font-size:11px;color:var(--muted-foreground,#7a828a)}
  .zh-label{color:var(--muted-foreground,#7a828a);flex:none}
  .zh-block{display:block}
  .zh-val{font-weight:600;text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .zh-val b{margin-left:6px;font-weight:700}
  .zh-small{font-weight:500;font-size:11.5px}
  .zh-muted{color:var(--muted-foreground,#7a828a);font-size:11px}
  .zh-bar{height:6px;border-radius:99px;background:color-mix(in srgb,var(--foreground,#888) 10%,transparent);overflow:hidden}
  .zh-bar.zh-mini{height:4px;flex:1}
  .zh-fill{height:100%;border-radius:99px;transition:width .4s ease}
  .zh-ok{background:#22a06b}.zh-warn{background:#e2a03f}.zh-danger{background:#e5484d}.zh-none{background:#888}
  .zh-ok-t{color:#1f9d63}.zh-warn-t{color:#d48a1e}.zh-danger-t{color:#e5484d}.zh-none-t{color:inherit}
  .zh-stack{display:flex;height:5px;border-radius:99px;overflow:hidden;gap:1px}
  .zh-legend{display:flex;flex-wrap:wrap;gap:3px 10px;font-size:11px;color:var(--muted-foreground,#7a828a)}
  .zh-legend i{display:inline-block;width:7px;height:7px;border-radius:2px;margin-right:4px;vertical-align:0}
  .zh-alert{font-size:11.5px;padding:6px 8px;border-radius:8px}
  .zh-alert code{font-family:var(--editor-font-family,ui-monospace,Menlo,monospace);font-size:11px}
  .zh-warn-bg{background:color-mix(in srgb,#e2a03f 16%,transparent);color:#b7791f}
  .zh-danger-bg{background:color-mix(in srgb,#e5484d 16%,transparent);color:#d23c41}
  .zh-pool{display:flex;align-items:center;gap:8px;font-size:11.5px}
  .zh-pname{flex:none;max-width:110px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .zh-pval{flex:none;width:36px;text-align:right;font-weight:600;font-variant-numeric:tabular-nums}
  .zh-preset{flex:none;text-align:right;color:var(--muted-foreground,#7a828a);font-size:11px;white-space:nowrap}
  .zh-unread{display:flex;align-items:center;gap:7px;font-size:11.5px;cursor:pointer;border-radius:6px;padding:2px 4px;margin:0 -4px}
  .zh-unread:hover{background:color-mix(in srgb,var(--foreground,#888) 7%,transparent)}
  .zh-utitle{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .zh-dot{width:7px;height:7px;border-radius:50%;flex:none}
  .zh-dot.zh-done{background:#ff3b30}.zh-dot.zh-ask{background:#f59e0b}
  .zh-err{font-size:11px;color:#e5484d}
  @keyframes zhPulse{0%,100%{opacity:1}50%{opacity:.35}}
  `;

  window.ZhHudCard = { renderCard, renderPill, css, esc, tok, pct, clock, span, level, quotaLevel };
})();
