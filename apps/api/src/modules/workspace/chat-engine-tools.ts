import type { AssistantNumber, ChatToolCall, DesignSceneAny } from '@tatva/contracts';
import {
  clearanceLines,
  computeQuantities,
  emptyBrief,
  proposeBench,
  rulesForScene,
  type RuleSet,
} from '@tatva/design';
import type { ChatToolResult, ToolNumber } from './chat-figures';

/**
 * AI3-06: the engine tools a chat turn may name. Each wraps an existing engine function over the
 * newest room made from this workspace project; none changes data. Every number keeps its source
 * label and whether it rests on sizes confirmed on site (`measured`) or not (`estimate`); the tag
 * comes from the engine's own measurement state, never from the model.
 */

/** Numbers one result may carry (the citations `rN.n1` to `rN.n12`). */
export const TOOL_NUMBERS_MAX = 12;

export interface ChatToolContext {
  /** The newest room designer scene made from this project, or null when there is none. */
  scene: DesignSceneAny | null;
  /** The live base rule set (AI3-03 rulebook), before the scene's own overrides. */
  rules: RuleSet;
  /** Knowledge search (AI3-04), words only. */
  searchKnowledge: (query: string) => Promise<{ title: string; body: string }[]>;
  /** The project's approved memory lines. */
  memory: readonly string[];
}

/** All three room sizes confirmed on site. */
export function sceneConfirmed(scene: DesignSceneAny | null): boolean {
  if (!scene) return false;
  const r = scene.room;
  return [r.width, r.depth, r.ceiling_height].every((m) => m.state === 'site_verified');
}

function numbered(
  id: string,
  list: { value: number; unit: ToolNumber['unit']; label: string; basis: ToolNumber['basis'] }[],
): ToolNumber[] {
  return list.slice(0, TOOL_NUMBERS_MAX).map((n, i) => ({ ...n, ref: `${id}.n${i + 1}` }));
}

const fromAssistant = (
  nums: readonly AssistantNumber[],
  basis: ToolNumber['basis'],
): { value: number; unit: ToolNumber['unit']; label: string; basis: ToolNumber['basis'] }[] =>
  nums.map((n) => ({ value: n.value, unit: n.unit, label: n.source.slice(0, 80), basis }));

/** The numbers as the model reads them: citation, label, value and unit (compact). */
export function modelView(r: ChatToolResult, numbers = r.numbers, facts: unknown = r.facts) {
  return {
    id: r.id,
    tool: r.tool,
    status: r.status,
    numbers: numbers.map((n) => ({
      cite: n.ref,
      label: n.label,
      value: n.value,
      unit: n.unit,
      basis: n.basis,
    })),
    ...(facts === undefined ? {} : { facts }),
  };
}

/** The tool results line after its marker; always whole JSON inside `RESULTS_LINE_MAX`. */
export const RESULTS_LINE_MAX = 2_800;

/**
 * Each result gets an equal share of the line. A result over its share drops its facts, then its
 * last numbers, until it fits, so the line is never cut mid-JSON (a number left out stays citable
 * by code; the model only does not see it).
 */
export function resultsLine(results: readonly ChatToolResult[]): string {
  const share = Math.floor((RESULTS_LINE_MAX - 2) / Math.max(1, results.length)) - 1;
  const views = results.map((r) => {
    const fit = (v: unknown) => JSON.stringify(v).length <= share;
    let view: unknown = modelView(r);
    if (fit(view)) return view;
    for (let n = r.numbers.length; n >= 0; n -= 1) {
      view = modelView(r, r.numbers.slice(0, n), undefined);
      if (fit(view)) return view;
    }
    return { id: r.id, tool: r.tool, status: r.status, numbers: [] };
  });
  return JSON.stringify(views);
}

const NEEDS_ROOM = { message: 'No room with sizes exists for this project yet.' };

