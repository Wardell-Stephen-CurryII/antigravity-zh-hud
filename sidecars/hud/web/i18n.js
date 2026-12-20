/* UI translation (enhanced mode). Exact-match dictionary + a few regex
 * patterns, applied to text nodes and placeholder/title/aria-label attributes.
 * Chat content, code, editors and inputs are never touched; anything not in
 * the dictionary stays in English. Defines window.__zhI18n. */
(function () {
  const CFG = window.__ZH_HUD_CFG__ || {};
  if (CFG.translate && CFG.translate.enabled === false) return;
  const D = window.__ZH_HUD_DICT__ || {};
  const exact = Object.assign(Object.create(null), D.exact || {});
  const lower = Object.create(null);
  for (const k of Object.keys(exact)) lower[k.toLowerCase()] = exact[k];
  const patterns = (D.patterns || []).map(([re, rep]) => { try { return [new RegExp(re), rep]; } catch (e) { return null; } }).filter(Boolean);
  const ATTRS = ['placeholder', 'title', 'aria-label'];
  const SKIP = [
    'script', 'style', 'noscript', 'textarea', 'input', 'code', 'pre', 'kbd', 'samp',
    '[contenteditable=""]', '[contenteditable="true"]', '[contenteditable="plaintext-only"]',
    '.monaco-editor', '.xterm', '.cm-editor', '[data-zh-skip]', '#zh-hud-host',
    '.markdown', '.prose', '[class*="markdown"]', '[class*="Markdown"]', '[class*="prose"]',
  ].concat(D.skipSelectors || []).join(',');
  const emit = (o) => { try { window.__zhHudEmit && window.__zhHudEmit(JSON.stringify(o)); } catch (e) {} };

  const done = new WeakMap();     // text node -> translated value we set
  const doneAttr = new WeakMap(); // element -> {attr: translated}
  const orig = new WeakMap();     // node -> original text / {attr: original}
  const touched = new Set();      // WeakRefs of nodes we changed (for destroy/restore)
  const missing = new Set();
  const reported = new Set();

  function lookup(s) {
    const t = s.replace(/\s+/g, ' ').trim();
    if (!t || !/[A-Za-z]/.test(t)) return null;
    let r = exact[t];
    if (r === undefined) r = lower[t.toLowerCase()];
    if (r === undefined) {
      for (const [re, rep] of patterns) {
        if (re.test(t)) { r = t.replace(re, rep); break; }
      }
    }
    if (r === undefined || r === null) {
      if (t.length >= 2 && t.length <= 60 && /^[A-Za-z][A-Za-z0-9 '’&,.:;?!\-()+/%…]*$/.test(t) && /[a-z]/.test(t) && !reported.has(t)) missing.add(t);
      return null;
    }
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

  function start() {
    walk(document.body);
    mo.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }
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
      mo.disconnect();
      clearInterval(flushMissing);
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
      delete window.__zhI18n;
    },
    lookup,
    rescan() { walk(document.body); },
  };
})();
