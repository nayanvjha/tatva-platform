import type { ProTool } from '@tatva/contracts';
import {
  CirclePlus,
  ClipboardList,
  FileText,
  LayoutDashboard,
  List,
  MessageSquareText,
  Phone,
  Plus,
} from 'lucide-react-native';
import { View } from 'react-native';
import { Text } from '../Text';
import { TOOLS_MENU } from '../pro-tools/copy';
import { START } from '../project-record/copy';
import { ListRow } from '../Display';
import { IconButton } from '../IconButton';
import { BottomSheet } from '../Overlays';
import { COMPOSER, COMPOSER_MENU } from './copy';

/**
 * The composer's one leading button (Amendment A, D-NG-21): a plus named "More actions" for the
 * homeowner (tatva-messaging-homeowner "M-02 / Composer menu"), a circle-plus named "Tools" for the
 * professional (70.12), which replaces the call-link button of files 27 and 28 (D-P12-06). The
 * host hides it when the menu would be empty, so it never opens a sheet with nothing in it.
 */
export function ComposerMenuButton({
  pro,
  onPress,
  disabled = false,
}: {
  pro: boolean;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <IconButton
      icon={pro ? CirclePlus : Plus}
      label={pro ? COMPOSER_MENU.tools : COMPOSER_MENU.more}
      onPress={onPress}
      disabled={disabled}
    />
  );
}

/**
 * "Add to this conversation": real actions only. The professional gets "Share a call link" (the
 * existing call link sheet) and "Share a board"; the homeowner gets "Share a board". "Share a
 * board" shows only while `features.boards` is on. TB-11 (D-TB-99, 67.4): under "Draft with AI" the
 * professional gets the client brief, quotation and client update rows, each only while its switch
 * is on and the tools are available in this conversation; never a dead row.
 */
export function ComposerMenu({
  visible,
  pro,
  first,
  boards,
  boardDisabledReason,
  onClose,
  onCallLink,
  onShareBoard,
  aiTools = [],
  onAiTool,
  project,
  onStartProject,
}: {
  visible: boolean;
  pro: boolean;
  /** The counterpart's first name, for the homeowner's board row line. */
  first: string;
  /** `features.boards`. */
  boards: boolean;
  /** Why the board row cannot be used yet (a professional before the first reply). */
  boardDisabledReason?: string | null;
  onClose: () => void;
  onCallLink: () => void;
  onShareBoard: () => void;
  /** TB-11: the professional tools that are on here, in menu order. */
  aiTools?: ProTool[];
  onAiTool?: (tool: ProTool) => void;
  /**
   * PR-1 (PR1.3, PR-10 "Tools menu"): "Start a project", only while `features.project_record` is on and
   * the conversation is active; `openTitle` names the open project that makes it unavailable (D-PR1-03).
   * Absent: no row.
   */
  project?: { openTitle: string | null } | null;
  onStartProject?: () => void;
}) {
  return (
    <BottomSheet visible={visible} onClose={onClose} title={COMPOSER_MENU.title}>
      <View>
        {pro && project && onStartProject ? (
          <ListRow
            testID="tools-start-project"
            title={START.menuTitle}
            supporting={START.menuSub(first)}
            icon={ClipboardList}
            disabled={project.openTitle !== null}
            disabledReason={
              project.openTitle !== null ? START.menuOpen(first, project.openTitle) : undefined
            }
            onPress={onStartProject}
          />
        ) : null}
        {pro ? (
          <ListRow
            title={COMPOSER.callLink}
            supporting={COMPOSER_MENU.callLinkSub}
            icon={Phone}
            onPress={onCallLink}
          />
        ) : null}
        {boards ? (
          <ListRow
            title={COMPOSER_MENU.board}
            supporting={pro ? COMPOSER_MENU.boardSubPro : COMPOSER_MENU.boardSubHome(first)}
            icon={LayoutDashboard}
            disabled={!!boardDisabledReason}
            disabledReason={boardDisabledReason ?? undefined}
            onPress={onShareBoard}
          />
        ) : null}
        {pro && aiTools.length > 0 && onAiTool ? (
          <>
            <Text variant="caption" tone="tertiary" accessibilityRole="header">
              {TOOLS_MENU.eyebrow.toUpperCase()}
            </Text>
            {aiTools.map((t) => (
              <ListRow
                key={t}
                testID={`tools-${t}`}
                title={TOOLS_MENU.rows[t].title}
                supporting={TOOLS_MENU.rows[t].sub}
                icon={
                  t === 'client_brief' ? FileText : t === 'quotation' ? List : MessageSquareText
                }
                onPress={() => onAiTool(t)}
              />
            ))}
          </>
        ) : null}
      </View>
    </BottomSheet>
  );
}
