import { router } from 'expo-router';
import { Wand } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { PushedScreen } from '@/components/PushedScreen';
import { ErrorState, Skeleton } from '@/components/States';
import { aiApi } from '@/lib/ai';
import { ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { signInFlow } from '@/lib/sign-in-flow';
import { space } from '@/theme';
import { DESIGN_LINK, HUB } from './copy';

type State = { kind: 'loading' } | { kind: 'gone' } | { kind: 'failed' };

/**
 * `/ai/designs/{id}` (prompt 70.10, D-A1-11, D-A1-26): one AI design, owner only. There is no
 * single-design screen, so a finished design opens AI-10 at that design and one still generating
 * or failed opens AI-01. Missing, deleted and another person's designs answer the same 404
 * (`AI_RUN_NOT_FOUND`), so all show "This is no longer available." with the way to AI-10. Signed
 * out, the person signs in and comes back here. With `features.ai` off the AI layout sends the
 * link to Discover, as every AI route does.
 */
export function AiDesignLink({ id }: { id: string }) {
  const { state: auth } = useAuth();
  const signedIn = auth.kind === 'signed_in';
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (auth.kind === 'signed_out') {
      signInFlow.startGated(DESIGN_LINK.signIn, `/ai/designs/${id}`);
      router.replace('/sign-in');
    }
  }, [auth.kind, id]);

  useEffect(() => {
    if (!signedIn) return;
    let active = true;
    aiApi.run(id).then(
      (run) => {
        if (!active) return;
        if (run.status === 'done' || run.status === 'partial')
          router.replace({ pathname: '/ai/history', params: { focus: run.id } });
        else router.replace('/ai');
      },
      (err: unknown) => {
        if (!active) return;
        const gone =
          err instanceof ApiError &&
          (err.code === 'AI_RUN_NOT_FOUND' ||
            err.code === 'NOT_FOUND' ||
            err.code === 'VALIDATION_FAILED');
        setState({ kind: gone ? 'gone' : 'failed' });
      },
    );
    return () => {
      active = false;
    };
  }, [signedIn, id, attempt]);

  let body;
  if (state.kind === 'gone')
    body = (
      <EmptyState
        icon={Wand}
        title={DESIGN_LINK.gone}
        body={DESIGN_LINK.goneBody}
        action={<Button label={DESIGN_LINK.goTo} onPress={() => router.replace('/ai/history')} />}
      />
    );
  else if (state.kind === 'failed')
    body = (
      <ErrorState
        variant="region"
        title={DESIGN_LINK.failed}
        message={DESIGN_LINK.failedBody}
        onRetry={() => {
          setState({ kind: 'loading' });
          setAttempt((a) => a + 1);
        }}
      />
    );
  else
    body = (
      <View style={styles.loading} accessibilityLabel={DESIGN_LINK.loading}>
        <Skeleton lines={2} />
      </View>
    );
  return <PushedScreen title={HUB.myDesigns}>{body}</PushedScreen>;
}

const styles = StyleSheet.create({
  loading: { gap: space[12] },
});
