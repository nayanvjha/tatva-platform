import { useLocalSearchParams } from 'expo-router';
import { ProjectScreen } from '@/components/discovery/ProjectScreen';

/** H-34 at the public web path `/professionals/{slug}/work/{projectId}` (SEO-001, D-P8-04). */
export default function ProjectAtWebPathRoute() {
  const {
    slug,
    projectId = '',
    image,
    from,
  } = useLocalSearchParams<{ slug: string; projectId: string; image?: string; from?: string }>();
  return <ProjectScreen id={projectId} slug={slug} image={image} from={from} />;
}
