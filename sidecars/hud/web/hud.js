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
  const ac = typeof AbortController === 'function' ? new AbortController() : null;
  const sig = ac ? { signal: ac.signal } : undefined;
  let host, root, pill, pillContent, panel, bridge, dots, badgeEl;
  // Skip DOM writes when nothing visible changed (keeps animations/hover stable).
  const sameHtml = (el, html) => {
    const key = html.replace(/(data-since="\d+">)[^<]*/g, '$1');
    if (el.__key === key) return true;
    el.__key = key;
    return false;
  };
  let data = null;
  let expanded = false;
  let hoverTimer = 0, leaveTimer = 0;
  let lastUnreadAt = Number(localStorage.getItem('zhHudSeenAt') || 0);
  let lastState = '';
  let lastDockCount = -1;
  let flashDockCount = 0;
  let flashTimer = 0;
  let unsubNotifClick = null;

  function openConv(id) {
    if (!id) return;
    emit({ type: 'seen', conv: id });
    const el = findConvElements(id)[0];
    if (el) el.click();
    else if (/^[0-9a-f-]{36}$/i.test(id)) location.assign('/c/' + encodeURIComponent(id));
  }

  function syncDockBadge() {
    if (typeof navigator.setAppBadge !== 'function') return;
    const on = CFG.dockBadge !== false;
    const unreadCount = on ? (data?.unread?.length || 0) : 0;
    const count = Math.max(unreadCount, flashDockCount);
    if (count === lastDockCount) return;
    lastDockCount = count;
    try {
      if (count > 0) Promise.resolve(navigator.setAppBadge(count)).catch(() => {});
      else if (typeof navigator.clearAppBadge === 'function') Promise.resolve(navigator.clearAppBadge()).catch(() => {});
      else Promise.resolve(navigator.setAppBadge(0)).catch(() => {});
    } catch (e) {}
  }

  function currentConv() {
    // Hub routes look like /c/<conversationId>?project=<projectId>&tab=...
    const m = location.pathname.match(/\/c\/([0-9a-f-]{36})/i);
    if (m) return m[1].toLowerCase();
    const ids = location.pathname.match(UUID);
    return ids ? ids[ids.length - 1].toLowerCase() : '';
  }

  function currentModelLabel() {
    const els = document.querySelectorAll('[data-testid="model-selector-trigger"][data-model-selected="true"]');
    for (const el of els) {
      if (el.offsetParent === null) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      const lbl = (el.getAttribute('data-model-label') || '').trim();
      if (lbl) return lbl;
    }
    return '';
  }

  let stateTimer = 0;
  function scheduleState() {
    clearTimeout(stateTimer);
    stateTimer = setTimeout(() => reportState(false), 120);
  }

  function reportState(force) {
    const st = {
      type: 'state',
      conv: currentConv(),
      modelLabel: currentModelLabel(),
      focused: document.hasFocus(),
      visible: document.visibilityState === 'visible',
      href: location.pathname,
    };
    const key = JSON.stringify(st);
    if (!force && key === lastState) return;
    lastState = key;
    emit(st);
  }

  const HUD_CSS = `
  :host{all:initial}
  .wrap{position:fixed;z-index:2147483000;font:12px/1.4 var(--zh-font);color:var(--zh-fg);-webkit-font-smoothing:antialiased;
    --hud-glass:color-mix(in srgb,color-mix(in srgb,var(--zh-surface) 95%,var(--zh-fg)) 88%,transparent);
    --hud-edge:color-mix(in srgb,var(--zh-fg) 13%,transparent)}
  :host([data-theme="light"]) .wrap{
    --hud-glass:color-mix(in srgb,var(--zh-surface) 94%,transparent);
    --hud-edge:rgb(0 0 0 / .11)}
  .pill{position:relative;display:flex;align-items:center;gap:8px;height:31px;padding:0 12px;border-radius:16px;cursor:grab;user-select:none;-webkit-user-select:none;-webkit-app-region:no-drag;app-region:no-drag;white-space:nowrap;
    background:var(--hud-glass);backdrop-filter:blur(22px) saturate(1.8);-webkit-backdrop-filter:blur(22px) saturate(1.8);
    border:1px solid var(--hud-edge);
    box-shadow:0 1px 0 0 color-mix(in srgb,var(--zh-fg) 7%,transparent) inset,0 8px 24px -8px rgb(0 0 0 / .45),0 2px 6px -2px rgb(0 0 0 / .22);
    font-size:11.5px;font-weight:500;font-variant-numeric:tabular-nums;letter-spacing:.01em;
    transition:border-color .2s,box-shadow .2s,transform .2s cubic-bezier(.2,.8,.2,1)}
  .wrap:hover .pill{border-color:color-mix(in srgb,var(--zh-c5h) 38%,var(--hud-edge));
    box-shadow:0 1px 0 0 color-mix(in srgb,var(--zh-fg) 9%,transparent) inset,0 10px 28px -8px rgb(0 0 0 / .5),0 2px 8px -2px rgb(0 0 0 / .26)}
  .pill.dragging{cursor:grabbing;transform:scale(1.03);box-shadow:0 14px 34px -10px rgb(0 0 0 / .55),0 2px 6px -2px rgb(0 0 0 / .3)}
  .zh-pm{display:inline-flex;align-items:center;gap:5px}
  .zh-pl{color:var(--zh-muted);font-weight:400}
  .zh-pm b{font-weight:600}
  .zh-pq{display:inline-flex;align-items:center;gap:4px;padding:1px 6px;border-radius:99px;border:1px solid transparent}
  .zh-pq-w5h{background:color-mix(in srgb,var(--zh-c5h) 10%,transparent);border-color:color-mix(in srgb,var(--zh-c5h) 24%,transparent)}
  .zh-pq-w7d{background:color-mix(in srgb,var(--zh-c7d) 10%,transparent);border-color:color-mix(in srgb,var(--zh-c7d) 24%,transparent)}
  .zh-pq+.zh-pq{margin-left:3px}
  .zh-pq-w5h .zh-pl{color:var(--zh-c5h-t);opacity:.85;font-size:10.5px}
  .zh-pq-w7d .zh-pl{color:var(--zh-c7d-t);opacity:.85;font-size:10.5px}
  .pc{display:contents}
  .zh-pdiv{width:1px;height:13px;background:var(--zh-line);flex:none}
  .zh-preset{display:inline-flex;align-items:center;gap:3px;color:var(--zh-muted);font-weight:400;margin-left:-1px}
  .zh-pdot{position:relative;width:7px;height:7px;border-radius:50%;background:color-mix(in srgb,var(--zh-muted) 70%,transparent);flex:none}
  .zh-pdot.zh-run{background:var(--zh-c5h)}
  .zh-pdot.zh-ask{background:var(--zh-amber)}
  .zh-pdot.zh-run::after,.zh-pdot.zh-ask::after{content:"";position:absolute;inset:0;border-radius:50%;background:inherit;animation:zhPing 1.8s cubic-bezier(0,0,.2,1) infinite}
  .zh-pdot.zh-ask::after{animation-duration:1.1s}
  .badge{position:absolute;top:-3px;right:-3px;width:10px;height:10px;border-radius:50%;background:var(--zh-red);box-shadow:0 0 0 2px var(--zh-bg);display:none}
  .badge.on{display:block;animation:zhBadge .4s cubic-bezier(.2,.9,.3,1.4)}
  .badge.ask{background:var(--zh-amber)}
  .pill.bounce{animation:zhBounce 1s cubic-bezier(.28,.84,.42,1) 2}
  .pill.bounce::before{content:"";position:absolute;inset:-1px;border-radius:inherit;pointer-events:none;border:1.5px solid var(--zh-red);animation:zhRipple 1s cubic-bezier(.2,.8,.2,1) 2 both}
  .pill.bounce.ask::before{border-color:var(--zh-amber)}
  .pill.warn{border-color:color-mix(in srgb,var(--zh-amber) 55%,transparent);background:color-mix(in srgb,var(--zh-amber) 9%,var(--hud-glass))}
  .pill.danger{border-color:color-mix(in srgb,var(--zh-red) 70%,transparent);background:color-mix(in srgb,var(--zh-red) 12%,var(--hud-glass))}
  .panel{position:absolute;right:0;width:392px;max-width:calc(100vw - 24px);overflow:auto;overscroll-behavior:contain;border-radius:14px;
    background:var(--hud-glass);backdrop-filter:blur(28px) saturate(1.8);-webkit-backdrop-filter:blur(28px) saturate(1.8);
    border:1px solid var(--hud-edge);
    box-shadow:0 1px 0 0 color-mix(in srgb,var(--zh-fg) 6%,transparent) inset,0 24px 56px -16px rgb(0 0 0 / .62),0 8px 20px -8px rgb(0 0 0 / .35);
    opacity:0;transform:translateY(6px) scale(.97);pointer-events:none;visibility:hidden;
    transition:opacity .16s ease,transform .2s cubic-bezier(.2,.8,.2,1),visibility 0s linear .2s;scrollbar-width:thin;scrollbar-color:var(--zh-track) transparent}
  .panel::-webkit-scrollbar{width:10px}
  .panel::-webkit-scrollbar-thumb{background:var(--zh-track);border-radius:10px;border:3px solid transparent;background-clip:padding-box}
  .panel.up{bottom:38px;transform-origin:bottom right}
  .panel.down{top:38px;transform-origin:top right;transform:translateY(-6px) scale(.97)}
  .panel.align-l{left:0;right:auto}
  .panel.up.align-l{transform-origin:bottom left}
  .panel.down.align-l{transform-origin:top left}
  .panel.open{opacity:1;transform:none;pointer-events:auto;visibility:visible;-webkit-app-region:no-drag;app-region:no-drag;transition:opacity .16s ease,transform .22s cubic-bezier(.2,.8,.2,1),visibility 0s}
  .bridge{display:none;position:absolute;right:0;width:392px;max-width:calc(100vw - 24px);height:16px}
  .bridge.up{bottom:28px}
  .bridge.down{top:28px}
  .bridge.align-l{left:0;right:auto}
  .bridge.open{display:block;pointer-events:auto;-webkit-app-region:no-drag;app-region:no-drag}
  .foot{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px 16px;border-top:1px solid var(--zh-line);background:var(--zh-fill);font-size:10.5px;color:var(--zh-muted)}
  .foot .on{display:inline-flex;align-items:center;gap:6px}
  .foot .on i{width:6px;height:6px;border-radius:50%;background:var(--zh-green)}
  @keyframes zhBounce{0%,100%{transform:translateY(0)}25%{transform:translateY(-8px) scale(1.04)}45%{transform:translateY(0) scale(.98)}65%{transform:translateY(-3px)}85%{transform:translateY(0)}}
  @keyframes zhRipple{0%{opacity:.9;transform:scale(1)}100%{opacity:0;transform:scale(1.35,1.9)}}
  @keyframes zhPing{0%{transform:scale(1);opacity:.6}80%,100%{transform:scale(2.6);opacity:0}}
  .dots{position:fixed;inset:0;pointer-events:none;z-index:2147482999}
  .sdot{position:fixed;width:8px;height:8px;border-radius:50%;background:var(--zh-red);box-shadow:0 0 0 2px var(--zh-bg);transform:translate(-50%,-50%);animation:zhPop .35s ease-out}
  .sdot.ask{background:var(--zh-amber)}
  @keyframes zhPop{0%{transform:translate(-50%,-50%) scale(0)}70%{transform:translate(-50%,-50%) scale(1.35)}100%{transform:translate(-50%,-50%) scale(1)}}
  @keyframes zhBadge{0%{transform:scale(0)}70%{transform:scale(1.3)}100%{transform:scale(1)}}
  @media (prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
  `;

  const DEFAULT_POS = { right: 18, bottom: 86 };
  const EDGE_PAD = 6, TRAFFIC_W = 88, TRAFFIC_H = 42, PANEL_W = 392;
  let pos = { ...DEFAULT_POS };

  function loadPos() {
    try {
      const p = JSON.parse(localStorage.getItem('zhHudPos') || '');
      if (p && Number.isFinite(p.right) && Number.isFinite(p.bottom) && p.right >= 0 && p.bottom >= 0) {
        return { right: p.right, bottom: p.bottom };
      }
    } catch (e) {}
    return { ...DEFAULT_POS };
  }

  function applyPos(p) {
    if (!root) return { ...DEFAULT_POS };
    const w = root.querySelector('.wrap');
    if (!w) return { ...DEFAULT_POS };
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const pw = (pill && pill.offsetWidth) || 240;
    const ph = (pill && pill.offsetHeight) || 31;

    const minR = vw >= pw + EDGE_PAD * 2 ? EDGE_PAD : Math.max(0, Math.floor((vw - pw) / 2));
    const maxR = Math.max(minR, vw - pw - EDGE_PAD);
    const minB = vh >= ph + EDGE_PAD * 2 ? EDGE_PAD : Math.max(0, Math.floor((vh - ph) / 2));
    const maxB = Math.max(minB, vh - ph - EDGE_PAD);

    const rawR = Number.isFinite(Number(p?.right)) ? Number(p.right) : DEFAULT_POS.right;
    const rawB = Number.isFinite(Number(p?.bottom)) ? Number(p.bottom) : DEFAULT_POS.bottom;
    let right = Math.min(maxR, Math.max(minR, rawR));
    let bottom = Math.min(maxB, Math.max(minB, rawB));

    // Protect macOS top-left traffic-light window controls (left < 88, top < 42).
    const left = vw - right - pw;
    const top = vh - bottom - ph;
    if (left < TRAFFIC_W && top < TRAFFIC_H) {
      const maxRForTL = vw - pw - TRAFFIC_W;
      const maxBForTL = vh - ph - TRAFFIC_H;
      const canShiftRight = maxRForTL >= minR;
      const canShiftDown = maxBForTL >= minB;
      const shiftRightDist = TRAFFIC_W - left;
      const shiftDownDist = TRAFFIC_H - top;
      if (canShiftRight && (!canShiftDown || shiftRightDist <= shiftDownDist)) {
        right = maxRForTL;
      } else if (canShiftDown) {
        bottom = maxBForTL;
      } else {
        right = Math.max(0, maxRForTL);
      }
    }

    right = Math.round(right);
    bottom = Math.round(bottom);
    w.style.right = right + 'px';
    w.style.bottom = bottom + 'px';

    const up = bottom + ph / 2 < vh / 2;
    const panelW = Math.min(PANEL_W, Math.max(0, vw - 24));
    const panelPad = 12;
    const alignL = right + pw / 2 > vw / 2;
    let shiftPx = 0;
    if (alignL) {
      const wrapLeft = vw - right - pw;
      const overflowR = wrapLeft + panelW - (vw - panelPad);
      if (overflowR > 0) shiftPx = Math.min(Math.max(0, wrapLeft - panelPad), overflowR);
    } else {
      const wrapRight = vw - right;
      const overflowL = panelPad - (wrapRight - panelW);
      if (overflowL > 0) shiftPx = Math.min(Math.max(0, right - panelPad), overflowL);
    }

    for (const el of [panel, bridge]) {
      if (!el) continue;
      el.classList.toggle('up', up);
      el.classList.toggle('down', !up);
      el.classList.toggle('align-l', alignL);
      if (shiftPx > 0) {
        el.style.left = alignL ? `${-Math.round(shiftPx)}px` : '';
        el.style.right = alignL ? '' : `${-Math.round(shiftPx)}px`;
      } else {
        el.style.left = '';
        el.style.right = '';
      }
    }
    return { right, bottom };
  }

  function mount() {
    if (host || !document.body) return;
    host = document.createElement('div');
    host.id = 'zh-hud-host';
    host.setAttribute('data-zh-skip', '1');
    root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${C.css}${HUD_CSS}</style>
      <div class="dots"></div>
      <div class="wrap"><div class="bridge up"></div><div class="panel up"></div><div class="pill" title="Antigravity 用量（拖动可移动位置）"></div></div>`;
    pill = root.querySelector('.pill');
    panel = root.querySelector('.panel');
    bridge = root.querySelector('.bridge');
    dots = root.querySelector('.dots');
    badgeEl = document.createElement('span');
    badgeEl.className = 'badge';
    pillContent = document.createElement('span');
    pillContent.className = 'pc';
    pill.append(pillContent, badgeEl);
    pill.addEventListener('animationend', (e) => { if (e.animationName === 'zhBounce') pill.classList.remove('bounce'); });
    (document.body || document.documentElement).appendChild(host);
    syncTheme();
    pos = applyPos(loadPos());
    window.addEventListener('resize', () => applyPos(pos), sig);

    // Drag to move.
    let drag = null;
    const wrap = root.querySelector('.wrap');
    wrap.addEventListener('mouseenter', () => {
      if (drag) return;
      clearTimeout(leaveTimer);
      hoverTimer = setTimeout(() => { if (!drag) setExpanded(true); }, 120);
    });
    wrap.addEventListener('mouseleave', () => {
      clearTimeout(hoverTimer);
      leaveTimer = setTimeout(() => setExpanded(false), 320);
    });

    const endDrag = () => {
      if (!drag) return;
      if (drag.moved) { localStorage.setItem('zhHudPos', JSON.stringify(pos)); pill.classList.remove('dragging'); }
      drag = null;
    };
    pill.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      clearTimeout(hoverTimer);
      const cur = applyPos(pos);
      pos = cur;
      drag = { x: e.clientX, y: e.clientY, r: cur.right, b: cur.bottom, moved: false };
      e.preventDefault();
    });
    window.addEventListener('mousemove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      if (!drag.moved) { drag.moved = true; setExpanded(false); pill.classList.add('dragging'); }
      pos = applyPos({ right: drag.r - dx, bottom: drag.b - dy });
    }, ac ? { capture: true, signal: ac.signal } : true);
    window.addEventListener('mouseup', endDrag, ac ? { capture: true, signal: ac.signal } : true);
    window.addEventListener('blur', endDrag, sig);

    panel.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('[data-conv]')) { e.preventDefault(); e.target.closest('[data-conv]').click(); }
    });
    panel.addEventListener('click', (e) => {
      const row = e.target.closest('[data-conv]');
      if (!row) return;
      openConv(row.getAttribute('data-conv'));
    });
    render();
  }

  function setExpanded(v) {
    expanded = v;
    if (!panel) return;
    panel.classList.toggle('open', v);
    if (bridge) bridge.classList.toggle('open', v);
    if (v) {
      const r = pill.getBoundingClientRect();
      const room = panel.classList.contains('up') ? r.top - 16 : window.innerHeight - r.bottom - 16;
      panel.style.maxHeight = Math.max(220, Math.min(760, room)) + 'px';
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
    const html = C.renderCard(data) + `<div class="foot"><span>Antigravity 中文增强</span>${e.windows ? '<span class="on"><i></i>增强模式已连接</span>' : '<span>拖动胶囊可移动位置</span>'}</div>`;
    if (!sameHtml(panel, html)) panel.innerHTML = html;
    C.tick(panel);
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
      pill.classList.toggle('ask', list[0]?.kind === 'ask');
      pill.classList.add('bounce');
    }
    prevNewest = Math.max(prevNewest, newest) || newest || 1;
  }

  function syncTheme() {
    if (!host) return;
    const t = C.detectTheme(document.body);
    if (host.getAttribute('data-theme') !== t) host.setAttribute('data-theme', t);
  }

  function render() {
    if (!pill) return;
    syncTheme();
    const show = CFG.hud?.enabled !== false;
    root.querySelector('.wrap').style.display = show ? '' : 'none';
    const ph = C.renderPill(data);
    const changed = !sameHtml(pillContent, ph);
    if (changed) pillContent.innerHTML = ph;
    const c = data?.context, th = data?.thresholds || {};
    const lvl = c && c.max ? C.level(c.pct, th.warn || 0.85, th.danger || 0.95) : 'none';
    pill.classList.toggle('warn', lvl === 'warn');
    pill.classList.toggle('danger', lvl === 'danger');
    if (show && changed) applyPos(pos);
    updateBadge();
    syncDockBadge();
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
  if (window.nativeNotifications && typeof window.nativeNotifications.onClicked === 'function') {
    try {
      unsubNotifClick = window.nativeNotifications.onClicked((payload) => {
        const id = payload?.zhHudConv || payload?.cascadeId || '';
        if (!id) return;
        emit({ type: 'seen', conv: id });
        // Antigravity's built-in M3e handler navigates via TanStack Router when
        // payload.cascadeId is set; fall back after 180ms if route didn't move.
        setTimeout(() => {
          reportState(true);
          if (currentConv() !== String(id).toLowerCase()) openConv(id);
        }, 180);
      });
    } catch (e) {}
  }

  window.__zhHud = {
    update(d) { data = d; render(); drawDots(); },
    notify(opts) {
      try {
        const title = String(opts?.title || 'Antigravity');
        const body = String(opts?.body || '');
        const conv = String(opts?.conv || '');
        const silent = opts?.silent !== false;
        if (window.nativeNotifications && typeof window.nativeNotifications.send === 'function') {
          window.nativeNotifications.send({
            title,
            body,
            silent,
            payload: conv ? { cascadeId: conv, zhHudConv: conv } : { zhHudTest: true },
          });
          return true;
        }
        if (typeof Notification === 'function' && Notification.permission === 'granted') {
          const n = new Notification(title, { body, silent });
          if (conv) n.onclick = () => { window.focus(); openConv(conv); };
          return true;
        }
      } catch (e) {}
      return false;
    },
    flashBadge(count, durationMs) {
      if (typeof navigator.setAppBadge !== 'function') return false;
      clearTimeout(flashTimer);
      flashDockCount = Math.max(1, Number(count) || 1);
      syncDockBadge();
      flashTimer = setTimeout(() => { flashDockCount = 0; syncDockBadge(); }, Math.max(800, Number(durationMs) || 4000));
      return true;
    },
    openNotificationPrefs() {
      try {
        if (window.nativeNotifications && typeof window.nativeNotifications.openSystemPreferences === 'function') {
          window.nativeNotifications.openSystemPreferences();
          return true;
        }
      } catch (e) {}
      return false;
    },
    destroy() {
      timers.forEach(clearInterval);
      clearTimeout(stateTimer);
      clearTimeout(flashTimer);
      try { unsubNotifClick && unsubNotifClick(); } catch (e) {}
      unsubNotifClick = null;
      if (ac) ac.abort();
      if (host) host.remove();
      host = null;
      delete window.__zhHud;
    },
    resetPos() {
      try { localStorage.removeItem('zhHudPos'); } catch (e) {}
      setExpanded(false);
      pos = { ...DEFAULT_POS };
      if (root) pos = applyPos(pos);
      return true;
    },
    debug() { return { conv: currentConv(), modelLabel: currentModelLabel(), dockCount: lastDockCount, pos, data }; },
    report() { reportState(true); },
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
  every(() => { if (expanded && panel) C.tick(panel); }, 1000);
  window.addEventListener('focus', () => reportState(true), sig);
  window.addEventListener('blur', () => reportState(true), sig);
  window.addEventListener('popstate', scheduleState, sig);
  document.addEventListener('visibilitychange', () => reportState(true), sig);
  document.addEventListener('click', scheduleState, ac ? { capture: true, passive: true, signal: ac.signal } : true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') scheduleState(); }, ac ? { capture: true, passive: true, signal: ac.signal } : true);
})();
