import { scene } from '@tatva/core';
import {
  COPIED_REFERENCE_WARNING as COPIED_WARNING,
  GENERATED_PICTURE_LABEL as GENERATED_LABEL,
  OUTPUT_LEVEL_LABELS,
} from '@tatva/contracts';
import { StyleSheet, View } from 'react-native';
import Svg, { Line, Polygon } from 'react-native-svg';
import { BADGE_BG, BADGE_FG, canvasColour, MATCH_WORDS } from '@/lib/canvas/palette';
import { radius, space } from '@/theme';
import { Text } from '../Text';
import { CanvasImage } from './CanvasImage';

/**
 * G-17: the shared canvas scene drawn with plain views (09_CANVAS sections 3 and 13). Children sit
 * inside their parent (boxes are relative to it); frames clip; siblings are ordered by fractional z;
 * rotation turns an element about its own box. Views rather than SVG for the whole scene because
 * private pictures need the bearer header that only `Image` sends (recorded in G-17-RECORD.md).
 * "Made with Tatva AI", match labels and credits are always drawn; a price never is.
 */
export interface SceneViewProps {
  docId: string;
  sc: Map<string, scene.SceneElement>;
  files: Map<string, string | null>;
  selected: readonly string[];
  visible: ReadonlySet<string>;
}

export function describe(e: scene.SceneElement, parentName?: string): string {
  const p = e.props;
  const kind =
    e.type === 'plan_snapshot'
      ? 'Plan'
      : e.type === 'swatch'
        ? 'Colour'
        : e.type.charAt(0).toUpperCase() + e.type.slice(1);
  const name =
    typeof p.name === 'string' ? p.name : typeof p.text === 'string' ? p.text.slice(0, 40) : '';
  const parts = [
    kind,
    name,
    p.generated
      ? `${GENERATED_LABEL}, ${OUTPUT_LEVEL_LABELS[1]}`
      : p.made_with_ai
        ? `Made with Tatva AI, ${OUTPUT_LEVEL_LABELS[1]}`
        : '',
    typeof p.match === 'string' && p.from === 'design' ? (MATCH_WORDS[p.match] ?? '') : '',
    parentName ? `in frame ${parentName}` : '',
  ];
  return parts.filter(Boolean).join(', ');
}

export function SceneView(props: SceneViewProps) {
  return (
    <>
      {scene.childrenOf(props.sc, null).map((e) => (
        <Node key={e.id} e={e} {...props} />
      ))}
    </>
  );
}

