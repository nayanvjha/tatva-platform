import { router } from 'expo-router';
import { Wand } from 'lucide-react-native';
import { useAppFlags } from '@/lib/boards';
import { Button } from '../Button';
import { HUB } from './copy';

/**
 * The Canvas tab hero action "Design with AI" (C-01, prompt 60, file 66 entry): opens AI-01. It is
 * drawn only while `features.ai` is on; off, the Canvas tab has no AI entry at all (AC-1).
 */
export function AiCanvasHero() {
  const flags = useAppFlags();
  if (!flags.ai) return null;
  return <Button label={HUB.title} icon={Wand} onPress={() => router.push('/ai')} />;
}
