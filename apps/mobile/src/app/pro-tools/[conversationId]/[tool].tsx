import { ProTool } from '@tatva/contracts';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { ProToolScreen } from '@/components/pro-tools/ProToolScreen';
import { useScreenViewed } from '@/lib/analytics';
import { PRO_TOOL_SCREEN } from '@/lib/pro-tools';

/** AI-07, AI-08 and AI-09 (TB-11, prompt 67): opened from the composer Tools menu in M-02. */
export default function ProToolRoute() {
  const { conversationId, tool } = useLocalSearchParams<{ conversationId: string; tool: string }>();
  const parsed = ProTool.safeParse(tool);
  useScreenViewed(parsed.success ? PRO_TOOL_SCREEN[parsed.data] : null);
  if (!conversationId || !parsed.success) return <Redirect href="/messages" />;
  return <ProToolScreen conversationId={conversationId} tool={parsed.data} />;
}
