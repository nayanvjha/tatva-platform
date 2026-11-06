import { PortfolioProjectPublic, type PublicProjectImage } from '@tatva/contracts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { track } from '@/lib/analytics';
import { discoveryApi, usePublicRead } from '@/lib/discovery';
import { studioDetailLog } from '@/lib/studio';
import { color, radius, space } from '@/theme';
import { positionsOf } from '../discovery/ProjectScreen';
import { IdeaStrip, STRIP_TILE, type StripItem } from '../ideas/IdeaStrips';
import { ImageViewer, type ViewerImage } from '../ImageViewer';
import { useOffline } from '../States';
import { Text } from '../Text';
import { STUDIO } from './copy';

/** Thumbnails on the strip before the rest is left to "See the project" (as C-02). */
const STRIP_MAX = 12;
/** Skeleton slots while the project loads (TC5-PLAN section 7). */
const SKELETON_SLOTS = 3;
/** The furthest index `studio_carousel_swiped` may carry. */
const MAX_INDEX = 49;

/**
 * ProjectPhotos (TC-5b, D-TC-85): ST-02's strip of the project's other photos and the full-screen
 * viewer, from C-02's own pieces: the public project read (`discoveryApi.project`), `positionsOf`
 * (a before and after pair is one position), `IdeaStrip` and `ImageViewer` (pairs, swipe, the
 * "Photo n of m" counter and its reduced-motion rule). C-02 itself is unchanged. Three skeleton
 * slots while the project loads; nothing for a one-position project or when the read fails (logged).
 * `studio_carousel_swiped { index }` is sent at most once per viewer session, on close, with the
 * furthest photo reached, and never when the viewer closed without a swipe.
 */
export function ProjectPhotos({
  projectId,
  photoId,
  projectTitle,
}: {
  projectId: string;
  /** The design's own photo: left off the strip, as C-02 leaves the open idea off. */
  photoId: string;
  projectTitle: string;
}) {
  const offline = useOffline();
  const project = usePublicRead(
    `project:${projectId}`,
    () => discoveryApi.project(projectId, 'ST-02'),
    PortfolioProjectPublic,
  );
  const [viewerAt, setViewerAt] = useState<number | null>(null);
  /** The furthest index reached in this viewer session, or null before any swipe. */
  const furthest = useRef<number | null>(null);
  /** Where this viewer session opened: the furthest index is at least this. */
  const openedAt = useRef(0);

  const failed = project.status === 'failed' || project.status === 'not_found';
  const problem = project.problem;
  useEffect(() => {
    if (failed) studioDetailLog.failed('project', problem);
  }, [failed, problem]);

  const positions = useMemo(
    () => (project.data ? positionsOf(project.data.images) : []),
    [project.data],
  );
  const here = positions.findIndex(
    (p) =>
      p.single?.id === photoId || p.pair?.before.id === photoId || p.pair?.after.id === photoId,
  );
  const count = positions.length;
  const altOf = (img: PublicProjectImage, n: number) =>
    img.caption ?? `${STUDIO.photoOf(n, count)}, ${projectTitle}`;

  if (project.status === 'loading' && !project.data) {
    return (
      <View
        style={styles.section}
        testID="project-photos-loading"
        accessibilityLabel={STUDIO.projectPhotos}
        accessibilityState={{ busy: true }}
      >
        <Text variant="title2" accessibilityRole="header">
          {STUDIO.projectPhotos}
        </Text>
        <View style={styles.row} importantForAccessibility="no-hide-descendants">
          {Array.from({ length: SKELETON_SLOTS }, (_, i) => (
            <View key={i} style={styles.slot} testID="project-photo-skeleton" />
          ))}
        </View>
      </View>
    );
  }
  if (failed || count <= 1) return null;

  const viewerImages: ViewerImage[] = positions.map((p, i) => {
    const img = p.single ?? p.pair!.after;
    const side = (x: PublicProjectImage) => ({
      uri: x.url,
      alt: altOf(x, i + 1),
      caption: x.caption,
    });
    return {
      key: p.key,
      uri: img.url,
      alt: altOf(img, i + 1),
      caption: img.caption,
      ...(p.pair ? { pair: { before: side(p.pair.before), after: side(p.pair.after) } } : {}),
    };
  });
  const strip: StripItem[] = positions
    .map((p, i) => ({ p, i }))
    .filter(({ i }) => i !== here)
    .slice(0, STRIP_MAX)
    .map(({ p, i }) => {
      const img = p.single ?? p.pair!.after;
      return {
        key: p.key,
        uri: img.url,
        label: altOf(img, i + 1),
        onPress: () => {
          furthest.current = null;
          openedAt.current = i;
          setViewerAt(i);
        },
      };
    });

  const close = () => {
    if (furthest.current !== null) {
      track('studio_carousel_swiped', { index: Math.min(furthest.current, MAX_INDEX) }, 'ST-02');
      furthest.current = null;
    }
    setViewerAt(null);
  };

  return (
    <>
      <IdeaStrip title={STUDIO.projectPhotos} testID="studio-project-strip" items={strip} />
      <ImageViewer
        visible={viewerAt !== null}
        images={viewerImages}
        index={viewerAt ?? 0}
        offline={offline}
        onClose={close}
        onIndexChange={(i) => {
          furthest.current = Math.max(furthest.current ?? openedAt.current, i);
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  section: { gap: space[12], paddingTop: space[20] },
  row: { flexDirection: 'row', gap: space[12] },
  slot: {
    width: STRIP_TILE,
    height: STRIP_TILE,
    borderRadius: radius.img,
    backgroundColor: color.bgSunken,
  },
});
