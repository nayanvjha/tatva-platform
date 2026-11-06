import type { StudioKindTag } from '@tatva/contracts';
import { AITag } from '../ai/AITag';
import { SampleTag, Tag } from '../Display';
import { STUDIO } from './copy';

/**
 * KindTag (TC-5b, D-TC-77): the one tag a Studio design's detail carries, from the server's `tag`.
 * "Sample" on seed content, the AI tag (its own mark, never removable) on an AI concept, otherwise a
 * quiet tag with the kind's word. Never gold. `onImage` draws the AI tag for a photo.
 */
export function KindTag({ tag, onImage = false }: { tag: StudioKindTag; onImage?: boolean }) {
  if (tag === 'sample') return <SampleTag />;
  if (tag === 'ai_concept') return <AITag variant={onImage ? 'scrim' : 'chip'} />;
  return <Tag label={STUDIO.kind[tag]} />;
}
