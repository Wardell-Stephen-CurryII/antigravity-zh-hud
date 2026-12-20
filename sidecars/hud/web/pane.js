(function () {
  const C = window.ZhHudCard;
  const style = document.createElement('style');
  style.textContent = C.css;
  // Card tokens first, so pane.css (linked earlier) can still refine them.
  document.head.insertBefore(style, document.head.firstChild);

  function syncTheme() {
    const t = C.detectTheme(document.documentElement);
    if (document.documentElement.dataset.theme !== t) document.documentElement.dataset.theme = t;
  }
  syncTheme();
  new MutationObserver(syncTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });

  const params = new URLSearchParams(window.__ANTIGRAVITY_SIDECAR_SEARCH__ || location.search);
  const conv = () => window.sidecar?.conversationId || params.get('conversationId') || '';
  const sfetch = (...a) => (window.sidecar?.fetch ? window.sidecar.fetch(...a) : fetch(...a));
  const $ = (id) => document.getElementById(id);

  async function getJson(path) {
    const r = await sfetch(path, { method: 'GET', headers: { 'X-Sidecar-Background-Poll': '1' } });
    if (!r.ok) throw new Error(`${path}: ${r.status}`);
    return r.json();
  }
  async function postJson(path, body) {
    const r = await sfetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
    if (!r.ok) throw new Error(`${path}: ${r.status}`);
    return r.json();
  }

  let toastTimer = 0;
  function toast(msg, err) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.toggle('err', !!err);
    t.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('on'), err ? 3200 : 1600);
  }

  // Only touch the DOM when something visible changed (keeps hover/animations stable).
  let cardKey = '';
  function paintCard(html) {
    const key = html.replace(/(data-since="\d+">)[^<]*/g, '$1');
    if (key === cardKey) return;
    cardKey = key;
    $('card').innerHTML = html;
  }

  function paintEnhanced(e) {
    const dot = $('enh-dot'), title = $('enh-title'), st = $('enh-status');
    if (e.enabled && e.windows > 0) {
      dot.className = 'enh-dot ok';
      title.textContent = '已启用';
      st.textContent = `已接入 ${e.windows} 个窗口 · 调试端口 ${e.port}`;
      $('enh-help').hidden = true;
    } else if (e.enabled) {
      dot.className = 'enh-dot wait';
      title.textContent = '正在连接…';
      st.textContent = `已发现调试端口 ${e.port}${e.error ? ` · ${e.error}` : ''}`;
      $('enh-help').hidden = true;
    } else {
      dot.className = 'enh-dot';
      title.textContent = '未启用';
      st.textContent = '当前是普通启动：悬浮胶囊和界面汉化不可用，提示音和本面板照常工作。';
      $('enh-help').hidden = false;
    }
  }

  let last = null;
  async function refresh() {
    try {
      const c = conv();
      last = await getJson('/api/usage' + (c ? `?conversationId=${encodeURIComponent(c)}` : ''));
      paintCard(C.renderCard(last));
      paintEnhanced(last.enhanced || {});
    } catch (err) {
      paintCard(`<div class="zh-card"><div class="zh-err" style="margin:12px">读取失败：${C.esc(err.message)}。几秒后自动重试。</div></div>`);
    }
  }
  window.__zhPaneRefresh = refresh;

  // Unread rows: open that conversation.
  function openRow(row) {
    const id = row.getAttribute('data-conv');
    postJson('/api/seen', { conversationId: id }).catch(() => {});
    if (window.sidecar?.ui?.toggleConversation) window.sidecar.ui.toggleConversation(id);
  }
  $('card').addEventListener('click', (ev) => {
    const row = ev.target.closest('[data-conv]');
    if (row) openRow(row);
  });
  $('card').addEventListener('keydown', (ev) => {
    const row = ev.target.closest('[data-conv]');
    if (row && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); openRow(row); }
  });

  async function loadConfig() {
    try {
      const cfg = await getJson('/api/config');
      $('opt-enabled').checked = cfg.enabled !== false;
      $('opt-banner').value = cfg.banner || 'background';
      $('opt-dock-badge').checked = cfg.dockBadge !== false;
      $('opt-hud').checked = cfg.hud?.enabled !== false;
      $('opt-translate').checked = cfg.translate?.enabled !== false;
      const doneSound = cfg.sound?.done || 'assets/sounds/task-done.wav';
      if ([...$('opt-sound-done').options].some((o) => o.value === doneSound)) $('opt-sound-done').value = doneSound;
      const vol = String(cfg.sound?.volume ?? 1);
      if ([...$('opt-volume').options].some((o) => o.value === vol)) $('opt-volume').value = vol;
    } catch {}
    try {
      const st = await getJson('/api/status');
      $('launch-cmd').textContent = `"${st.root}/scripts/launch-enhanced.sh"`;
    } catch {}
  }
  const save = (patch) => postJson('/api/config', { patch }).then(() => toast('已保存')).catch((e) => toast('保存失败：' + e.message, true));
  $('opt-enabled').addEventListener('change', (e) => save({ enabled: e.target.checked }));
  $('opt-sound-done').addEventListener('change', (e) => save({ sound: { done: e.target.value } }));
  $('opt-volume').addEventListener('change', (e) => save({ sound: { volume: Number(e.target.value) } }));
  $('opt-banner').addEventListener('change', (e) => save({ banner: e.target.value }));
  $('opt-dock-badge').addEventListener('change', (e) => save({ dockBadge: e.target.checked }));
  $('opt-hud').addEventListener('change', (e) => save({ hud: { enabled: e.target.checked } }));
  $('reset-hud-pos').addEventListener('click', (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    postJson('/api/reset-hud-pos', {})
      .then((r) => toast(r.ok ? '已重置悬浮胶囊到右下角' : (r.enhanced ? '未找到悬浮胶囊，请稍后重试' : '请先启用增强模式'), !r.ok))
      .catch((err) => toast('重置失败：' + err.message, true))
      .finally(() => setTimeout(() => { btn.disabled = false; }, 500));
  });
  $('opt-translate').addEventListener('change', (e) => save({ translate: { enabled: e.target.checked } }));

  function testSound(btn, kind) {
    btn.disabled = true;
    postJson('/api/test-sound', { kind })
      .then(() => toast('正在播放…'))
      .catch((e) => toast('播放失败：' + e.message, true))
      .finally(() => setTimeout(() => { btn.disabled = false; }, 600));
  }
  $('test-done').addEventListener('click', (e) => testSound(e.currentTarget, 'done'));
  $('test-ask').addEventListener('click', (e) => testSound(e.currentTarget, 'ask'));
  $('test-banner').addEventListener('click', (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    postJson('/api/test-banner', {})
      .then((r) => toast(r.enhanced ? '已发送通知并点亮 Dock 红点（4 秒）' : '请先启用增强模式以使用原生通知与 Dock 红点', !r.enhanced))
      .catch((err) => toast('测试失败：' + err.message, true))
      .finally(() => setTimeout(() => { btn.disabled = false; }, 800));
  });
  $('open-notif-prefs').addEventListener('click', () => {
    postJson('/api/open-notification-prefs', {})
      .then(() => toast('已打开系统通知设置'))
      .catch((err) => toast('打开失败：' + err.message, true));
  });
  $('copy-cmd').addEventListener('click', () => {
    const text = $('launch-cmd').textContent;
    (navigator.clipboard?.writeText(text) || Promise.reject(new Error('剪贴板不可用')))
      .then(() => toast('已复制命令'))
      .catch(() => {
        const r = document.createRange();
        r.selectNodeContents($('launch-cmd'));
        const s = getSelection(); s.removeAllRanges(); s.addRange(r);
        toast('已选中，按 ⌘C 复制');
      });
  });

  paintCard(C.renderCard(null));
  loadConfig();
  refresh();
  setInterval(refresh, 3000);
  setInterval(() => C.tick($('card')), 1000);
  // Countdown text refresh between polls.
  setInterval(() => { if (last) paintCard(C.renderCard(last)); }, 30000);
})();
