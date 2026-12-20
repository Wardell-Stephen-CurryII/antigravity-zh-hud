(function () {
  const C = window.ZhHudCard;
  const style = document.createElement('style');
  style.textContent = C.css;
  document.head.appendChild(style);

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

  let last = null;
  async function refresh() {
    try {
      const c = conv();
      last = await getJson('/api/usage' + (c ? `?conversationId=${encodeURIComponent(c)}` : ''));
      $('card').innerHTML = C.renderCard(last);
      const e = last.enhanced || {};
      const st = $('enh-status');
      if (e.enabled && e.windows > 0) {
        st.innerHTML = `<span class="ok">● 已启用</span>：已注入 ${e.windows} 个窗口（调试端口 ${e.port}）`;
        $('enh-help').hidden = true;
      } else if (e.enabled) {
        st.innerHTML = `<span class="warn">● 已检测到调试端口 ${e.port}</span>，正在连接… ${C.esc(e.error || '')}`;
        $('enh-help').hidden = true;
      } else {
        st.innerHTML = '<span class="muted">● 未启用</span>：当前是普通启动，悬浮面板和界面汉化不可用（提示音和本面板照常工作）。';
        $('enh-help').hidden = false;
      }
    } catch (err) {
      $('card').innerHTML = `<div class="zh-card"><div class="zh-err">读取失败：${C.esc(err.message)}</div></div>`;
    }
  }

  // Unread rows: open that conversation.
  $('card').addEventListener('click', (ev) => {
    const row = ev.target.closest('[data-conv]');
    if (!row) return;
    const id = row.getAttribute('data-conv');
    postJson('/api/seen', { conversationId: id }).catch(() => {});
    if (window.sidecar?.ui?.toggleConversation) window.sidecar.ui.toggleConversation(id);
  });

  async function loadConfig() {
    try {
      const cfg = await getJson('/api/config');
      $('opt-enabled').checked = cfg.enabled !== false;
      $('opt-banner').value = cfg.banner || 'background';
      $('opt-hud').checked = cfg.hud?.enabled !== false;
      $('opt-translate').checked = cfg.translate?.enabled !== false;
    } catch {}
    try {
      const st = await getJson('/api/status');
      $('launch-cmd').textContent = `"${st.root}/scripts/launch-enhanced.sh"`;
    } catch {}
  }
  const save = (patch) => postJson('/api/config', { patch }).catch((e) => alert('保存失败：' + e.message));
  $('opt-enabled').addEventListener('change', (e) => save({ enabled: e.target.checked }));
  $('opt-banner').addEventListener('change', (e) => save({ banner: e.target.value }));
  $('opt-hud').addEventListener('change', (e) => save({ hud: { enabled: e.target.checked } }));
  $('opt-translate').addEventListener('change', (e) => save({ translate: { enabled: e.target.checked } }));
  $('test-done').addEventListener('click', () => postJson('/api/test-sound', { kind: 'done' }).catch((e) => alert(e.message)));
  $('test-ask').addEventListener('click', () => postJson('/api/test-sound', { kind: 'ask' }).catch((e) => alert(e.message)));

  loadConfig();
  refresh();
  setInterval(refresh, 3000);
  // Countdown text refresh between polls.
  setInterval(() => { if (last) $('card').innerHTML = C.renderCard(last); }, 30000);
})();
