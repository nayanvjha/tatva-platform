import type { GenerationSpec, RoomReadingV3 } from '@tatva/contracts';
import type { CompilerFragmentsV6 } from './fragments';
import { cleanKeepList, keepListWords } from './keep-list';
import { preservationV5 } from './sections-v5';

/**
 * RR-5: the compiler v6 `preservation` section: v5's (mode, camera, sacred objects) and then, when
 * the member asked in the chat to keep things unchanged, the keep list rule naming them. With an
 * empty keep list the section is exactly v5's.
 */
export function preservationV6(
  f: CompilerFragmentsV6,
  spec: GenerationSpec,
  reading: RoomReadingV3 | null,
  keepList: readonly string[] | null | undefined,
): string {
  const v5 = preservationV5(f, spec, reading);
  const items = cleanKeepList(keepList);
  if (!items.length) return v5;
  return `${v5} ${f['preservation.keep_list'].replace('{items}', keepListWords(items))}`;
}
