import { Redirect } from 'expo-router';
import { PushedScreen } from '@/components/PushedScreen';
import { ErrorState, Skeleton } from '@/components/States';
import { designApi, useLoad } from '@/lib/design';
import { DS } from './copy';
import { DesignEditor } from './DesignEditor';

/** Loads the project for DS-04; a project without a room goes back to DS-03 to measure first. */
export function DesignEditorRoute({ id }: { id: string }) {
  const { data, error, reload } = useLoad(() => designApi.get(id), id);
  if (error) {
    return (
      <PushedScreen title={DS.listTitle}>
        <ErrorState
          title="Couldn't open this design"
          message="It may have been deleted."
          onRetry={reload}
        />
      </PushedScreen>
    );
  }
  if (!data) {
    return (
      <PushedScreen title={DS.listTitle}>
        <Skeleton lines={4} />
      </PushedScreen>
    );
  }
  if (!data.scene) return <Redirect href={`/design/${id}`} />;
  return <DesignEditor project={data} onSaved={() => undefined} />;
}
