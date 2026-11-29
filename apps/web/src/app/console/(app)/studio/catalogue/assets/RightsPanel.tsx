import type { AssetRights } from '@tatva/contracts';
import { rightsWords } from '@/lib/design-assets-model';

/** Scenario 2 W0.06: the one rights panel, a labelled list of yes or no in words. */
export function RightsPanel({ rights, title }: { rights: AssetRights; title: string }) {
  return (
    <dl aria-label={`Rights for ${title}`}>
      {rightsWords(rights).map((r) => (
        <div key={r.label}>
          <dt>{r.label}</dt>
          <dd>{r.value}</dd>
        </div>
      ))}
      <div>
        <dt>Attribution</dt>
        <dd>{rights.attribution_text ?? 'None recorded'}</dd>
      </div>
    </dl>
  );
}
