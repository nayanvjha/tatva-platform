import { useLocalSearchParams } from 'expo-router';
import { ProjectScreen } from '@/components/discovery/ProjectScreen';

/** H-34 by id (D-P8-11): in-app links, and `image` to open at a photo (A2 C-02). */
export default function ProjectByIdRoute() {
  const {
    id = '',
    image,
    from,
  } = useLocalSearchParams<{ id: string; image?: string; from?: string }>();
  return <ProjectScreen id={id} image={image} from={from} />;
}
