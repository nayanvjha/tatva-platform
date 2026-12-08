import { PROJECT_TITLE_MAX, type ConversationDetail, type ProSharedBoard } from '@tatva/contracts';
import { router, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { ListRow } from '@/components/Display';
import { PushedScreen } from '@/components/PushedScreen';
import { Select } from '@/components/Select';
import { Banner, ErrorState, Skeleton } from '@/components/States';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { useIsOffline } from '@/lib/connection';
import { messagingApi } from '@/lib/messaging';
import { proToolsApi } from '@/lib/pro-tools';
import { firstOf, projectRecordApi, recordProblemOf } from '@/lib/project-record';
import { space } from '@/theme';
import { HOME_SCREEN, START } from './copy';

const NO_BOARD = '';

type Load =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'ready'; detail: ConversationDetail; boards: ProSharedBoard[] };

/**
 * PR-10 Start a project (sheet "PR-10"), from the composer Tools menu: the project name (1 to 80), a board
 * shared in this chat (optional), and the design row that says only the homeowner can link a design.
 * "Create and write estimate" makes a proposed project with an empty draft (version 1) and opens PR-11;
 * nothing posts to the chat until Send. A name with a phone number or link is refused by the server
 * (BLOCKED_TEXT) and the reason sits under the field; the text is never logged.
 */
export function StartProjectScreen({ conversationId }: { conversationId: string }) {
  const offline = useIsOffline();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [title, setTitle] = useState('');
  const [board, setBoard] = useState<string>(NO_BOARD);
  const [nameError, setNameError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    Promise.all([
      messagingApi.detail(conversationId),
      // Boards shared in this conversation (TB-11's read); none when the tools are not available.
      proToolsApi.status(conversationId).then(
        (s) => s.shared_boards,
        () => [] as ProSharedBoard[],
      ),
    ]).then(
      ([detail, boards]) => live && setLoad({ kind: 'ready', detail, boards }),
      () => live && setLoad({ kind: 'failed' }),
    );
    return () => {
      live = false;
    };
  }, [conversationId, attempt]);

  const back = () =>
    router.canGoBack() ? router.back() : router.replace(`/messages/${conversationId}` as Href);

  if (load.kind !== 'ready') {
    return (
      <PushedScreen title={START.title} onBack={back}>
        {load.kind === 'loading' ? (
          <Skeleton preset="lines" lines={4} />
        ) : (
          <ErrorState
            title={HOME_SCREEN.failedTitle}
            message={HOME_SCREEN.failedBody}
            onRetry={() => setAttempt((a) => a + 1)}
          />
        )}
      </PushedScreen>
    );
  }

  const d = load.detail;
  const client = d.counterpart.kind === 'homeowner' ? (d.counterpart.name ?? '') : '';
  const first = firstOf(client);
  const active = d.status === 'active' && !d.read_only_reason && d.can_send;
  const trimmed = title.trim();

  const create = async () => {
    if (!trimmed) {
      setNameError(START.nameNeeded);
      return;
    }
    setBusy(true);
    setNameError(null);
    setBanner(null);
    try {
      const project = await projectRecordApi.create(conversationId, {
        title: trimmed,
        ...(board ? { board_id: board } : {}),
      });
      router.replace(`/record/${project.id}/edit` as Href);
    } catch (err) {
      const p = recordProblemOf(err);
      if (p.kind === 'blocked_text') setNameError(START.blocked);
      else if (p.kind === 'state')
        setBanner(
          p.reason === 'open_project'
            ? START.open()
            : p.reason === 'frozen'
              ? START.frozen
              : p.reason === 'professional_not_verified'
                ? START.notVerified
                : START.notActive,
        );
      else setBanner(p.kind === 'offline' ? START.offline : START.failed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <PushedScreen
      title={START.title}
      onBack={back}
      footer={
        <Button
          label={START.create}
          loading={busy}
          loadingLabel={START.creating}
          disabled={!active || offline || !trimmed || !!nameError}
          onPress={() => void create()}
          testID="start-create"
        />
      }
    >
      {!active ? <Banner tone="neutral" title={START.notActive} /> : null}
      {banner ? <Banner tone="warning" title={banner} /> : null}
      <Text variant="small" tone="secondary">
        {START.intro(client)}
      </Text>
      <View style={styles.form}>
        <TextField
          label={START.name}
          value={title}
          onChangeText={(t) => {
            setTitle(t);
            setNameError(null);
          }}
          maxLength={PROJECT_TITLE_MAX}
          showCounter
          error={nameError}
          editable={active}
          testID="start-name"
        />
        {load.boards.length > 0 ? (
          <Select
            label={START.board}
            optional
            value={board}
            options={[
              { value: NO_BOARD, label: START.boardNone },
              ...load.boards.map((b) => ({ value: b.board_id, label: b.name })),
            ]}
            onChange={setBoard}
            helper={START.boardHelp(first)}
            disabled={!active}
          />
        ) : null}
        <ListRow icon="view-3d" title={START.designTitle} supporting={START.designSub(first)} />
      </View>
    </PushedScreen>
  );
}

const styles = StyleSheet.create({
  form: { gap: space[16] },
});
