/**
 * BF-012: the examples page's switch and words. Kept apart from `ExampleHomes.tsx` so the server
 * page and the loading line do not pull the layout engine in. Words by their `copy.md` key.
 */
import { webFlagOn } from '@/lib/web-features';

/**
 * D-BF-0123: the page shows only when Plan Studio and Simple mode are both on. EC-003: Plan Studio
 * is the `plan_generation` flag (`PLAN_STUDIO=on|off`, unset takes the registry default).
 */
export function examplesEnabled(env: Record<string, string | undefined>): boolean {
  return webFlagOn('plan_generation', env) && env.PLAN_STUDIO_SIMPLE === 'on';
}

export const EXAMPLES_COPY = {
  'examples.title': 'Example homes',
  'examples.lede':
    'Each home below was made from the brief shown with it. Start from one, then change it as you like.',
  'examples.making': 'Making three example homes',
  'examples.failed_one': 'One example could not be made on this device.',
  'examples.label':
    "Example home, made by Tatva's layout engine from the brief shown. Not a real project.",
  'examples.brief': 'The brief',
  'examples.rooms': '{n} rooms',
  'examples.area': 'Built-up area about {area}',
  'examples.start': 'Start from this example',
  'examples.start_aria': 'Start from this example: {name}',
  'examples.back': 'Back to the start',
  'examples.save_failed': 'This browser does not allow saving, so the example could not be opened.',
} as const;
