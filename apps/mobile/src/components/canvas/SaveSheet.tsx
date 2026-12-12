import { BOARD_LIKED_ASPECTS, type BoardLikedAspect } from '@tatva/contracts';
import { Icon } from '@tatva/icons/native';
import { useState, type ReactNode } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { color, radius, size, space } from '@/theme';
import { Button } from '../Button';
import { FilterChip, ListRow } from '../Display';
import { IconButton } from '../IconButton';
import { BottomSheet } from '../Overlays';
import { SearchField } from '../SearchField';
import { Select, type SelectOption } from '../Select';
import { Banner } from '../States';
import { Text } from '../Text';
import { TextField } from '../TextField';
import { BoardCard, type BoardCover } from './BoardCard';
import { COPY, fmt } from './copy';
import { useDelayedFlag } from './use-delayed';

export interface BoardOption {
  id: string;
  name: string;
  itemCount: number;
  roomLabel?: string | null;
  cover?: BoardCover | null;
  thumbs?: readonly string[];
  /** The board is at its item limit (`{n}` from settings): the row is disabled. */
  full?: number;
  /** The item is already on this board: the row is checked. */
  hasItem?: boolean;
  /** A save or unsave on this board is in flight: the row shows a spinner. */
  pending?: boolean;
}

/**
 * What the last write did; null while nothing has happened. `removed` is the last board
 * unchecked, so the item is saved nowhere ("Not saved").
 */
export type SaveSheetResult = 'saved' | 'duplicate' | 'error' | 'gone' | 'removed' | null;

/** Why the suggested board is suggested (`GET /boards/suggestion` reason). */
export type SuggestionReason = 'same_room' | 'last_used' | 'none' | null;

/** A home project the member can save into (owner or editor), for the project row. */
export interface SaveSheetProject {
  id: string;
  name: string;
}

/**
 * Design parity P1.3 (screen 037): which project the idea is for. A board joins a project through
 * the project's board assets (MVP-T15), so "Board in this project" lists the member's boards that
 * are assets of the chosen project, and a new board made here is added to it. No project chosen
 * is today's sheet exactly.
 */
export interface SaveSheetProjectScope {
  /** The projects the member can edit; the section is not drawn when there are none. */
  projects: readonly SaveSheetProject[];
  selected: SaveSheetProject | null;
  /** The chosen project's board ids; null while they load. */
  boardIds: ReadonlySet<string> | null;
  /** The chosen project's boards could not be read. */
  failed?: boolean;
  /** A project id, or null for "Keep it loose (no project)". */
  onSelect: (projectId: string | null) => void;
}

/**
 * Design parity P1.3 (screens 036-037): "What do you like about it?" and the note, kept on the
 * saved item (`liked_aspects`, `item_note`). Shown once the item is saved somewhere.
 */
export interface SaveSheetLikes {
  value: readonly BoardLikedAspect[];
  onToggle: (aspect: BoardLikedAspect) => void;
  note: string;
  onNoteChange: (text: string) => void;
  /** The note was refused or the write failed. */
  error?: string | null;
}

const LIKE_LABEL: Record<BoardLikedAspect, string> = {
  colour: COPY['C04.like.colour'],
  layout: COPY['C04.like.layout'],
  material: COPY['C04.like.material'],
  furniture: COPY['C04.like.furniture'],
  mood: COPY['C04.like.mood'],
};

/** C-04 Default: one suggested row and three recent rows, then "All boards (n)". */
const SHOWN = 4;
const THUMB = space[48];

/**
 * SaveSheet (component 69.19, prompt 60.4, tatva-canvas C-04): one tap on a bookmark saves to the
 * suggested board and this sheet opens saying where. The head is the item's 48 thumbnail, a live
 * status line ("Saved to Our bedroom", "Saved to Our bedroom and Lighting", "Not saved",
 * "Saving") and a text button "Done". The body is a checklist: "Suggested" with its reason ("Same
 * room as this idea"), "Recent boards", a "New board" row that opens the create form in place, and
 * "All boards (n)" with a search when there are more boards than fit. Checking a row saves the
 * item there too (an item may sit in several boards); unchecking removes it, so there is no Undo
 * button here. A first-time person lands in the create form, prefilled from the room. Duplicate
 * board names are allowed (a helper notes it). A guest sees only the sign-in prompt. Offline
 * disables every row with its reason. The sheet never has a public or shared switch: sharing is
 * B-05. The screen owns the data and the requests; this is the view.
 */
