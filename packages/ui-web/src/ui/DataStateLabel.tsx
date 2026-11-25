import { CATALOGUE_DATA_STATE_LABEL, type CatalogueDataState } from '@tatva/contracts';
import { Ban, BadgeCheck, CircleDashed, CircleQuestionMark, CircleSlash } from 'lucide-react';
import { StatusPill, type Tone } from './Status';

const LOOK: Record<CatalogueDataState, { tone: Tone; icon: typeof BadgeCheck }> = {
  verified: { tone: 'success', icon: BadgeCheck },
  indicative: { tone: 'info', icon: CircleDashed },
  unverified: { tone: 'warning', icon: CircleQuestionMark },
  unavailable: { tone: 'neutral', icon: CircleSlash },
  discontinued: { tone: 'neutral', icon: Ban },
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
