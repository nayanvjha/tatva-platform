#!/usr/bin/env node
// Token lint (spec P2; Rapidry customer-app/scripts/lint-tokens.js pattern, extended to the web).
// UI code may use design tokens only: no raw colours, font sizes, line heights, letter spacing,
// font families, spacing or radii. The theme and token files themselves are the only exception.
// usage: node scripts/lint-tokens.mjs <dir> [<dir> ...]
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ALLOW = [/\/theme\//, /\.test\.tsx?$/, /\/types\//, /tatva-tokens\.css$/];

const TS_RULES = [
  ['no-raw-colour', /['"]#[0-9a-fA-F]{3,8}['"]|rgba?\(/],
  ['no-raw-type', /\b(fontSize|lineHeight|letterSpacing)\s*:\s*-?\d/],
  ['no-raw-font-family', /\bfontFamily\s*:\s*['"]/],
  [
    'no-raw-spacing',
    /\b(padding|margin|gap)(Top|Bottom|Left|Right|Horizontal|Vertical)?\s*:\s*[1-9]\d*\b/,
  ],
  ['no-raw-radius', /\bborder(Top|Bottom)?(Left|Right)?Radius\s*:\s*[1-9]\d*\b/],
];

const CSS_RULES = [
  ['no-raw-colour', /#[0-9a-fA-F]{3,8}\b|rgba?\(/],
  ['no-raw-length', /(?<![\w-])(?!0px)\d+(\.\d+)?px\b/],
];

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(tsx?|css)$/.test(name)) out.push(path);
  }
  return out;
}

// Web pages run under a nonce CSP: styling lives in CSS modules, never in style attributes.
const WEB_TSX_RULES = [['no-inline-style', /\bstyle=\{\{/]];

let problems = 0;
for (const dir of process.argv.slice(2)) {
  for (const file of walk(dir)) {
    if (ALLOW.some((re) => re.test(file))) continue;
    const css = file.endsWith('.css');
    const web =
      file.includes('/apps/web/') || file.startsWith('apps/web/') || file.includes('/web/src/');
    const rules = css
      ? CSS_RULES
      : web && file.endsWith('.tsx')
        ? [...TS_RULES, ...WEB_TSX_RULES]
        : TS_RULES;
    let inFontFace = false;
    readFileSync(file, 'utf8')
      .split('\n')
      .forEach((line, i) => {
        const trimmed = line.trim();
        if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return;
        if (css && trimmed.startsWith('@font-face')) inFontFace = true;
        if (css && inFontFace) {
          if (trimmed === '}') inFontFace = false;
          return;
        }
        // Breakpoints cannot be CSS variables; they match tokens.breakpoint (768, 1024, 1280).
        if (line.includes('token-lint-ignore') || (css && trimmed.startsWith('@media'))) return;
        for (const [rule, re] of rules) {
          if (re.test(line)) {
            problems += 1;
            console.error(`${relative(process.cwd(), file)}:${i + 1} [${rule}] ${trimmed}`);
          }
        }
      });
  }
}
if (problems > 0) {
  console.error(
    `\n${problems} token lint problem(s). Use theme or --tv-* tokens instead of raw values.`,
  );
  process.exit(1);
}
console.log('token lint: clean');