export function SaveSheet({
  visible,
  onClose,
  guest = false,
  offline = false,
  suggestedBoard,
  suggestionReason = null,
  savedBoard,
  boards,
  result = null,
  item,
  loading = false,
  roomOptions,
  defaultRoom,
  creating = false,
  boardLimitReached,
  onSave,
  onUnsave,
  onCreateBoard,
  onRetry,
  onSignIn,
  onOpenBoards,
  saveKey = '',
  projectScope,
  likes,
}: {
  visible: boolean;
  onClose: () => void;
  guest?: boolean;
  offline?: boolean;
  suggestedBoard?: BoardOption | null;
  /** Drawn under the suggested row: "Same room as this idea" or "The board you saved to last". */
  suggestionReason?: SuggestionReason;
  /** The board the last save went to; named when `result` is set and no row is checked. */
  savedBoard?: BoardOption | null;
  boards: readonly BoardOption[];
  result?: SaveSheetResult;
  /** The thing being saved, for the head thumbnail. */
  item?: { imageUrl?: string | null; title?: string | null };
  /** Boards and where the item sits are still loading: the status reads "Saving". */
  loading?: boolean;
  roomOptions: readonly SelectOption[];
  /** The room the first board starts with, "Bedroom": prefills the name and the Room field. */
  defaultRoom?: SelectOption;
  creating?: boolean;
  /** Number of boards when the person is at the limit `{n}`; undefined when there is room. */
  boardLimitReached?: number;
  onSave: (boardId: string) => void;
  /** Unchecking a row; without it a checked row cannot be unchecked. */
  onUnsave?: (boardId: string) => void;
  onCreateBoard: (name: string, roomType: string | null) => void;
  /** Kept for callers of the R2 sheet; the checklist has no Change button. */
  onChange?: () => void;
  /** Kept for callers of the R2 sheet; unchecking a row is the undo now. */
  onUndo?: () => void;
  onRetry?: () => void;
  onSignIn?: () => void;
  onOpenBoards?: () => void;
  /** Kept for callers of the R2 sheet; unused. */
  undoMs?: number;
  /** Changes with every save, so the sheet returns from the create form to the list. */
  saveKey?: string | number;
  /** Design parity P1.3: the project row and "Board in this project"; omitted, today's sheet. */
  projectScope?: SaveSheetProjectScope;
  /** Design parity P1.3: the likes chips and the note; omitted, today's sheet. */
  likes?: SaveSheetLikes;
}) {
  const [view, setView] = useState<'list' | 'all' | 'creating' | 'projects'>('list');
  const [noteOpen, setNoteOpen] = useState(false);
  const [name, setName] = useState(defaultRoom?.label ?? '');
  const [room, setRoom] = useState<string | null>(defaultRoom?.value ?? null);
  const [touched, setTouched] = useState(false);
  const [query, setQuery] = useState('');
  const [ruleOpen, setRuleOpen] = useState(false);
  const [wasVisible, setWasVisible] = useState(visible);

  // A sheet that opens again starts fresh, with the first board named from the item's room
  // (state adjusted during render, the pattern ImageViewer uses).
  if (wasVisible !== visible) {
    setWasVisible(visible);
    if (visible) {
      setView('list');
      setTouched(false);
      setQuery('');
      setRuleOpen(false);
      setNoteOpen(false);
      setName(defaultRoom?.label ?? '');
      setRoom(defaultRoom?.value ?? null);
    }
  }

  // A new save (from a row or the create form) shows the list again with the board checked.
  const [lastKey, setLastKey] = useState(saveKey);
  if (lastKey !== saveKey) {
    setLastKey(saveKey);
    setView('list');
  }

  const first = boards.length === 0 && !loading;
  const shown = guest ? 'guest' : first ? 'first' : view;

  // Where the item sits, as the rows read: the suggested board first, then list order. A caller
  // of the R2 sheet that only says `result="saved"` still gets its board named.
  const target = savedBoard ?? suggestedBoard ?? null;
  const checked = boards.filter((b) => b.hasItem);
  const named = [
    ...checked.filter((b) => b.id === suggestedBoard?.id),
    ...checked.filter((b) => b.id !== suggestedBoard?.id),
  ];
  if (named.length === 0 && (result === 'saved' || result === 'duplicate') && target) {
    named.push(target);
  }
  const isChecked = (b: BoardOption) =>
    !!b.hasItem || (checked.length === 0 && result === 'saved' && b.id === target?.id);
  const busy = loading || boards.some((b) => b.pending);

  const trimmed = name.trim();
  const nameError = touched && trimmed.length === 0 ? COPY['C04.nameEmpty'] : null;
  const sameName = boards.some((b) => b.name.trim().toLowerCase() === trimmed.toLowerCase());
  // C-04 "Name missing": "Create and save" stays off while the name is empty; the line shows once
  // the person has emptied the field, never only after a press.
  const submit = () => {
    if (trimmed.length === 0) return;
    onCreateBoard(trimmed, room);
  };
  const openCreate = () => {
    setName(defaultRoom?.label ?? '');
    setRoom(defaultRoom?.value ?? null);
    setTouched(false);
    setView('creating');
  };
  // C-04 "Saving": three board-row skeletons, only once loading has lasted 300 ms.
  const showSkeleton = useDelayedFlag(300, loading && shown !== 'guest' && shown !== 'first');

  // ------------------------------------------------------------------------------------------
  // Head: thumbnail, status, Done

  const failed = result === 'error' || result === 'gone';
  let status: string;
  let lead: string | null = null;
  let sub: string | null = null;
  if (guest) status = COPY['C04.guest'];
  else if (result === 'error') status = COPY['C04.saveFailed'];
  else if (result === 'gone') status = COPY['C04.itemGone'];
  else if (named.length > 0) {
    lead = COPY['C04.saved'];
    status = fmt.boardNames(named.map((b) => b.name));
    if (result === 'duplicate') sub = COPY['C04.alreadyOnBoard'];
  } else if (busy) status = COPY['C04.saving'];
  else if (result === 'removed') status = COPY['C04.notSaved'];
  else if (first) {
    status = COPY['C04.noBoards.title'];
    sub = COPY['C04.noBoards.body'];
  } else status = COPY['C04.title'];
  const spoken = lead ? `${lead} ${status}` : status;

  const header = (
    <View style={styles.head}>
      <View style={[styles.thumb, { width: THUMB, height: THUMB }]}>
        {item?.imageUrl ? (
          <Image
            source={{ uri: item.imageUrl }}
            style={{ width: THUMB, height: THUMB }}
            resizeMode="cover"
            accessible={false}
            accessibilityIgnoresInvertColors
          />
        ) : null}
      </View>
      <View style={styles.headText}>
        <View
          style={styles.statusRow}
          accessible
          accessibilityRole="header"
          accessibilityLiveRegion="polite"
          accessibilityLabel={spoken}
        >
          {failed ? (
            <Icon name="status-attention" size={size.iconSm} color={color.dangerText} />
          ) : null}
          <Text variant="label" tone={failed ? 'danger' : 'primary'} style={styles.flex}>
            {lead ? <Text variant="body">{`${lead} `}</Text> : null}
            {status}
          </Text>
        </View>
        {sub ? (
          <Text variant="caption" tone="tertiary">
            {sub}
          </Text>
        ) : null}
        {result === 'error' && onRetry ? (
          <View style={styles.start}>
            <Button
              label={COPY['C04.tryAgain']}
              variant="tertiary"
              size="sm"
              fullWidth={false}
              onPress={onRetry}
            />
          </View>
        ) : null}
      </View>
      <Button
        label={COPY['C04.done']}
        variant="tertiary"
        size="sm"
        fullWidth={false}
        disabled={creating}
        onPress={onClose}
      />
    </View>
  );

  // ------------------------------------------------------------------------------------------
  // Rows

  const rowFor = (b: BoardOption, reason?: string) => (
    <BoardCard
      key={b.id}
      variant="row"
      name={b.name}
      itemCount={b.itemCount}
      meta={fmt.boardRowMeta(b.roomLabel, b.itemCount)}
      cover={b.cover}
      thumbs={b.thumbs}
      full={b.full}
      checked={isChecked(b)}
      pending={b.pending}
      disabled={offline}
      reason={reason}
      onPress={isChecked(b) ? (onUnsave ? () => onUnsave(b.id) : undefined) : () => onSave(b.id)}
    />
  );

  const createOff = offline || boardLimitReached !== undefined;
  const inline = shown !== 'first';
  const form = (
    <View style={styles.block}>
      <View style={styles.field}>
        <TextField
          label={COPY['C04.boardName']}
          value={name}
          onChangeText={(t) => {
            setName(t);
            setTouched(true);
          }}
          maxLength={60}
          autoFocus={inline}
          error={nameError}
        />
        {sameName && trimmed && !nameError ? (
          <View style={styles.helper} testID="save-sheet-duplicate">
            <Icon name="status-info" size={size.iconSm} color={color.textTertiary} />
            <Text variant="caption" tone="tertiary" style={styles.flex}>
              {fmt.duplicateName(trimmed)}
            </Text>
          </View>
        ) : null}
      </View>
      <Select
        label={COPY['C04.room']}
        value={room}
        options={[...roomOptions]}
        onChange={setRoom}
        placeholder={COPY['C04.roomPlaceholder']}
        optional
      />
      <View style={styles.privacy}>
        <Icon name="locked" size={size.iconSm} color={color.textTertiary} />
        <Text variant="caption" tone="tertiary">
          {COPY['C04.onlyYou']}
        </Text>
      </View>
      <Button
        label={COPY['C04.createAndSave']}
        loading={creating}
        loadingLabel={COPY['C04.creating']}
        disabled={offline || trimmed.length === 0}
        reason={offline ? COPY['C04.offline.row'] : undefined}
        onPress={submit}
      />
      {inline ? null : (
        <Button
          label={COPY['C04.notNow']}
          variant="tertiary"
          disabled={creating}
          onPress={onClose}
        />
      )}
    </View>
  );

  const banners = (
    <>
      {offline ? <Banner tone="neutral" icon="offline" title={COPY['C04.offline.banner']} /> : null}
      {boardLimitReached !== undefined ? (
        <Banner
          tone="warning"
          title={fmt.boardLimit(boardLimitReached)}
          action={
            onOpenBoards ? (
              <Button
                label={COPY['C04.openBoards']}
                variant="tertiary"
                size="sm"
                fullWidth={false}
                onPress={onOpenBoards}
              />
            ) : undefined
          }
        />
      ) : null}
    </>
  );

  // ------------------------------------------------------------------------------------------
  // Design parity P1.3: project row, "Board in this project", likes and note

  const scope = projectScope && projectScope.projects.length > 0 ? projectScope : null;
  const chosen = scope?.selected ?? null;
  const projectRow = scope ? (
    <View style={styles.projectRow} testID="save-sheet-project">
      <View style={styles.flex}>
        <Text variant="caption" tone="tertiary">
          {COPY['C04.project']}
        </Text>
        <Text variant="label">{chosen?.name ?? COPY['C04.noProject']}</Text>
      </View>
      <Button
        label={COPY['C04.changeProject']}
        accessibilityLabel={`${COPY['C04.changeProject']} ${COPY['C04.project']}`}
        variant="tertiary"
        size="sm"
        fullWidth={false}
        disabled={offline}
        onPress={() => setView('projects')}
      />
    </View>
  ) : null;
  const keepLoose =
    scope && chosen ? (
      <Button
        label={COPY['C04.keepLoose']}
        variant="tertiary"
        disabled={offline}
        onPress={() => scope.onSelect(null)}
      />
    ) : null;

  const likesBlock =
    likes && named.length > 0 && !failed ? (
      <View style={styles.block} testID="save-sheet-likes">
        <Text variant="label" accessibilityRole="header">
          {COPY['C04.likeTitle']}
        </Text>
        <View style={styles.chips}>
          {BOARD_LIKED_ASPECTS.map((a) => (
            <FilterChip
              key={a}
              label={LIKE_LABEL[a]}
              selected={likes.value.includes(a)}
              onPress={() => likes.onToggle(a)}
              testID={`save-sheet-like-${a}`}
            />
          ))}
        </View>
        {noteOpen || likes.note.length > 0 ? (
          <TextField
            label={COPY['C04.note']}
            placeholder={COPY['C04.notePlaceholder']}
            value={likes.note}
            onChangeText={likes.onNoteChange}
            maxLength={280}
            multiline
            autoFocus={noteOpen && likes.note.length === 0}
            error={likes.error ?? null}
          />
        ) : (
          <View style={styles.start}>
            <Button
              label={COPY['C04.addNote']}
              variant="tertiary"
              size="sm"
              fullWidth={false}
              onPress={() => setNoteOpen(true)}
            />
          </View>
        )}
        {likes.error && !(noteOpen || likes.note.length > 0) ? (
          <Text variant="caption" tone="danger">
            {likes.error}
          </Text>
        ) : null}
      </View>
    ) : null;

  const createRow = (label: string) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: createOff }}
      disabled={createOff}
      onPress={openCreate}
      style={[styles.createRow, createOff && styles.off]}
    >
      <View style={styles.plus}>
        <Icon name="add" size={size.iconMd} color={color.textPrimary} />
      </View>
      <Text variant="label">{label}</Text>
    </Pressable>
  );

  let body: ReactNode = null;
  if (shown === 'projects' && scope) {
    body = (
      <>
        <View style={styles.allHead}>
          <IconButton
            icon="back"
            label={COPY['C04.backToSuggestions']}
            onPress={() => setView('list')}
          />
          <Text variant="title3" accessibilityRole="header">
            {COPY['C04.pickProject']}
          </Text>
        </View>
        <View style={styles.list}>
          {scope.projects.map((p) => (
            <ListRow
              key={p.id}
              icon="project"
              title={p.name}
              trailing={
                p.id === chosen?.id ? (
                  <Icon name="check" size={size.iconMd} color={color.textPrimary} />
                ) : undefined
              }
              accessibilityLabel={p.id === chosen?.id ? `${p.name}, chosen` : p.name}
              onPress={() => {
                scope.onSelect(p.id);
                setView('list');
              }}
              testID={`save-sheet-project-${p.id}`}
            />
          ))}
        </View>
        <Button
          label={COPY['C04.keepLoose']}
          variant="tertiary"
          onPress={() => {
            scope.onSelect(null);
            setView('list');
          }}
        />
      </>
    );
  } else if (shown === 'guest') {
    body = <Button label={COPY['C04.signIn']} onPress={onSignIn ?? (() => undefined)} />;
  } else if (result === 'gone') {
    body = null;
  } else if (shown === 'first') {
    body = (
      <>
        {banners}
        {form}
      </>
    );
  } else if (loading) {
    body = (
      <View
        style={styles.list}
        testID="save-sheet-loading"
        accessibilityLabel="Loading"
        accessibilityState={{ busy: true }}
      >
        {showSkeleton
          ? [0, 1, 2].map((i) => (
              <View
                key={i}
                style={styles.skRow}
                testID="save-sheet-row-skeleton"
                importantForAccessibility="no-hide-descendants"
                accessibilityElementsHidden
              >
                <View style={[styles.bone, styles.skCover]} />
                <View style={styles.skText}>
                  <View style={[styles.bone, styles.skLine, styles.skName]} />
                  <View style={[styles.bone, styles.skLine, styles.skMeta]} />
                </View>
              </View>
            ))
          : null}
      </View>
    );
  } else if (shown === 'all') {
    const q = query.trim().toLowerCase();
    const found = q ? boards.filter((b) => b.name.toLowerCase().includes(q)) : boards;
    body = (
      <>
        <View style={styles.allHead}>
          <IconButton
            icon="back"
            label={COPY['C04.backToSuggestions']}
            onPress={() => setView('list')}
          />
          <Text variant="title3" accessibilityRole="header">
            {fmt.allBoards(boards.length)}
          </Text>
        </View>
        {banners}
        <SearchField
          value={query}
          onChangeText={setQuery}
          label={COPY['C04.findBoard']}
          placeholder={COPY['C04.findBoard']}
        />
        <View style={styles.list}>
          {found.map((b) => rowFor(b))}
          {found.length === 0 ? (
            <Text variant="small" tone="tertiary" style={styles.reasonLine}>
              {COPY['C04.noMatch']}
            </Text>
          ) : null}
        </View>
      </>
    );
  } else if (scope && chosen) {
    const inProject = scope.boardIds ? boards.filter((b) => scope.boardIds!.has(b.id)) : null;
    body = (
      <>
        {projectRow}
        {banners}
        <View style={styles.group} testID="save-sheet-project-boards">
          <Text variant="eyebrow" tone="tertiary" style={styles.eyebrow}>
            {COPY['C04.boardsInProject']}
          </Text>
          {scope.failed ? (
            <Text variant="small" tone="danger" style={styles.reasonLine}>
              {COPY['C04.projectsFailed']}
            </Text>
          ) : inProject === null ? (
            <Text variant="small" tone="tertiary" style={styles.reasonLine}>
              {COPY['C04.saving']}
            </Text>
          ) : inProject.length === 0 ? (
            <Text variant="small" tone="tertiary" style={styles.reasonLine}>
              {COPY['C04.noBoardsInProject']}
            </Text>
          ) : (
            inProject.map((b) => rowFor(b))
          )}
          {view === 'creating' ? null : createRow(fmt.newBoardIn(chosen.name))}
        </View>
        {view === 'creating' ? form : null}
        {boards.length > (inProject?.length ?? 0) ? (
          <ListRow
            title={fmt.allBoards(boards.length)}
            onPress={() => setView('all')}
            disabled={offline}
          />
        ) : null}
        {likesBlock}
        {keepLoose}
      </>
    );
  } else {
    const suggested = suggestedBoard
      ? (boards.find((b) => b.id === suggestedBoard.id) ?? null)
      : null;
    const others = boards.filter((b) => b.id !== suggested?.id);
    const slots = SHOWN - (suggested ? 1 : 0);
    // Boards that hold the item always show, so nothing saved is hidden behind "All boards".
    const recent = others.filter((b, i) => i < slots || isChecked(b));
    const reason =
      suggestionReason === 'same_room'
        ? COPY['C04.reason.sameRoom']
        : suggestionReason === 'last_used'
          ? COPY['C04.reason.lastUsed']
          : undefined;
    body = (
      <>
        {projectRow}
        {banners}
        {suggested ? (
          <View style={styles.group}>
            <View style={styles.eyebrowRow}>
              <Text variant="eyebrow" tone="tertiary">
                {COPY['C04.suggested']}
              </Text>
              <IconButton
                icon="status-info"
                label={COPY['C04.suggestionInfo']}
                iconSize={size.iconSm}
                selected={ruleOpen}
                onPress={() => setRuleOpen((o) => !o)}
              />
            </View>
            {ruleOpen ? (
              <Text variant="caption" tone="tertiary" style={styles.reasonLine}>
                {COPY['C04.suggestionRule']}
              </Text>
            ) : null}
            {rowFor(suggested, reason)}
          </View>
        ) : null}
        <View style={styles.group}>
          {recent.length > 0 ? (
            <Text variant="eyebrow" tone="tertiary" style={styles.eyebrow}>
              {COPY['C04.recent']}
            </Text>
          ) : null}
          {recent.map((b) => rowFor(b))}
          {view === 'creating' ? null : createRow(COPY['C04.newBoard'])}
        </View>
        {view === 'creating' ? form : null}
        {boards.length > (suggested ? 1 : 0) + recent.length ? (
          <ListRow
            title={fmt.allBoards(boards.length)}
            onPress={() => setView('all')}
            disabled={offline}
          />
        ) : null}
        {likesBlock}
      </>
    );
  }

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={spoken}
      header={header}
      dismissible={!creating}
    >
      <View style={styles.body}>{body}</View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  // 48 thumbnail, status, Done (C-04 layout note).
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[12],
    paddingTop: space[8],
    paddingBottom: space[16],
    paddingLeft: size.gutter,
    paddingRight: space[8],
    borderBottomWidth: size.hairline,
    borderBottomColor: color.borderSubtle,
  },
  thumb: { overflow: 'hidden', borderRadius: radius.tile, backgroundColor: color.bgSunken },
  headText: { flex: 1, gap: space[2] },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  start: { alignItems: 'flex-start' },
  body: { gap: space[16] },
  block: { gap: space[12] },
  group: { gap: space[4] },
  list: { gap: space[4] },
  eyebrowRow: { flexDirection: 'row', alignItems: 'center', marginVertical: -space[8] },
  eyebrow: { paddingTop: space[8], paddingBottom: space[4] },
  allHead: { flexDirection: 'row', alignItems: 'center', gap: space[4], marginLeft: -space[12] },
  privacy: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  createRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[12],
    minHeight: size.row,
    paddingVertical: space[4],
    paddingHorizontal: space[8],
  },
  off: { opacity: 0.5 },
  plus: {
    width: space[56],
    height: space[56],
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.tile,
    backgroundColor: color.bgSunken,
  },
  reasonLine: { paddingHorizontal: space[8] },
  field: { gap: space[4] },
  helper: { flexDirection: 'row', alignItems: 'center', gap: space[4] },
  projectRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[12],
    paddingVertical: space[8],
    borderBottomWidth: size.hairline,
    borderBottomColor: color.borderSubtle,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  // C-04 board-row skeleton: the 56 cover square and two text lines, as BoardCard's row draws.
  skRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[12],
    minHeight: size.row,
    paddingVertical: space[4],
    paddingHorizontal: space[8],
  },
  bone: { backgroundColor: color.bgSunken },
  skCover: { width: space[56], height: space[56], borderRadius: radius.tile },
  skText: { flex: 1, gap: space[8] },
  skLine: { height: space[12], borderRadius: radius.tile },
  skName: { width: '60%' },
  skMeta: { width: '40%' },
});
