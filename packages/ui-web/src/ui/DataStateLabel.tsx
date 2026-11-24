import { CATALOGUE_DATA_STATE_LABEL, type CatalogueDataState } from '@tatva/contracts';
import type { IconName } from '@tatva/icons/web';
import { StatusPill, type Tone } from './Status';

const LOOK: Record<CatalogueDataState, { tone: Tone; icon: IconName }> = {
  verified: { tone: 'success', icon: 'verified' },
  indicative: { tone: 'info', icon: 'status-not-started' },
  unverified: { tone: 'warning', icon: 'help' },
  unavailable: { tone: 'neutral', icon: 'status-unavailable' },
  discontinued: { tone: 'neutral', icon: 'status-blocked' },
};

/**
 * DataStateLabel (spec 10.3, EC-004 and 006): Verified, Indicative, Unverified, Unavailable or
 * Discontinued, as an icon and a word (never colour alone). The state comes from the record
 * (`catalogueDataState`), never from a guess.
 */
export function DataStateLabel({ state }: { state: CatalogueDataState }) {
  const look = LOOK[state];
  return <StatusPill tone={look.tone} icon={look.icon} label={CATALOGUE_DATA_STATE_LABEL[state]} />;
}
