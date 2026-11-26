/*
 * 02-SCREEN-SPECS.md section 2 "Workspace (project)", App row: canvas first at the top (about 55
 * percent of the window height inside the safe areas), the version strip under it, the page notes,
 * and the persistent `WorkspaceSheet` over the lower area with the Generate bar pinned as its footer
 * at every snap point. From 768 wide (tablet) the settings become a side column with the same
 * components and no sheet. Light only, on the workspace theme.
 */

import { ChevronLeft } from 'lucide-react-native';
import { useCallback, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { breakpoint, size, space } from '@/theme';
import { workspaceColor as c } from '@/theme/workspace';
import { WorkspaceSheet, type SheetSnap } from './WorkspaceSheet';
import { t } from './workspace-copy';
import { WsText } from './ws-kit';

/** The canvas share of the height on a phone (spec section 7, "about 55 percent"). */
export const CANVAS_SHARE = 0.55;
/** RR-4: while a generated design shows, the picture takes more of the height. */
export const RESULT_CANVAS_SHARE = 0.62;
/** The settings column on a tablet (02-SCREEN-SPECS section 2, design proposal). */
const SIDE_COLUMN = 360;

export interface ShellControls {
  /** Opens the sheet to full (the describe box took focus). */
  openFull: () => void;
}

export function WorkspaceTopBar({
  title,
  saved,
  onBack,
}: {
  title: ReactNode;
  saved?: string | null;
  onBack: () => void;
}) {
  return (
    <View style={s.top}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('ws.shell.back')}
        onPress={onBack}
        style={s.back}
        testID="ws-back"
      >
        <ChevronLeft size={size.iconMd} color={c.textPrimary} strokeWidth={size.iconStroke} />
      </Pressable>
      <View style={s.titleBox}>{title}</View>
      {saved ? (
        <WsText variant="caption" tone="secondary" live testID="ws-saved">
          {saved}
        </WsText>
      ) : null}
    </View>
  );
}

export function WorkspaceShell({
  topBar,
  canvas,
  strip,
  notes,
  settings,
  generate,
  canvasShare = CANVAS_SHARE,
  footerAvoidsKeyboard = false,
}: {
  topBar: ReactNode;
  canvas: ReactNode;
  /** RR-4: may take the sheet controls (the result row's Refine with AI opens the sheet). */
  strip?: ReactNode | ((controls: ShellControls) => ReactNode);
  notes?: ReactNode;
  settings: (controls: ShellControls) => ReactNode;
  /** RR-5: may take the sheet controls (the chat composer in the footer opens the sheet). */
  generate: ReactNode | ((controls: ShellControls) => ReactNode);
  /** The canvas share of the phone height (RR-4: larger while a result shows). */
  canvasShare?: number;
  /** RR-5: the footer holds a text box (the chat composer), so it rises above the keyboard. */
  footerAvoidsKeyboard?: boolean;
}) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [snap, setSnap] = useState<SheetSnap>('peek');
  const openFull = useCallback(() => setSnap('full'), []);
  const tablet = width >= breakpoint.md;
  const canvasHeight = Math.round((height - insets.top - insets.bottom) * canvasShare);
  const stripNode = typeof strip === 'function' ? strip({ openFull }) : strip;
  const generateNode = typeof generate === 'function' ? generate({ openFull }) : generate;

  if (tablet)
    return (
      <View style={[s.root, { paddingTop: insets.top }]} testID="ws-shell-tablet">
        {topBar}
        <View style={s.columns}>
          <View style={s.side} accessibilityLabel={t('ws.shell.settings')}>
            <ScrollView
              contentContainerStyle={s.sideBody}
              keyboardShouldPersistTaps="handled"
              automaticallyAdjustKeyboardInsets
            >
              {settings({ openFull })}
            </ScrollView>
            <View style={[s.sideFooter, { paddingBottom: Math.max(space[16], insets.bottom) }]}>
              {generateNode}
            </View>
          </View>
          <View style={s.main}>
            <View style={s.flex}>{canvas}</View>
            {stripNode ? <View style={s.strip}>{stripNode}</View> : null}
            {notes ? <View style={s.notes}>{notes}</View> : null}
          </View>
        </View>
      </View>
    );

  return (
    <View style={[s.root, { paddingTop: insets.top }]} testID="ws-shell">
      {topBar}
      <View style={{ height: canvasHeight }}>{canvas}</View>
      {stripNode ? <View style={s.strip}>{stripNode}</View> : null}
      <ScrollView style={s.flex} contentContainerStyle={s.notes}>
        {notes}
      </ScrollView>
      <WorkspaceSheet
        snap={snap}
        onSnap={setSnap}
        footer={generateNode}
        footerAvoidsKeyboard={footerAvoidsKeyboard}
      >
        {settings({ openFull })}
      </WorkspaceSheet>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: c.bgPage },
  flex: { flex: 1 },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[8],
    minHeight: size.appBar,
    paddingHorizontal: space[8],
    borderBottomWidth: size.hairline,
    borderColor: c.borderSubtle,
  },
  back: { width: size.target, height: size.target, alignItems: 'center', justifyContent: 'center' },
  titleBox: { flex: 1 },
  strip: { paddingHorizontal: space[16], paddingVertical: space[8] },
  notes: { gap: space[8], paddingHorizontal: space[16], paddingBottom: space[80] + space[80] },
  columns: { flex: 1, flexDirection: 'row' },
  side: {
    width: SIDE_COLUMN,
    backgroundColor: c.bgSubtle,
    borderRightWidth: size.hairline,
    borderColor: c.borderSubtle,
  },
  sideBody: { padding: space[20] },
  sideFooter: {
    paddingTop: space[16],
    paddingHorizontal: space[16],
    borderTopWidth: size.hairline,
    borderColor: c.borderSubtle,
  },
  main: { flex: 1 },
});
