import { router } from 'expo-router';
import { Wand } from 'lucide-react-native';
import { useAppFlags } from '@/lib/boards';
import { Button } from '../Button';
import { HUB } from './copy';

/**
 * The Canvas tab hero action "Design with AI" (C-01, prompt 60, file 66 entry): opens AI-01. It is
 * drawn only while `features.ai` is on; off, the Canvas tab has no AI entry at all (AC-1).
 * `disabled` is the C-01 offline state; the hero says why once under its actions.
 */
export function AiCanvasHero({
  disabled = false,
  size,
}: { disabled?: boolean; size?: 'md' | 'lg' } = {}) {
  const flags = useAppFlags();
  if (!flags.ai) return null;
  return (
    <Button
      label={HUB.title}
      icon={Wand}
      size={size}
      disabled={disabled}
      onPress={() => router.push('/ai')}
    />
  );
}
