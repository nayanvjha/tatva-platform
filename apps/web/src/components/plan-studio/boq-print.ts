import {
  BOQ_CATEGORY_LABEL,
  BOQ_CAUTION_TEXT,
  type BoqLine,
  type PlanBoq,
  QUOTATION_UNIT_LABEL,
} from '@tatva/contracts';
import { boqQuantityText } from '@tatva/design';
import { tokens } from '@tatva/tokens';
import { STATE_LABEL } from './format';

/**
 * DS-056: the BOQ as a printable A4 sheet (browser print, as PS-1's PDF sheet; no server PDF,
 * DS-063 owns sheets). The page opens in a new window under the same CSP, which allows style
 * attributes (`style-src-attr 'unsafe-inline'`) but not a `<style>` element without the nonce, so
 * the sheet is styled with attributes built from Tatva tokens: ivory surface (`color.surface`),
 * charcoal text (`color.ink-1`), antique gold headings (`color.brand`), beige rules
 * (`color.n1`) and the warning token for caution lines (`color.warn`). No currency anywhere.
 */

const c = tokens.color;
const t = tokens.type.desktop;
const px = (n: number) => `${n}px`;
const sp = tokens.space;
const size = (k: keyof typeof t) => `font-size:${px(t[k].fontSize)}`;
const family = tokens.font.family.text.map((f) => (f.includes(' ') ? `'${f}'` : f)).join(',');
const rule = `${px(tokens.border.width.hairline)} solid ${c.n1}`;
const esc = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const CELL = `padding:${px(sp[4])} ${px(sp[8])};border-bottom:${rule};text-align:left;vertical-align:top`;
const NUM = `${CELL};text-align:right;font-variant-numeric:tabular-nums`;

function rows(lines: BoqLine[]): string {
  return lines
    .map(
      (l) =>
        `<tr><td style="${CELL}">${esc(BOQ_CATEGORY_LABEL[l.category])}</td>` +
        `<td style="${CELL}">${esc(l.item)}${
          l.caution
            ? `<br><span style="color:${c.warn};${size('eyebrow')}">${esc(BOQ_CAUTION_TEXT)}</span>`
            : ''
        }</td>` +
        `<td style="${NUM}">${esc(Number(boqQuantityText(l)).toLocaleString('en-IN', { minimumFractionDigits: l.unit === 'nos' || l.unit === 'point' ? 0 : 2 }))}</td>` +
        `<td style="${CELL}">${esc(QUOTATION_UNIT_LABEL[l.unit])}</td>` +
        `<td style="${CELL}">${l.depends_on_state ? esc(STATE_LABEL[l.depends_on_state]) : 'Count'}</td>` +
        `<td style="${CELL};${size('eyebrow')};color:${c['ink-2']}">${esc(l.formula)}</td></tr>`,
    )
    .join('');
}

function table(lines: BoqLine[]): string {
  const th = (t: string, num = false) =>
    `<th scope="col" style="${num ? NUM : CELL};font-weight:${tokens.font.weight.medium}">${t}</th>`;
  return (
    `<table style="width:100%;border-collapse:collapse;${size('caption')}">` +
    `<thead><tr>${th('Category')}${th('Item')}${th('Quantity', true)}${th('Unit')}${th('Measured from')}${th('Formula')}</tr></thead>` +
    `<tbody>${rows(lines)}</tbody></table>`
  );
}

/** The sheet's whole `<body>` markup. Pure, so it can be tested without a window. */
export function boqSheetHtml(boq: PlanBoq): string {
  const date = boq.generated_at.slice(0, 10);
  const unit = boq.unit_preference === 'imperial' ? 'Feet' : 'Metres';
  const h2 = `style="color:${c.brand};${size('label')};margin:${px(sp[16])} 0 ${px(sp[4])}"`;
  const parts: string[] = [
    `<div style="background:${c.surface};color:${c['ink-1']};font-family:${family};padding:${px(sp[16])};max-width:190mm;margin:0 auto">`,
    `<h1 style="${size('title-3')};margin:0 0 ${px(sp[4])}">Bill of quantities: ${esc(boq.title)}</h1>`,
    `<p style="margin:0 0 ${px(sp[4])};${size('caption')}">Version ${boq.version ?? 'on this device'} · ${esc(date)} · Units: ${unit}</p>`,
    `<p style="margin:0 0 ${px(sp[8])};${size('caption')};border:${rule};padding:${px(sp[8])}">${esc(boq.disclaimer)}</p>`,
  ];
  let level: string | null = null;
  for (const r of boq.rooms) {
    if (r.level_name && r.level_name !== level) {
      level = r.level_name;
      parts.push(
        `<h2 style="color:${c.brand};${size('title-3')};margin:${px(sp[20])} 0 ${px(sp[4])}">${esc(level)}</h2>`,
      );
    }
    parts.push(`<h3 ${h2}>${esc(r.room_name)}</h3>`);
    parts.push(
      r.status === 'measured'
        ? table(r.lines)
        : `<p style="margin:0;${size('caption')};color:${c.warn}">${esc(r.reason ?? '')}</p>`,
    );
  }
  if (boq.home_lines.length) {
    parts.push(`<h3 ${h2}>Whole home</h3>`, table(boq.home_lines));
  }
  if (boq.notes.length)
    parts.push(
      `<h3 ${h2}>Notes</h3><ul style="${size('eyebrow')};margin:0;padding-left:${px(sp[16])}">${boq.notes
        .map((n) => `<li>${esc(n)}</li>`)
        .join('')}</ul>`,
    );
  parts.push(
    `<p style="${size('eyebrow')};color:${c['ink-2']};margin-top:${px(sp[12])}">Prices need a rate source. Ask a professional for a quote.</p></div>`,
  );
  return parts.join('');
}

/** Opens the print window. Returns false when the browser blocked it. */
export function printBoq(boq: PlanBoq): boolean {
  const w = window.open('', '_blank');
  if (!w) return false;
  w.document.title = `${boq.title}, bill of quantities`;
  w.document.body.innerHTML = boqSheetHtml(boq);
  w.focus();
  w.print();
  return true;
}
