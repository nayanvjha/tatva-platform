import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Scenario 2 W1.01 (AC-08): every web and phone screen that shows a Tatva AI picture also shows its
 * output level. A source file that mentions `made_with_ai` (or the workspace `image.ai` flag) must
 * either render the level (`OutputLevelBadge`, `OUTPUT_LEVEL_LABELS` or `AI_PICTURE_LEVEL`) or be
 * listed below with the reason it shows no picture of its own. A new screen in neither list fails.
 */
const ROOT = join(__dirname, '..', '..');
const DIRS = ['web/src', 'mobile/src'];
const USES = /made_with_ai|image\.ai\b/;
const SHOWS_LEVEL = /OutputLevelBadge|OUTPUT_LEVEL_LABELS|AI_PICTURE_LEVEL/;

const NO_PICTURE_HERE: Readonly<Record<string, string>> = {
  'web/src/components/plan-studio/QuotesReceived.tsx': 'a quote document, text only',
  'web/src/components/member/SpineLibrary.tsx': 'the "Made with Tatva AI" filter chip',
  'web/src/components/member/AssetGrid.tsx': 'alt text only; the asset opens in a covered viewer',
  'web/src/components/canvas/ImportPanel.tsx': 'a pick list; the picture shows on the canvas',
  'web/src/components/ai-workspace/WorkspacePages.tsx': 'passes the flag to DesignCanvas',
  'mobile/src/components/home/ProBoardsBlock.tsx': 'board tile; the board screen shows the level',
  'mobile/src/components/home/ContinueList.tsx': 'board tile; the board screen shows the level',
  'mobile/src/components/boards/MyBoards.tsx': 'board tile; the board screen shows the level',
  'mobile/src/components/pro-tools/DocumentMessageCard.tsx': 'a written document, text only',
  'mobile/src/components/pro-tools/ProToolScreen.tsx': 'a written document, text only',
  'mobile/src/components/projects/SpineScreens.tsx': 'the "Made with Tatva AI" filter chip',
  'mobile/src/components/ai-workspace/WorkspaceScreens.tsx': 'passes the flag to DesignCanvas',
};

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return tsxFiles(path);
    return /\.tsx$/.test(name) && !/\.test\.tsx$/.test(name) ? [path] : [];
  });
}

describe('output level coverage (W1.01, AC-08)', () => {
  const files = DIRS.flatMap((d) => tsxFiles(join(ROOT, d))).map((p) => ({
    file: relative(ROOT, p).split('\\').join('/'),
    text: readFileSync(p, 'utf8'),
  }));

  it('every screen with a Tatva AI picture shows its level, or says why it has none', () => {
    const missing = files
      .filter((f) => USES.test(f.text) && !SHOWS_LEVEL.test(f.text))
      .map((f) => f.file)
      .filter((f) => !(f in NO_PICTURE_HERE));
    expect(missing).toEqual([]);
  });

  it('the known viewers render the level', () => {
    const covered = files.filter((f) => USES.test(f.text) && SHOWS_LEVEL.test(f.text));
    expect(covered.length).toBeGreaterThanOrEqual(12);
  });

  it('the exemption list has no stale entries', () => {
    const names = new Set(files.filter((f) => USES.test(f.text)).map((f) => f.file));
    expect(Object.keys(NO_PICTURE_HERE).filter((f) => !names.has(f))).toEqual([]);
  });
});
