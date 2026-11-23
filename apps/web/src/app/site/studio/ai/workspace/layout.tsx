import '@tatva/tokens/css/workspace';
import type { ReactNode } from 'react';

/**
 * AI Redesign workspace routes (D-ARD-01): the scoped workspace theme (forest green, ivory, antique
 * gold, D-ARD-03) is loaded here only. Its rules apply under `[data-tatva-theme="workspace"]`, which
 * only the workspace root elements carry, so no other screen changes colour.
 */
export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return children;
}
