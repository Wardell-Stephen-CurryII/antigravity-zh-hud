#!/usr/bin/env node
// Development helper (enhanced mode only): evaluate a JS expression in the
// Antigravity main window(s) and print the JSON result.
//   node dev/cdp-eval.mjs 'document.title'
//   node dev/cdp-eval.mjs --file some-script.js
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { MiniWS } from '../sidecars/hud/lib/cdp.mjs';

let expr = process.argv[2] || 'location.href';
if (expr === '--file') expr = readFileSync(process.argv[3], 'utf8');
const port = Number(readFileSync(join(homedir(), 'Library/Application Support/Antigravity/DevToolsActivePort'), 'utf8').split('\n')[0]);
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const pages = targets.filter((t) => t.type === 'page' && /^http:\/\/(127\.0\.0\.1|localhost):/.test(t.url));
if (process.env.LIST) { console.log(JSON.stringify(targets.map((t) => ({ type: t.type, url: t.url.replace(/#.*/, ''), title: t.title })), null, 1)); }
const which = process.env.TARGET ? pages.filter((t) => t.url.includes(process.env.TARGET)) : pages.slice(0, 1);
for (const t of which) {
  await new Promise((resolve) => {
    const ws = new MiniWS(t.webSocketDebuggerUrl, {
      onMessage(m) {
        const msg = JSON.parse(m);
        if (msg.id === 1) {
          const r = msg.result?.result;
          console.log(`# ${t.url.replace(/#.*/, '')}`);
          console.log(msg.result?.exceptionDetails ? JSON.stringify(msg.result.exceptionDetails, null, 1) : (typeof r?.value === 'string' ? r.value : JSON.stringify(r?.value ?? r, null, 1)));
          ws.close();
        }
      },
      onClose: resolve,
    });
    ws.ready.then(() => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: expr, returnByValue: true, awaitPromise: true } })));
  });
}
