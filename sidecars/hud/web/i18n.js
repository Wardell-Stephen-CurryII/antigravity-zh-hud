/* UI translation (enhanced mode). Defines window.__zhI18n.
 *
 * Antigravity already ships an official Simplified Chinese catalog
 * (/i18n/zh-CN.json on the hub origin, same message ids as en.json), it is
 * only hidden behind an internal "enable-i18n" flag, so the UI always loads
 * /i18n/en.json. We use that catalog in three ways:
 *
 *  1. Document start (this bundle is registered with
 *     Page.addScriptToEvaluateOnNewDocument, so it runs before main.js):
 *     window.fetch serves same-origin /i18n/en.json from /i18n/zh-CN.json.
 *     After any reload the app itself renders the whole UI in Chinese.
 *  2. Page already loaded in English (first injection after app start, or
 *     a hot reload): chrome.i18n.getMessage is wrapped to return the Chinese
 *     message (same placeholder substitution as the app), so everything that
 *     renders from now on is Chinese ...
 *  3. ... and the en -> zh pairs of both catalogs feed the DOM translator
 *     below (exact strings + regex patterns for messages with placeholders /
 *     ICU plurals), so text that is already on screen switches too.
 *
 * Our own dictionary (i18n/zh-CN.json -> window.__ZH_HUD_DICT__) stays as a
 * supplement for strings that are not in the catalog (server-provided or
 * hard-coded English) and as a fallback if the catalog cannot be loaded; the
 * official catalog takes precedence. Chat content, code, editors, inputs and
 * user-named things (conversation titles, breadcrumbs) are never touched.
 * Everything is undone by window.__zhI18n.destroy() (hot reload / "off"),
 * except text the app itself already rendered from the Chinese catalog, which
 * switches back on the next re-render or reload. */
