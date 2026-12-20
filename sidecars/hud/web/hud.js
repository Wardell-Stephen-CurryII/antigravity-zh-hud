/* In-app floating HUD (enhanced mode). Injected into the Antigravity window by
 * the sidecar through the app's DevTools endpoint. Talks back through the
 * CDP binding window.__zhHudEmit; receives data via window.__zhHud.update(). */
(function () {
  const CFG = window.__ZH_HUD_CFG__ || {};
  const C = window.ZhHudCard;
  const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
  const emit = (o) => { try { window.__zhHudEmit && window.__zhHudEmit(JSON.stringify(o)); } catch (e) {} };
  const timers = [];
  const every = (fn, ms) => timers.push(setInterval(fn, ms));
  let host, root, pill, panel, dots, badgeEl;
  let data = null;
  let expanded = false;
  let hoverTimer = 0, leaveTimer = 0;
  let lastUnreadAt = Number(localStorage.getItem('zhHudSeenAt') || 0);
  let lastState = '';

  function currentConv() {
    // Hub routes look like /c/<conversationId>?project=<projectId>&tab=...
    const m = location.pathname.match(/\/c\/([0-9a-f-]{36})/i);
    if (m) return m[1].toLowerCase();
    const ids = location.pathname.match(UUID);
    return ids ? ids[ids.length - 1].toLowerCase() : '';
  }

  function reportState(force) {
    const st = { type: 'state', conv: currentConv(), focused: document.hasFocus(), visible: document.visibilityState === 'visible', href: location.pathname };
    const key = JSON.stringify(st);
    if (!force && key === lastState) return;
    lastState = key;
    emit(st);
  }

  const HUD_CSS = `
  :host{all:initial}
  .wrap{position:fixed;z-index:2147483000;font:12px/1.4 var(--font-family,-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif);color:var(--foreground,#1d1f21)}
  .pill{position:relative;display:flex;align-items:center;gap:6px;height:28px;padding:0 12px;border-radius:999px;cursor:grab;user-select:none;white-space:nowrap;
    background:color-mix(in srgb,var(--card,#fff) 88%,transparent);backdrop-filter:blur(14px) saturate(1.4);-webkit-backdrop-filter:blur(14px) saturate(1.4);
    border:1px solid var(--card-border,rgba(0,0,0,.1));box-shadow:0 4px 18px rgba(0,0,0,.12);font-size:11.5px;font-variant-numeric:tabular-nums;transition:box-shadow .2s, opacity .2s;opacity:.92}
  .pill:hover{opacity:1;box-shadow:0 6px 24px rgba(0,0,0,.18)}
  .pill.dragging{cursor:grabbing}
  .zh-sep{opacity:.4}
  .zh-pdot{width:7px;height:7px;border-radius:50%;background:#9aa3ab;flex:none}
  .zh-pdot.zh-run{background:#3b82f6;animation:zhPulse 1.2s ease-in-out infinite}
  .zh-pdot.zh-ask{background:#f59e0b;animation:zhPulse .8s ease-in-out infinite}
  .badge{position:absolute;top:-3px;right:-3px;width:10px;height:10px;border-radius:50%;background:#ff3b30;border:2px solid var(--card,#fff);display:none}
  .badge.on{display:block}
  .badge.ask{background:#f59e0b}
  .pill.bounce{animation:zhBounce .9s cubic-bezier(.28,.84,.42,1) 2}
  .pill.warn{border-color:#e2a03f;box-shadow:0 0 0 2px color-mix(in srgb,#e2a03f 35%,transparent)}
  .pill.danger{border-color:#e5484d;animation:zhGlow 1.6s ease-in-out infinite}
  .panel{position:absolute;right:0;width:340px;overflow:auto;padding:14px;border-radius:14px;
    background:var(--card,#fff);border:1px solid var(--card-border,rgba(0,0,0,.1));box-shadow:0 12px 40px rgba(0,0,0,.22);
    opacity:0;transform:translateY(6px) scale(.98);pointer-events:none;transition:opacity .16s ease, transform .16s ease}
  .panel.up{bottom:36px;transform-origin:bottom right}
  .panel.down{top:36px;transform-origin:top right}
  .panel.open{opacity:1;transform:none;pointer-events:auto}
  .foot{margin-top:10px;font-size:10.5px;color:var(--muted-foreground,#7a828a);display:flex;justify-content:space-between}
  @keyframes zhBounce{0%,100%{transform:translateY(0)}30%{transform:translateY(-9px)}50%{transform:translateY(0)}70%{transform:translateY(-4px)}}
  @keyframes zhGlow{0%,100%{box-shadow:0 0 0 2px color-mix(in srgb,#e5484d 25%,transparent)}50%{box-shadow:0 0 0 5px color-mix(in srgb,#e5484d 35%,transparent)}}
  .dots{position:fixed;inset:0;pointer-events:none;z-index:2147482999}
  .sdot{position:fixed;width:8px;height:8px;border-radius:50%;background:#ff3b30;box-shadow:0 0 0 2px var(--background,#fff);transform:translate(-50%,-50%);animation:zhPop .35s ease-out}
  .sdot.ask{background:#f59e0b}
  @keyframes zhPop{0%{transform:translate(-50%,-50%) scale(0)}70%{transform:translate(-50%,-50%) scale(1.35)}100%{transform:translate(-50%,-50%) scale(1)}}
  `;

  function loadPos() {
    try { const p = JSON.parse(localStorage.getItem('zhHudPos') || ''); if (p && p.right >= 0 && p.bottom >= 0) return p; } catch (e) {}
    return { right: 18, bottom: 86 };
  }
  function applyPos(p) {
    const w = root.querySelector('.wrap');
    const maxR = Math.max(0, window.innerWidth - 80), maxB = Math.max(0, window.innerHeight - 40);
    w.style.right = Math.min(maxR, Math.max(0, p.right)) + 'px';
    w.style.bottom = Math.min(maxB, Math.max(0, p.bottom)) + 'px';
    const up = p.bottom < window.innerHeight / 2;
    panel.classList.toggle('up', up);
    panel.classList.toggle('down', !up);
  }

  function mount() {
    if (host || !document.body) return;
    host = document.createElement('div');
    host.id = 'zh-hud-host';
    host.setAttribute('data-zh-skip', '1');
    root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${C.css}${HUD_CSS}</style>
      <div class="dots"></div>
      <div class="wrap"><div class="panel up"></div><div class="pill" title="Antigravity 用量（拖动可移动位置）"></div></div>`;
    pill = root.querySelector('.pill');
    panel = root.querySelector('.panel');
    dots = root.querySelector('.dots');
    badgeEl = document.createElement('span');
    badgeEl.className = 'badge';
    pill.appendChild(badgeEl);
    (document.body || document.documentElement).appendChild(host);
    let pos = loadPos();
    applyPos(pos);
    window.addEventListener('resize', () => applyPos(pos));

    const wrap = root.querySelector('.wrap');
    wrap.addEventListener('mouseenter', () => {
      clearTimeout(leaveTimer);
      hoverTimer = setTimeout(() => setExpanded(true), 120);
    });
    wrap.addEventListener('mouseleave', () => {
      clearTimeout(hoverTimer);
      leaveTimer = setTimeout(() => setExpanded(false), 320);
    });

    // Drag to move.
    let drag = null;
    pill.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      drag = { x: e.clientX, y: e.clientY, r: pos.right, b: pos.bottom, moved: false };
      e.preventDefault();
    });
    window.addEventListener('mousemove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      if (!drag.moved) { drag.moved = true; setExpanded(false); pill.classList.add('dragging'); }
      pos = { right: drag.r - dx, bottom: drag.b - dy };
      applyPos(pos);
    }, true);
    window.addEventListener('mouseup', () => {
      if (!drag) return;
      if (drag.moved) { localStorage.setItem('zhHudPos', JSON.stringify(pos)); pill.classList.remove('dragging'); }
      drag = null;
    }, true);

    panel.addEventListener('click', (e) => {
      const row = e.target.closest('[data-conv]');
      if (!row) return;
      const id = row.getAttribute('data-conv');
      emit({ type: 'seen', conv: id });
      const el = findConvElements(id)[0];
      if (el) el.click();
    });
    render();
  }

  function setExpanded(v) {
    expanded = v;
    if (!panel) return;
    panel.classList.toggle('open', v);
    if (v) {
      const r = pill.getBoundingClientRect();
      const room = panel.classList.contains('up') ? r.top - 16 : window.innerHeight - r.bottom - 16;
      panel.style.maxHeight = Math.max(200, Math.min(620, room)) + 'px';
      renderPanel();
      // Hovering acknowledges the capsule badge.
      const newest = (data?.unread || [])[0];
      if (newest) { lastUnreadAt = newest.at; localStorage.setItem('zhHudSeenAt', String(lastUnreadAt)); }
      updateBadge();
    }
  }

  function renderPanel() {
    if (!panel) return;
    const e = data?.enhanced || {};
    panel.innerHTML = C.renderCard(data) + `<div class="foot"><span>Antigravity 中文增强</span><span>${e.windows ? '增强模式 · 已连接' : ''}</span></div>`;
  }

  let prevNewest = 0;
  function updateBadge() {
    if (!pill) return;
    const badge = badgeEl;
    const list = data?.unread || [];
    const fresh = list.filter((u) => u.at > lastUnreadAt);
    badge.classList.toggle('on', fresh.length > 0);
    badge.classList.toggle('ask', fresh.length > 0 && fresh[0].kind === 'ask');
    const newest = list[0]?.at || 0;
    if (newest > prevNewest && prevNewest !== 0 && fresh.length) {
      pill.classList.remove('bounce');
      void pill.offsetWidth;
      pill.classList.add('bounce');
    }
    prevNewest = Math.max(prevNewest, newest) || newest || 1;
  }

  function render() {
    if (!pill) return;
    const show = CFG.hud?.enabled !== false;
    root.querySelector('.wrap').style.display = show ? '' : 'none';
    pill.innerHTML = C.renderPill(data);
    pill.appendChild(badgeEl);
    const c = data?.context, th = data?.thresholds || {};
    const lvl = c && c.max ? C.level(c.pct, th.warn || 0.85, th.danger || 0.95) : 'none';
    pill.classList.toggle('warn', lvl === 'warn');
    pill.classList.toggle('danger', lvl === 'danger');
    updateBadge();
    if (expanded) renderPanel();
  }

  // ---- sidebar red dots (overlay; the app's DOM is never modified) ----------
  function findConvElements(id) {
    if (!id) return [];
    const sel = `a[href*="${id}"],[data-conversation-id="${id}"],[data-cascade-id="${id}"],[data-id="${id}"],[data-testid*="${id}"]`;
    let list = [];
    try { list = [...document.querySelectorAll(sel)]; } catch (e) {}
    return list.filter((el) => !host || !host.contains(el));
  }

  function drawDots() {
    if (!dots) return;
    const want = (data?.unread || []).filter((u) => u.id !== currentConv() || !document.hasFocus());
    const html = [];
    for (const u of want) {
      const el = findConvElements(u.id).find((e) => e.offsetParent !== null);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 20 || r.height < 8 || r.bottom < 0 || r.top > window.innerHeight) continue;
      // Left padding of the sidebar row, like Codex's unread dot.
      html.push(`<span class="sdot ${u.kind === 'ask' ? 'ask' : ''}" data-id="${u.id}" style="left:${Math.round(r.left + 6)}px;top:${Math.round(r.top + r.height / 2)}px"></span>`);
    }
    const next = html.join('');
    if (dots.__html !== next) { dots.innerHTML = next; dots.__html = next; }
  }

  // ---- public API --------------------------------------------------------------
  window.__zhHud = {
    update(d) { data = d; render(); drawDots(); },
    destroy() {
      timers.forEach(clearInterval);
      if (host) host.remove();
      host = null;
      delete window.__zhHud;
    },
    debug() { return { conv: currentConv(), data }; },
    expand(v) { setExpanded(v !== false); },
  };

  function start() {
    mount();
    reportState(true);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
  every(() => { if (!host && document.body) start(); else if (host && !host.isConnected && document.body) { document.body.appendChild(host); } reportState(false); }, 1000);
  every(drawDots, 700);
  every(() => { if (data) render(); }, 30000);
  window.addEventListener('focus', () => reportState(true));
  window.addEventListener('blur', () => reportState(true));
  document.addEventListener('visibilitychange', () => reportState(true));
})();