export async function runChatTool(
  call: ChatToolCall,
  id: string,
  ctx: ChatToolContext,
): Promise<ChatToolResult> {
  const room = ctx.scene;
  const basis: ToolNumber['basis'] = sceneConfirmed(room) ? 'measured' : 'estimate';
  const toolCtx = {
    scene: room,
    brief: emptyBrief(),
    memberText: '',
    rules: room ? rulesForScene(room, ctx.rules) : ctx.rules,
  };
  switch (call.tool) {
    case 'size_pieces': {
      if (!room)
        return { id, tool: call.tool, status: 'needs_room', numbers: [], facts: NEEDS_ROOM };
      const out = proposeBench(toolCtx, {
        wall: call.wall,
        ...(call.people !== undefined ? { users: call.people } : {}),
        ...(call.storage !== undefined ? { storage: call.storage } : {}),
      });
      if (out.status !== 'ok')
        return { id, tool: call.tool, status: 'needs_room', numbers: [], facts: NEEDS_ROOM };
      const p = out.result;
      // The wall's own numbers, then the recommended option's, then the others (12 at most).
      const rec = p.options.find((o) => o.recommended)?.key;
      const isOption = (label: string) => /^bench [ABC] /.test(label);
      const ordered = [
        ...out.numbers.filter((n) => !isOption(n.source)),
        ...out.numbers.filter((n) => rec !== undefined && n.source.startsWith(`bench ${rec} `)),
        ...out.numbers.filter(
          (n) => isOption(n.source) && !(rec !== undefined && n.source.startsWith(`bench ${rec} `)),
        ),
      ];
      return {
        id,
        tool: call.tool,
        status: 'ok',
        numbers: numbered(id, fromAssistant(ordered, basis)),
        facts: {
          wall: p.wall,
          options: p.options.map((o) => ({
            key: o.key,
            label: o.label,
            fits: o.object !== null,
            recommended: o.recommended,
          })),
        },
      };
    }
    case 'check_clearances': {
      if (!room)
        return { id, tool: call.tool, status: 'needs_room', numbers: [], facts: NEEDS_ROOM };
      // The rule's source text quotes its working figure, so only the rule id goes on (as `check`).
      const lines = clearanceLines(room, ctx.rules);
      const measured = lines.filter((l) => l.measured_mm !== null);
      return {
        id,
        tool: call.tool,
        status: 'ok',
        numbers: numbered(
          id,
          measured.map((l) => ({
            value: l.measured_mm!,
            unit: 'mm' as const,
            label: `${l.kind.replace(/_/g, ' ')} gap${l.category ? `, ${l.category.replace(/[-_]/g, ' ')}` : ''}${l.at_least ? ' (at least)' : ''}`,
            basis: l.estimate ? ('estimate' as const) : ('measured' as const),
          })),
        ),
        facts: {
          lines: lines.map((l) => ({
            kind: l.kind,
            piece: l.category,
            verdict: l.verdict,
            at_least: l.at_least,
            rule_id: l.rule_id,
          })),
        },
      };
    }
    case 'compute_quantities': {
      if (!room)
        return { id, tool: call.tool, status: 'needs_room', numbers: [], facts: NEEDS_ROOM };
      const out = computeQuantities(toolCtx);
      if (out.status !== 'ok')
        return { id, tool: call.tool, status: 'needs_room', numbers: [], facts: NEEDS_ROOM };
      return {
        id,
        tool: call.tool,
        status: 'ok',
        numbers: numbered(
          id,
          out.result.map((l) => ({
            value: l.quantity,
            unit:
              l.unit === 'm²'
                ? ('m2' as const)
                : l.unit === 'm'
                  ? ('m' as const)
                  : ('nos' as const),
            label: l.item.slice(0, 80),
            basis:
              l.depends_on_state === 'site_verified'
                ? ('measured' as const)
                : ('estimate' as const),
          })),
        ),
        facts: { note: 'Quantities only, no rates; wastage is not added.' },
      };
    }
    case 'lookup_knowledge': {
      const hits = await ctx.searchKnowledge(call.query);
      if (!hits.length) return { id, tool: call.tool, status: 'not_found', numbers: [], facts: {} };
      return {
        id,
        tool: call.tool,
        status: 'ok',
        numbers: [],
        facts: {
          items: hits.slice(0, 3).map((h) => ({ title: h.title, text: h.body.slice(0, 240) })),
        },
      };
    }
    case 'get_project_memory':
      return {
        id,
        tool: call.tool,
        status: 'ok',
        numbers: [],
        facts: { lines: ctx.memory.slice(0, 12) },
      };
  }
}
