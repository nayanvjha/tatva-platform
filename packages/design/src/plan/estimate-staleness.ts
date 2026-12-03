import type {
  BoqLine,
  EstimateLine,
  EstimateStaleness,
  PlanBoq,
  StaleLine,
  StaleSpec,
} from '@tatva/contracts';

/**
 * Scenario 2 W3.07: is an estimate filled from a plan still current? Pure, so the server and the
 * phones agree. A line counts only when its source is the plan and its version is older than the
 * plan's current version; it is changed when its BOQ line now has another quantity, unit or item,
 * removed when the BOQ line is gone, and a specification change when the code text for its surface
 * differs. BOQ lines of the current version that no plan line names are listed as added (they do
 * not make the estimate stale on their own: the professional chose what to fill). A plan change
 * that touches no referenced line (a sofa moved) leaves the estimate current.
 */
export function estimateStaleness(
  lines: readonly Pick<
    EstimateLine,
    'line_key' | 'label' | 'room' | 'quantity' | 'unit' | 'spec' | 'source'
  >[],
  now: { plan_id: string; version: number; boq: PlanBoq; specOf: (line: BoqLine) => string | null },
): EstimateStaleness {
  const planLines = lines.filter(
    (
      l,
    ): l is typeof l & { source: Extract<NonNullable<EstimateLine['source']>, { kind: 'plan' }> } =>
      l.source?.kind === 'plan' && l.source.plan_id === now.plan_id,
  );
  const from = planLines.length ? Math.min(...planLines.map((l) => l.source.plan_version)) : null;
  const boqLines = new Map<string, { line: BoqLine; room: string | null }>();
  for (const r of now.boq.rooms)
    for (const l of r.lines) boqLines.set(l.id, { line: l, room: r.room_name });
  for (const l of now.boq.home_lines) boqLines.set(l.id, { line: l, room: null });

  const changed: StaleLine[] = [];
  const removed: StaleLine[] = [];
  const spec_changed: StaleSpec[] = [];
  const named = new Set<string>();
  for (const l of planLines) {
    named.add(l.source.boq_line_id);
    if (l.source.plan_version >= now.version) continue;
    const hit = boqLines.get(l.source.boq_line_id);
    const base = {
      line_key: l.line_key,
      boq_line_id: l.source.boq_line_id,
      label: l.label,
      room: l.room,
      old_quantity: l.quantity,
      unit: l.unit,
    };
    if (!hit || !(hit.line.quantity > 0)) {
      removed.push({ ...base, new_quantity: null });
      continue;
    }
    const q = Math.round(hit.line.quantity * 100) / 100;
    if (q !== l.quantity || hit.line.unit !== l.unit || hit.line.item.slice(0, 120) !== l.label)
      changed.push({ ...base, new_quantity: q, unit: hit.line.unit });
    const code = now.specOf(hit.line);
    const old = l.spec?.finish ?? null;
    if ((code ?? null) !== old && (code !== null || old !== null))
      spec_changed.push({
        line_key: l.line_key,
        boq_line_id: l.source.boq_line_id,
        label: l.label,
        old_code: old,
        new_code: code,
      });
  }
  const added: StaleLine[] = [];
  if (planLines.length)
    for (const [bid, { line, room }] of boqLines) {
      if (named.has(bid) || line.category === 'area' || line.category === 'schedule') continue;
      if (!(line.quantity > 0)) continue;
      added.push({
        line_key: null,
        boq_line_id: bid,
        label: line.item.slice(0, 120),
        room,
        old_quantity: null,
        new_quantity: Math.round(line.quantity * 100) / 100,
        unit: line.unit,
      });
    }
  const stale = changed.length + removed.length + spec_changed.length > 0;
  return {
    stale,
    reason: stale ? 'plan_changed' : null,
    plan_id: planLines.length ? now.plan_id : null,
    from_plan_version: from,
    to_plan_version: planLines.length ? now.version : null,
    changed,
    removed,
    added,
    spec_changed,
  };
}
