import type { FeatureNeed } from '@tatva/contracts';
import { CircleDashed } from 'lucide-react-native';
import { Banner } from './States';

/**
 * Spec 7.5 "Not set up yet" (D-EC-02, EC-003): a feature is ON but something outside the code is
 * missing. It sits where the result would be; the steps before it still work and still save. It
 * never holds an example or a made-up result, and no button in it pretends to fix the problem.
 */
export const NOT_SET_UP = {
  title: 'Not set up yet',
  body: {
    ai_key:
      "AI designs aren't switched on for this test version yet. Your photo and choices are saved, and you can continue as soon as it's ready.",
    rate_source:
      "Prices for labour and materials aren't set up yet. Quantities are shown; costs are not.",
    vastu_source: 'Vastu checks use three basic preferences for now.',
  } satisfies Record<FeatureNeed, string>,
} as const;

export function NotSetUp({ need }: { need: FeatureNeed }) {
  return (
    <Banner
      tone="neutral"
      icon={CircleDashed}
      title={NOT_SET_UP.title}
      message={NOT_SET_UP.body[need]}
    />
  );
}