(function () {
  const CFG = window.__ZH_HUD_CFG__ || {};
  if (CFG.translate && CFG.translate.enabled === false) return;
  const D = window.__ZH_HUD_DICT__ || {};
  const emit = (o) => { try { window.__zhHudEmit && window.__zhHudEmit(JSON.stringify(o)); } catch (e) {} };
  let destroyed = false;

  // -------------------------------------------------------------------------
  // 1. Serve the official Chinese catalog (patched with our D.catalog fixes)
  // -------------------------------------------------------------------------
  const ownCat = D.catalog || {};
  function patchCatalog(zh) {
    if (!zh || typeof zh !== 'object') return zh;
    for (const id of Object.keys(ownCat)) {
      const m = ownCat[id];
      if (typeof m !== 'string' || !m) continue;
      zh[id] = zh[id] && typeof zh[id] === 'object' ? Object.assign({}, zh[id], { message: m }) : { message: m };
    }
    return zh;
  }

  const CAT_EN = /\/i18n\/en\.json$/;
  const CAT_ZH = /\/i18n\/zh-CN\.json$/;
  const realFetch = (window.fetch && window.fetch.__zhOrig) || window.fetch;
  function patchCatalogResponse(resp) {
    if (!resp || !resp.ok || typeof Response !== 'function') return resp;
    return resp.clone().json().then(
      (json) => new Response(JSON.stringify(patchCatalog(json)), {
        status: resp.status,
        statusText: resp.statusText,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      }),
      () => resp,
    );
  }
  function zhFetch(input, init) {
    let zhUrl = null, isZhDirect = false;
    try {
      const raw = typeof input === 'string' ? input
        : input instanceof URL ? input.href
          : input && typeof input.url === 'string' && (!input.method || input.method === 'GET') ? input.url : null;
      if (raw) {
        const u = new URL(raw, location.href);
        if (u.origin === location.origin) {
          if (CAT_EN.test(u.pathname)) {
            u.pathname = u.pathname.replace(CAT_EN, '/i18n/zh-CN.json');
            zhUrl = u.href;
          } else if (CAT_ZH.test(u.pathname)) {
            isZhDirect = true;
          }
        }
      }
    } catch (e) {}
    if (isZhDirect) return realFetch.apply(window, arguments).then(patchCatalogResponse);
    if (!zhUrl) return realFetch.apply(window, arguments);
    const args = arguments;
    // Fall back to the original (English) request if zh-CN is unavailable.
    return realFetch.call(window, zhUrl, init).then(
      (r) => (r && r.ok ? patchCatalogResponse(r) : realFetch.apply(window, args)),
      () => realFetch.apply(window, args));
  }
  zhFetch.__zhOrig = realFetch;
  if (typeof realFetch === 'function') window.fetch = zhFetch;

  // -------------------------------------------------------------------------
  // Catalog loading (cached on window: survives bundle hot reloads)
  // -------------------------------------------------------------------------
  const BUILD = 6; // bump when the catalog -> dictionary conversion changes
  const CAT_KEY = `${BUILD}:${Object.keys(ownCat).length}`;
  const store = window.__zhHudCatalog || (window.__zhHudCatalog = {});
  function loadCatalogs() {
    if (store.data) {
      patchCatalog(store.data.zh);
      return Promise.resolve(store.data);
    }
    if (!store.promise) {
      const get = (loc) => realFetch.call(window, `${location.origin}/i18n/${loc}.json`, { credentials: 'same-origin' })
        .then((r) => { if (!r.ok) throw new Error(`${loc}: HTTP ${r.status}`); return r.json(); });
      store.promise = Promise.all([get('en'), get('zh-CN')]).then(([en, zh]) => {
        if (!en || !zh || typeof en !== 'object' || typeof zh !== 'object' || !Object.keys(zh).length) throw new Error('invalid catalog');
        patchCatalog(zh);
        store.data = { en, zh };
        return store.data;
      }).catch((e) => { store.promise = null; throw e; });
    }
    return store.promise;
  }

  // Same behaviour as the app's own chrome.i18n.getMessage formatter
  // (placeholders "$NAME$" -> placeholders[name].content with $1..$n, "$$").
  // ICU plural/select syntax is left as is; the app formats it afterwards.
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  function fmt(entry, subs, opts) {
    if (!entry || typeof entry.message !== 'string') return '';
    const msg = opts && opts.escapeLt ? entry.message.replace(/</g, '&lt;') : entry.message;
    if (!msg.includes('$')) return msg;
    const list = Array.isArray(subs) ? subs : subs !== undefined && subs !== null ? [subs] : [];
    const str = (v) => (v === undefined || v === null ? '' : String(v));
    const num = (n) => { const i = Number(n) - 1; return i >= 0 && i < list.length ? str(list[i]) : ''; };
    const ph = {};
    if (entry.placeholders && typeof entry.placeholders === 'object') {
      for (const [name, p] of Object.entries(entry.placeholders)) {
        ph[name.toLowerCase()] = (p && typeof p.content === 'string' ? p.content : '').replace(/\$(\$|(\d+))/g, (_, m, n) => (m === '$' ? '$' : num(n)));
      }
    }
    const names = Object.keys(ph).filter(Boolean).sort((a, b) => b.length - a.length);
    if (!names.length) return msg.replace(/\$(\$|(\d+))/g, (_, m, n) => (m === '$' ? '$' : num(n)));
    const re = new RegExp(`\\$(?:\\$|(${names.map(escRe).join('|')})\\$|(\\d+))`, 'gi');
    return msg.replace(re, (h, k, n) => (h === '$$' ? '$' : k
      ? (Object.prototype.hasOwnProperty.call(ph, k.toLowerCase()) ? ph[k.toLowerCase()] : h)
      : n ? num(n) : h));
  }

  // -------------------------------------------------------------------------
  // 2. chrome.i18n.getMessage -> Chinese (also normalizes English surface args)
  // -------------------------------------------------------------------------
  const SUB_ZH = {
    'remote': '远程',
    'remote agents': '远程智能体',
    'remote agent': '远程智能体',
    'remote control': '远程控制',
    'this computer': '此计算机',
    'local': '本地',
    'knowledge work': '知识工作',
    'software engineering': '软件工程',
  };
  const trSub = (v) => {
    if (typeof v !== 'string') return v;
    const hit = SUB_ZH[v.trim().toLowerCase()];
    return hit !== undefined ? hit : v;
  };
  const tidyCjkSpaces = (s) => s.replace(/([\u4e00-\u9fff])\s+(远程智能体|远程控制|远程|本地|此计算机)\s+([\u4e00-\u9fff])/g, '$1$2$3');

  let wrapped = null, wrappedOn = null, mode = 'pending';
  function wrapGetMessage(zh) {
    const i18n = window.chrome && window.chrome.i18n;
    if (!i18n || typeof i18n.getMessage !== 'function') return false;
    if (i18n.getMessage === wrapped) return true;
    let orig = i18n.getMessage;
    while (orig.__zhOrig) orig = orig.__zhOrig; // stale wrapper of an old version
    const fn = function (id, subs, opts) {
      const e = zh[id];
      if (e && typeof e.message === 'string') {
        const zhSubs = Array.isArray(subs) ? subs.map(trSub) : subs !== undefined && subs !== null ? trSub(subs) : subs;
        try { return tidyCjkSpaces(fmt(e, zhSubs, opts)); } catch (x) {}
      }
      return orig.apply(this, arguments);
    };
    fn.__zhOrig = orig;
    i18n.getMessage = fn;
    wrapped = fn;
    wrappedOn = i18n;
    return true;
  }
  function unwrapGetMessage() {
    if (wrappedOn && wrappedOn.getMessage === wrapped) wrappedOn.getMessage = wrapped.__zhOrig;
    wrapped = wrappedOn = null;
  }
  // Was the app booted with the Chinese catalog (fetch patch active at load)?
  function detectMode(en, zh) {
    const i18n = window.chrome && window.chrome.i18n;
    if (!i18n || typeof i18n.getMessage !== 'function') return 'pending';
    let get = i18n.getMessage;
    while (get.__zhOrig) get = get.__zhOrig;
    for (const id in zh) {
      const z = zh[id] && zh[id].message, e = en[id] && en[id].message;
      if (typeof z !== 'string' || typeof e !== 'string' || z === e || /[$<{]/.test(e)) continue;
      try { return get.call(i18n, id) === z ? 'native' : 'override'; } catch (x) { return 'override'; }
    }
    return 'override';
  }

  // -------------------------------------------------------------------------
  // 3. en -> zh dictionary derived from the two catalogs
  // -------------------------------------------------------------------------
  const norm = (s) => s.replace(/\s+/g, ' ').trim();
  const ICU_HEAD = /\{\s*([A-Za-z0-9_]+)\s*,\s*(plural|selectordinal|select)\s*,/;
  function closeBrace(s, i) {
    let depth = 0;
    for (let j = i; j < s.length; j++) {
      if (s[j] === '{') depth++;
      else if (s[j] === '}' && --depth === 0) return j;
    }
    return -1;
  }
  function splitIcu(msg) {
    const m = ICU_HEAD.exec(msg);
    if (!m) return null;
    const end = closeBrace(msg, m.index);
    if (end < 0) return null;
    const branches = {};
    const re = /\s*(=?[A-Za-z0-9_]+)\s*\{/y;
    let i = m.index + m[0].length;
    while (i < end) {
      re.lastIndex = i;
      const b = re.exec(msg);
      if (!b) { if (!msg.slice(i, end).trim()) break; return null; }
      const open = re.lastIndex - 1, close = closeBrace(msg, open);
      if (close < 0 || close > end) return null;
      branches[b[1]] = msg.slice(open + 1, close);
      i = close + 1;
    }
    return { pre: msg.slice(0, m.index), post: msg.slice(end + 1), branches };
  }

  const TOK = /\$([A-Za-z0-9_]+)\$|\$\$|\{\s*([A-Za-z0-9_]+)\s*\}|#/g;
  const NUMERIC = /(^|_)(count|total|position|index|number|num|hours|hrs|mins|minutes|days|seconds|secs|percent|tokens|line|lines|step|steps|turn|turns)(_|$)|^(current|remaining|seconds|minutes)$/;
  function addPair(out, enT, zhT, key, icu) {
    enT = norm(enT); zhT = norm(zhT);
    if (!enT || !zhT || enT === zhT || !/[A-Za-z]/.test(enT)) return;
    const names = [];
    let src = '', lit = '', last = 0, m, startsWithToken = false, need = '';
    const keep = (s) => { s = s.trim(); if (s.length > need.length) need = s; };
    TOK.lastIndex = 0;
    while ((m = TOK.exec(enT))) {
      const piece = enT.slice(last, m.index);
      last = TOK.lastIndex;
      src += escRe(piece); lit += piece; keep(piece);
      if (m[0] === '$$') { src += '\\$'; lit += '$'; continue; }
      if (!icu && (m[0] === '#' || m[2])) { src += escRe(m[0]); lit += m[0]; continue; }
      if (m.index === 0) startsWithToken = true;
      const name = m[0] === '#' ? '#' : (m[1] || m[2]).toLowerCase();
      const at = names.indexOf(name);
      if (at >= 0) { src += `\\${at + 1}`; continue; }
      names.push(name);
      // Count-like placeholders only match numbers (safer, more specific).
      src += name === '#' || NUMERIC.test(name) ? '(\\d[\\d,.]*[kKMB]?)' : '(.+?)';
    }
    const tail = enT.slice(last);
    src += escRe(tail); lit += tail; keep(tail);

    const parts = [];
    let zl = 0;
    TOK.lastIndex = 0;
    while ((m = TOK.exec(zhT))) {
      parts.push(zhT.slice(zl, m.index));
      zl = TOK.lastIndex;
      if (m[0] === '$$') { parts.push('$'); continue; }
      if (!icu && (m[0] === '#' || m[2])) { parts.push(m[0]); continue; }
      const name = m[0] === '#' ? '#' : (m[1] || m[2]).toLowerCase();
      const at = names.indexOf(name);
      if (at >= 0) parts.push(at + 1);
      else if (name === '#' && /^=\d+$/.test(key || '')) parts.push(key.slice(1));
      else return; // the Chinese text needs a value we cannot recover
    }
    parts.push(zhT.slice(zl));

    if (!names.length) {
      const zhText = parts.join('');
      let c = out.cand.get(lit);
      if (!c) out.cand.set(lit, (c = new Map()));
      c.set(zhText, (c.get(zhText) || 0) + 1);
      return;
    }
    // Patterns need enough fixed English text to be specific: free-text
    // captures with only a connector word ("$A$ and $B$", "$X$ for $Y$")
    // would rewrite agent-written text.
    const letters = lit.replace(/[^A-Za-z]/g, '').length;
    const free = names.filter((n) => n !== '#' && !NUMERIC.test(n)).length;
    if (letters < (free === 0 ? 1 : free === 1 ? 3 : 8)) return;
    let re;
    try { re = new RegExp(`^${src}$`); } catch (e) { return; }
    const bucket = startsWithToken || enT.length < 2 ? '*' : enT.slice(0, 2).toLowerCase();
    if (!out.buckets.has(bucket)) out.buckets.set(bucket, []);
    out.buckets.get(bucket).push({ re, parts, need, nums: names.map((n) => n === '#') });
    out.patterns++;
  }
  function expand(out, enM, zhM, key, depth) {
    const se = ICU_HEAD.test(enM) ? splitIcu(enM) : null;
    if (!se) {
      if (ICU_HEAD.test(zhM)) return;
      addPair(out, enM, zhM, key, depth > 0);
      return;
    }
    const sz = splitIcu(zhM);
    if (!sz || depth > 2) return;
    for (const [k, b] of Object.entries(se.branches)) {
      const zb = sz.branches[k] !== undefined ? sz.branches[k] : sz.branches.other;
      if (zb === undefined) continue;
      expand(out, se.pre + b + se.post, sz.pre + zb + sz.post, k, depth + 1);
    }
  }
  function buildOfficial(en, zh) {
    if (store.dict && store.dictKey === CAT_KEY) return store.dict;
    const out = { exact: Object.create(null), lower: Object.create(null), buckets: new Map(), patterns: 0, cand: new Map(), ambiguous: new Set() };
    for (const id of Object.keys(en)) {
      const e = en[id] && en[id].message, z = zh[id] && zh[id].message;
      if (typeof e !== 'string' || typeof z !== 'string' || e === z) continue;
      try { expand(out, e, z, '', 0); } catch (x) {}
    }
    // The same English text can have context-specific translations
    // ("Next" -> 下一步 / 下一张): take the most common one, and let our own
    // dictionary decide for these ambiguous strings.
    for (const [en1, c] of out.cand) {
      let best = null, n = 0;
      for (const [z1, k] of c) if (k > n) { best = z1; n = k; }
      if (c.size > 1) out.ambiguous.add(en1);
      out.exact[en1] = best;
      const l = en1.toLowerCase();
      if (!(l in out.lower)) out.lower[l] = best;
    }
    delete out.cand;
    out.exactCount = Object.keys(out.exact).length;
    store.dict = out;
    store.dictKey = CAT_KEY;
    return out;
  }

  // -------------------------------------------------------------------------
  // DOM translator
  // -------------------------------------------------------------------------
  const ownExact = Object.assign(Object.create(null), D.exact || {});
  const ownLower = Object.create(null);
  for (const k of Object.keys(ownExact)) ownLower[k.toLowerCase()] = ownExact[k];
  // Own patterns: [regex, replacement] or [regex, replacement, "dur"]; with
  // "dur" the captured groups get English durations / limit windows
  // translated first ("3 hours, 16 minutes" -> "3 小时 16 分钟").
  const UNIT = { day: '天', hour: '小时', hr: '小时', minute: '分钟', min: '分钟', second: '秒', sec: '秒', week: '周' };
  const WINDOW = { weekly: '每周', daily: '每日', hourly: '每小时', monthly: '每月' };
  const zhDur = (s) => String(s)
    .replace(/\b(\d+)-(day|hour|minute|week)\b/gi, (_, n, u) => `${n} ${UNIT[u.toLowerCase()]}`)
    .replace(/\b(\d+)\s*(day|hour|hr|minute|min|second|sec|week)s?\b/gi, (_, n, u) => `${n} ${UNIT[u.toLowerCase()]}`)
    .replace(/\b(\d+)([dhms])\b/g, (_, n, u) => `${n} ${UNIT[{ d: 'day', h: 'hour', m: 'minute', s: 'second' }[u]]}`)
    .replace(/\b(weekly|daily|hourly|monthly)\b/gi, (w) => WINDOW[w.toLowerCase()])
    .replace(/(\S),\s*(?=\d)/g, '$1 ').replace(/\s+and\s+(?=\d)/g, ' ');
  const ownPatterns = (D.patterns || []).map(([re, rep, opt]) => {
    try {
      const rx = new RegExp(re);
      if (opt !== 'dur') return [rx, rep];
      return [rx, (...m) => rep.replace(/\$(\d)/g, (_, i) => zhDur(m[Number(i)] || ''))
        .replace(/([\u4e00-\u9fff])(\d)/g, '$1 $2')];
    } catch (e) { return null; }
  }).filter(Boolean);
  let official = null;

  const ATTRS = ['placeholder', 'title', 'aria-label'];
  const SKIP = [
    'script', 'style', 'noscript', 'textarea', 'input', 'code', 'pre', 'kbd', 'samp',
    '[contenteditable=""]', '[contenteditable="true"]', '[contenteditable="plaintext-only"]',
    '.monaco-editor', '.xterm', '.cm-editor', '[data-zh-skip]', '#zh-hud-host',
    '.markdown', '.prose', '[class*="markdown"]', '[class*="Markdown"]', '[class*="prose"]',
    // user content / user-named things
    '[data-testid="user-message-content"]', '[data-testid="planner-response-text"]',
    '[data-testid="conversation-row-sidebar"] > a', '[data-testid="conversation-row-sidebar"] .truncate',
    '[data-testid="breadcrumb-segment"]', '[data-testid="browser-url-display"]',
    '[data-testid="step-plan-item"] [title]', '[data-testid="system-message-row"] [title]',
  ].concat(D.skipSelectors || []).join(',');

  const done = new WeakMap();     // text node -> translated value we set
  const doneAttr = new WeakMap(); // element -> {attr: translated}
  const orig = new WeakMap();     // node -> original text / {attr: original}
  const touched = new Set();      // WeakRefs of nodes we changed (for destroy/restore)
  const missing = new Set();
  const reported = new Set();
  const cache = new Map();        // normalized text -> translation | null

  const PROSE_STOP = /\b(the|and|for|your|with|from|that|this|what|when|where|which|without|into|can|will|are|not|how|of|in|on|to)\b/i;

  function matchOfficial(t) {
    const tryList = (list) => {
      if (!list) return null;
      for (const p of list) {
        if (p.need && t.indexOf(p.need) < 0) continue; // cheap prefilter
        const m = p.re.exec(t);
        if (!m) continue;
        let abort = false;
        const built = p.parts.map((x) => {
          if (typeof x !== 'number') return x;
          const v = m[x];
          // Nested UI strings (e.g. "Mode: $MODE$" or "... for $SURFACE$ conversations")
          if (!p.nums[x - 1]) {
            const vl = v.toLowerCase();
            const n = official.exact[v] ?? ownExact[v] ?? official.lower[vl] ?? ownLower[vl] ?? SUB_ZH[vl];
            if (n !== undefined) return n;
            // Prevent short single-verb templates ("Configure $NAME$") from
            // turning full untranslated English sentences into half-Chinese Chinglish.
            if (v.trim().split(/\s+/).length >= 3 && PROSE_STOP.test(v)) { abort = true; return v; }
          }
          return v;
        }).join('');
        if (!abort) return tidyCjkSpaces(built);
      }
      return null;
    };
    const r = tryList(official.buckets.get(t.slice(0, 2).toLowerCase()));
    return r !== null ? r : tryList(official.buckets.get('*'));
  }

  function translate(t) {
    let r;
    if (official && (r = official.exact[t]) !== undefined && !(official.ambiguous.has(t) && ownExact[t] !== undefined)) return r;
    if ((r = ownExact[t]) !== undefined) return r;
    const l = t.toLowerCase();
    if (official && (r = official.lower[l]) !== undefined) return r;
    if ((r = ownLower[l]) !== undefined) return r;
    if (official && (r = matchOfficial(t)) !== null) {
      // e.g. "已工作 3m" or "控制 remote 对话的权限。" -> own patterns finish it.
      if (/[A-Za-z]/.test(r)) {
        let cur = r;
        for (const [re, rep] of ownPatterns) if (re.test(cur)) cur = cur.replace(re, rep);
        return cur;
      }
      return r;
    }
    let hit = false, cur = t;
    for (const [re, rep] of ownPatterns) {
      if (re.test(cur)) { cur = cur.replace(re, rep); hit = true; }
    }
    return hit ? cur : null;
  }

  function lookup(s) {
    const t = s.replace(/\s+/g, ' ').trim();
    if (!t || !/[A-Za-z]/.test(t)) return null;
    let r = cache.get(t);
    if (r === undefined) {
      r = translate(t);
      if (r === undefined) r = null;
      if (cache.size > 20000) cache.clear();
      cache.set(t, r);
      if (r === null && t.length >= 2 && t.length <= 200 && /[A-Za-z]{3,}/.test(t) && /[a-z]/.test(t) && !reported.has(t)) missing.add(t);
    }
    if (r === null) return null;
    const lead = s.match(/^\s*/)[0], trail = s.match(/\s*$/)[0];
    return lead + r + trail;
  }

  const skipped = (el) => !el || (el.closest && el.closest(SKIP));

  function doText(node) {
    const v = node.nodeValue;
    if (!v || done.get(node) === v) return;
    if (skipped(node.parentElement)) return;
    const r = lookup(v);
    if (r !== null && r !== v) {
      done.set(node, r);
      orig.set(node, v);
      touched.add(new WeakRef(node));
      node.nodeValue = r;
    }
  }

  function doAttrs(el) {
    if (el.nodeType !== 1 || !el.hasAttribute) return;
    let rec = doneAttr.get(el);
    for (const a of ATTRS) {
      if (!el.hasAttribute(a)) continue;
      const v = el.getAttribute(a);
      if (!v || (rec && rec[a] === v)) continue;
      if (a !== 'placeholder' && skipped(el)) continue;
      const r = lookup(v);
      if (r !== null && r !== v) {
        if (!rec) { rec = {}; doneAttr.set(el, rec); }
        rec[a] = r;
        const o = orig.get(el) || {};
        if (!(a in o)) o[a] = v;
        orig.set(el, o);
        touched.add(new WeakRef(el));
        el.setAttribute(a, r);
      }
    }
  }

  function walk(rootNode) {
    if (!rootNode) return;
    if (rootNode.nodeType === 3) { doText(rootNode); return; }
    if (rootNode.nodeType !== 1 && rootNode.nodeType !== 11) return;
    if (rootNode.nodeType === 1) {
      if (rootNode.matches && rootNode.matches(SKIP) && rootNode.tagName !== 'INPUT' && rootNode.tagName !== 'TEXTAREA') return;
      doAttrs(rootNode);
    }
    const tw = document.createTreeWalker(rootNode, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (n.nodeType === 1) {
          const tag = n.tagName;
          if (tag === 'INPUT' || tag === 'TEXTAREA') { doAttrs(n); return NodeFilter.FILTER_REJECT; }
          if (n.matches(SKIP)) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    let n;
    while ((n = tw.nextNode())) {
      if (n.nodeType === 3) doText(n);
      else doAttrs(n);
    }
  }

  const queue = new Set();
  let scheduled = false;
  function flush() {
    scheduled = false;
    const items = [...queue];
    queue.clear();
    for (const n of items) if (n.isConnected) walk(n);
  }
  function enqueue(n) {
    queue.add(n);
    if (!scheduled) { scheduled = true; requestAnimationFrame(flush); }
  }

  const mo = new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === 'childList') m.addedNodes.forEach(enqueue);
      else if (m.type === 'characterData') enqueue(m.target);
      else if (m.type === 'attributes') enqueue(m.target.nodeType === 1 ? m.target : m.target.parentElement);
    }
  });

  let started = false;
  function start() {
    if (destroyed) return;
    started = true;
    walk(document.body);
    mo.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }

  // Hook up the official catalog (synchronously when it is already cached on
  // window, so a hot reload does not flash English).
  let catalog = null;
  function useCatalog(data) {
    if (destroyed || catalog) return;
    patchCatalog(data.zh);
    catalog = data;
    try { official = buildOfficial(data.en, data.zh); } catch (e) { official = null; }
    cache.clear();
    mode = detectMode(data.en, data.zh);
    wrapGetMessage(data.zh);
    if (started) walk(document.body);
    emit({ type: 'log', msg: `i18n: official catalog ${Object.keys(data.zh).length} msgs, ${official ? official.exactCount : 0} exact + ${official ? official.patterns : 0} patterns, app catalog: ${mode}` });
  }
  // Keep the getMessage wrapper in place (the app creates chrome.i18n during
  // boot, possibly after the catalogs arrived) and retry a failed load.
  let tries = 0;
  const keeper = setInterval(() => {
    if (catalog) {
      if (mode !== 'native') mode = detectMode(catalog.en, catalog.zh);
      wrapGetMessage(catalog.zh);
    } else if (!store.promise && tries < 10) {
      tries++;
      loadCatalogs().then(useCatalog, () => {});
    }
  }, 2000);
  if (store.data) useCatalog(store.data);
  else loadCatalogs().then(useCatalog, (e) => emit({ type: 'log', msg: `i18n: official catalog unavailable (${e && e.message}), using own dictionary only` }));

  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });

  // Report untranslated UI strings so the dictionary can be completed.
  const flushMissing = setInterval(() => {
    if (touched.size > 5000) for (const ref of touched) { const n = ref.deref(); if (!n || !n.isConnected) touched.delete(ref); }
    if (!missing.size) return;
    const list = [...missing];
    missing.clear();
    list.forEach((s) => reported.add(s));
    emit({ type: 'missing', strings: list });
  }, 5000);

  window.__zhI18n = {
    destroy() {
      destroyed = true;
      mo.disconnect();
      clearInterval(flushMissing);
      clearInterval(keeper);
      document.removeEventListener('DOMContentLoaded', start);
      if (window.fetch === zhFetch) window.fetch = realFetch;
      unwrapGetMessage();
      // Put the English text back so a new version (or "off") starts clean.
      for (const ref of touched) {
        const n = ref.deref();
        if (!n || !n.isConnected) continue;
        if (n.nodeType === 3) { if (n.nodeValue === done.get(n)) n.nodeValue = orig.get(n); }
        else {
          const o = orig.get(n) || {}, rec = doneAttr.get(n) || {};
          for (const a of Object.keys(o)) if (n.getAttribute(a) === rec[a]) n.setAttribute(a, o[a]);
        }
      }
      touched.clear();
      cache.clear();
      delete window.__zhI18n;
    },
    lookup,
    rescan() { cache.clear(); walk(document.body); },
    get mode() { return mode; },
    get official() { return official ? { exact: official.exactCount, patterns: official.patterns } : null; },
  };
})();
