import { CirclePlus, LayoutDashboard, Phone, Plus } from 'lucide-react-native';
import { View } from 'react-native';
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
 * board" shows only while `features.boards` is on. The sheet's three AI draft rows (brief,
 * quotation, update) follow `features.ai`, but AI drafting is not built, so they are left out
 * rather than drawn as dead rows (D-NG-24).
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
}) {
  return (
    <BottomSheet visible={visible} onClose={onClose} title={COMPOSER_MENU.title}>
      <View>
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
      </View>
    </BottomSheet>
  );
}
