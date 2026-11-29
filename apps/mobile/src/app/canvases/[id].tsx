import { useLocalSearchParams } from 'expo-router';
import { CanvasScreen } from '@/components/canvas/CanvasScreen';
import { ErrorState } from '@/components/States';
import { featureOn, useFeatures } from '@/lib/features';

/** G-17: a canvas by id (from a project or a link), only while `features.canvas_phone` is on. */
export default function CanvasRoute() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const features = useFeatures();
  if (!featureOn(features, 'canvas_phone'))
    return (
      <ErrorState
        title="This canvas is not available on the phone yet"
        message="Open it on the web."
      />
    );
  return <CanvasScreen id={id} />;
}