function Node({ e, ...props }: SceneViewProps & { e: scene.SceneElement }) {
  // G-17 gap: a hidden layer (hidden on the web, saved for everyone) is not drawn, nor what it holds.
  if (e.hidden) return null;
  const p = e.props;
  const children = scene.childrenOf(props.sc, e.id);
  const parent = e.parent_id ? props.sc.get(e.parent_id) : undefined;
  const label = describe(e, typeof parent?.props.name === 'string' ? parent.props.name : undefined);
  const box = {
    position: 'absolute' as const,
    left: e.x,
    top: e.y,
    width: Math.max(1, e.w),
    height: Math.max(1, e.h),
    transform: e.rotation ? [{ rotate: `${e.rotation}deg` }] : [],
  };
  const sel = props.selected.includes(e.id);
  const fileId = props.files.get(e.id) ?? (typeof p.file_id === 'string' ? p.file_id : null);
  let body: React.ReactNode = null;
  switch (e.type) {
    case 'frame':
      return (
        <View
          style={[
            box,
            {
              backgroundColor: canvasColour(p.fill, 'white'),
              overflow: p.clip === false ? 'visible' : 'hidden',
            },
            // W2.03: a Tatva AI room picture's frame is dashed, never like a reference picture's.
            p.generated
              ? { borderStyle: 'dashed', borderWidth: 2, borderColor: canvasColour('ink', 'ink') }
              : null,
          ]}
          accessibilityLabel={label}
          testID={`el-${e.id}`}
        >
          {p.generated ? (
            <View style={styles.badge}>
              <Text variant="caption" style={{ color: BADGE_FG }}>
                {`${GENERATED_LABEL}, ${OUTPUT_LEVEL_LABELS[1]}`}
              </Text>
            </View>
          ) : null}
          {children.map((c) => (
            <Node key={c.id} e={c} {...props} />
          ))}
          {sel ? <View pointerEvents="none" style={styles.selected} /> : null}
        </View>
      );
    case 'group':
      return (
        <View style={box} accessibilityLabel={label} testID={`el-${e.id}`}>
          {children.map((c) => (
            <Node key={c.id} e={c} {...props} />
          ))}
          {sel ? <View pointerEvents="none" style={styles.selected} /> : null}
        </View>
      );
    case 'shape':
      body = (
        <View
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor: canvasColour(p.fill, 'sage'),
              borderColor: canvasColour(p.stroke, 'ink'),
              borderWidth: p.stroke === 'none' ? 0 : Number(p.stroke_width ?? 1),
              borderRadius: p.shape === 'ellipse' ? 9999 : 0,
            },
          ]}
        />
      );
      break;
    case 'sticky':
      body = (
        <View
          style={[
            StyleSheet.absoluteFill,
            styles.pad,
            { backgroundColor: canvasColour(p.colour ?? 'sand', 'sand') },
          ]}
        >
          <Text variant="body">{typeof p.text === 'string' ? p.text : ''}</Text>
        </View>
      );
      break;
    case 'text':
      body = (
        <Text
          variant={p.size === 'l' ? 'title2' : p.size === 's' ? 'caption' : 'body'}
          style={{
            color: canvasColour(p.colour, 'ink'),
            textAlign:
              p.align === 'right'
                ? 'right'
                : p.align === 'centre' || p.align === 'center'
                  ? 'center'
                  : 'left',
          }}
        >
          {typeof p.text === 'string' ? p.text : ''}
        </Text>
      );
      break;
    case 'line': {
      const pts = Array.isArray(p.points) ? (p.points as number[]) : [0, 0, e.w, e.h];
      const stroke = canvasColour(p.stroke, 'ink');
      const [x1, y1, x2, y2] = pts.slice(-4) as [number, number, number, number];
      const ang = Math.atan2(y2 - y1, x2 - x1);
      const s = 10;
      body = (
        <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
          <Line
            x1={pts[0]}
            y1={pts[1]}
            x2={x2}
            y2={y2}
            stroke={stroke}
            strokeWidth={Number(p.stroke_width ?? 2)}
          />
          {p.arrow ? (
            <Polygon
              points={`${x2},${y2} ${x2 - s * Math.cos(ang - 0.4)},${y2 - s * Math.sin(ang - 0.4)} ${x2 - s * Math.cos(ang + 0.4)},${y2 - s * Math.sin(ang + 0.4)}`}
              fill={stroke}
            />
          ) : null}
        </Svg>
      );
      break;
    }
    case 'swatch': {
      const hex =
        typeof p.hex === 'string' && /^#[0-9a-f]{6}$/i.test(p.hex)
          ? p.hex
          : canvasColour('sand', 'sand');
      body = (
        <View style={[StyleSheet.absoluteFill, styles.card]}>
          <View style={{ flex: 2, backgroundColor: hex }} />
          <View style={styles.pad}>
            <Text variant="caption">{typeof p.name === 'string' ? p.name : hex}</Text>
            {typeof p.family === 'string' ? (
              <Text variant="caption" tone="secondary">
                {p.family}
              </Text>
            ) : null}
          </View>
        </View>
      );
      break;
    }
    case 'image':
    case 'product':
    case 'plan_snapshot': {
      const card = e.type === 'product';
      const label2 =
        card && p.from === 'design' && typeof p.match === 'string' ? MATCH_WORDS[p.match] : null;
      body = (
        <View
          style={[
            StyleSheet.absoluteFill,
            card ? styles.card : { backgroundColor: canvasColour('sand', 'sand') },
          ]}
        >
          <View style={{ flex: card ? 2 : 1, overflow: 'hidden' }}>
            {fileId ? (
              <CanvasImage
                docId={props.docId}
                fileId={fileId}
                onScreen={props.visible.has(e.id)}
                label={label}
              />
            ) : null}
          </View>
          {card ? (
            <View style={styles.pad}>
              <Text variant="body">{typeof p.name === 'string' ? p.name : 'Product'}</Text>
              {label2 ? (
                <Text variant="caption" tone="secondary">
                  {label2}
                </Text>
              ) : null}
              {typeof p.size_line === 'string' ? (
                <Text variant="caption" tone="secondary">
                  {p.size_line}
                </Text>
              ) : null}
            </View>
          ) : null}
          {p.made_with_ai === true ? (
            <View style={styles.badge}>
              <Text variant="caption" style={{ color: BADGE_FG }}>
                {p.generated ? GENERATED_LABEL : 'Made with Tatva AI'}
              </Text>
              {/* W1.01: the level words with the mark, as in exports and share pages. */}
              <Text variant="caption" style={{ color: BADGE_FG }}>
                {OUTPUT_LEVEL_LABELS[1]}
              </Text>
              {(p.generated as { copied_reference?: boolean } | undefined)?.copied_reference ? (
                <Text variant="caption" style={{ color: BADGE_FG }}>
                  {COPIED_WARNING}
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>
      );
      break;
    }
    default:
      break;
  }
  return (
    <View style={box} accessibilityLabel={label} testID={`el-${e.id}`}>
      {body}
      {e.type === 'image' && typeof p.credit === 'string' && p.credit ? (
        <Text variant="caption" tone="secondary" style={styles.credit} numberOfLines={1}>
          {p.credit}
        </Text>
      ) : null}
      {sel ? <View pointerEvents="none" style={styles.selected} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space[8] },
  card: {
    backgroundColor: canvasColour('white', 'white'),
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: canvasColour('muted', 'muted'),
  },
  badge: {
    position: 'absolute',
    left: 8,
    top: 8,
    backgroundColor: BADGE_BG,
    borderRadius: radius.xs,
    paddingHorizontal: 6, // token-lint-ignore: badge inset between space[4] and space[8], kept as shipped
    paddingVertical: space[2],
  },
  credit: { position: 'absolute', left: 4, top: '100%' },
  selected: {
    ...StyleSheet.absoluteFill,
    borderWidth: 2,
    borderColor: canvasColour('accent', 'accent'),
  },
});
