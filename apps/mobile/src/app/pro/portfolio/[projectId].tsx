import { ImagePlus } from 'lucide-react-native';
import { EmptyState } from '@/components/EmptyState';
import { Screen } from '@/components/Screen';

/**
 * P-14 Portfolio project editor. Phase 1.7 builds it; until then the route exists so P-13 and
 * the NTF-14 and NTF-33 links have their destination (D-P6-86).
 */
export default function ProjectEditor() {
  return (
    <Screen title="Project" appBar={{ variant: 'back' }}>
      <EmptyState
        icon={ImagePlus}
        title="Editing a project arrives in the next build"
        body="Your project is saved as you left it."
      />
    </Screen>
  );
}
