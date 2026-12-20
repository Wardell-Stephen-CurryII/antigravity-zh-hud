#!/usr/bin/env node
// Development helper (enhanced mode only): screenshot the Antigravity main
// window.  node dev/cdp-shot.mjs out.png
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { MiniWS } from '../sidecars/hud/lib/cdp.mjs';

const out = process.argv[2] || 'shot.png';
const port = Number(readFileSync(join(homedir(), 'Library/Application Support/Antigravity/DevToolsActivePort'), 'utf8').split('\n')[0]);
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const t = targets.find((x) => x.type === 'page' && /^http:\/\/127\.0\.0\.1:\d+\/c\//.test(x.url)) || targets.find((x) => x.type === 'page' && /^http:\/\/127\.0\.0\.1:/.test(x.url) && !x.url.includes(':8799'));
await new Promise((resolve) => {
  const ws = new MiniWS(t.webSocketDebuggerUrl, {
    onMessage(m) {
      const msg = JSON.parse(m);
      if (msg.id === 1) {
        writeFileSync(out, Buffer.from(msg.result.data, 'base64'));
        console.log('saved', out);
        ws.close();
      }
    },
    onClose: resolve,
  });
  ws.ready.then(() => ws.send(JSON.stringify({ id: 1, method: 'Page.captureScreenshot', params: { format: 'png' } })));
});
