#!/usr/bin/env node
// Development helper: list strings from missing-i18n.json that the current
// dictionary still does not translate.   node dev/i18n-todo.mjs
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const dict = JSON.parse(readFileSync(new URL('../i18n/zh-CN.json', import.meta.url), 'utf8'));
const missing = JSON.parse(readFileSync(join(homedir(), '.gemini/antigravity/plugin_data/antigravity-zh-hud/missing-i18n.json'), 'utf8'));
const lower = new Set(Object.keys(dict.exact).map((k) => k.toLowerCase()));
const pats = dict.patterns.map(([r]) => new RegExp(r));
const todo = missing.filter((s) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return !(t in dict.exact) && !lower.has(t.toLowerCase()) && !pats.some((p) => p.test(t));
});
console.log(todo.join('\n'));
console.error(`${todo.length} untranslated of ${missing.length} collected`);
