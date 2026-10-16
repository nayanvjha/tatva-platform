import { DetectModerationLabelsCommand, RekognitionClient } from '@aws-sdk/client-rekognition';
import sharp from 'sharp';
import { z } from 'zod';

/** `moderation.image` setting (07 §10 settings): confidence floor and the categories that hold. */
export const ModerationSetting = z
  .object({
    min_confidence: z.number().min(50).max(100),
    flag_categories: z.array(z.string().min(1)),
  })
  .strict();
export type ModerationSetting = z.infer<typeof ModerationSetting>;

export interface ModerationResult {
  flagged: boolean;
  /** Top-level category names that matched; stored nowhere public, logged without the image. */
  categories: string[];
  /** No automated verdict: the image stays `pending` until staff decide (D-RW-04). */
  needsReview?: boolean;
}

export interface ImageModerator {
  check(image: Buffer, setting: ModerationSetting): Promise<ModerationResult>;
}

/**
 * Amazon Rekognition DetectModerationLabels (MVP-D-022, MVP-D-097; available in ap-south-1).
 * Only the display derivative (at most 1.5 MB, metadata removed) is sent. An empty
 * `flag_categories` holds on any top-level category at or above the confidence floor until ops
 * choose the list (07 settings note, D-P5-04).
 */
export class RekognitionModerator implements ImageModerator {
  private readonly client: RekognitionClient;

  constructor(region: string) {
    this.client = new RekognitionClient({ region });
  }

  async check(image: Buffer, setting: ModerationSetting): Promise<ModerationResult> {
    const res = await this.client.send(
      new DetectModerationLabelsCommand({
        Image: { Bytes: image },
        MinConfidence: setting.min_confidence,
      }),
    );
    // Rekognition returns the top-level category of every detected label as its own label
    // (empty ParentName); only those are compared with the setting.
    return decide(
      (res.ModerationLabels ?? [])
        .filter((l) => !l.ParentName)
        .map((l) => ({ name: l.Name ?? '', confidence: l.Confidence ?? 0 })),
      setting,
    );
  }
}

/** Pure rule shared by every provider and covered by unit tests. */
export function decide(
  labels: { name: string; confidence: number }[],
  setting: ModerationSetting,
): ModerationResult {
  const wanted = new Set(setting.flag_categories.map((c) => c.toLowerCase()));
  const categories = [
    ...new Set(
      labels
        .filter((l) => l.name && l.confidence >= setting.min_confidence)
        .filter((l) => wanted.size === 0 || wanted.has(l.name.toLowerCase()))
        .map((l) => l.name),
    ),
  ];
  return { flagged: categories.length > 0, categories };
}

/**
 * No automated check (D-RW-04): every cover and portfolio image waits in the console's image
 * review queue, and nothing becomes public until a staff member approves it.
 */
export class StaffReviewModerator implements ImageModerator {
  check(): Promise<ModerationResult> {
    return Promise.resolve({ flagged: false, categories: [], needsReview: true });
  }
}

/** Local and test only (refused elsewhere by the env schema): approves every image. */
export class DevApproveModerator implements ImageModerator {
  check(): Promise<ModerationResult> {
    return Promise.resolve({ flagged: false, categories: [] });
  }
}

/** Size of the dev marker square, from the top-left corner (D-P6-17). */
const MARKER_EDGE = 16;
/** JPEG re-encoding moves channel values a little; the marker stays far from any real photo. */
const MARKER_TOLERANCE = 24;

/**
 * Local and test only (refused elsewhere by the env schema, D-P6-17, D-P6-28): flags an image
 * whose top-left 16 by 16 pixels are pure magenta (#FF00FF) and approves everything else, so the
 * held flows can be walked on a device without an automated moderator. The check reads the
 * display derivative, whose JPEG chroma blends the marker's edge with its neighbours, so a marker
 * painted on a photo should be at least 32 by 32 pixels (the test fixture's is).
 */
export class DevMarkerModerator implements ImageModerator {
  async check(image: Buffer): Promise<ModerationResult> {
    const meta = await sharp(image).metadata();
    if ((meta.width ?? 0) < MARKER_EDGE || (meta.height ?? 0) < MARKER_EDGE) {
      return { flagged: false, categories: [] };
    }
    const { data, info } = await sharp(image)
      .extract({ left: 0, top: 0, width: MARKER_EDGE, height: MARKER_EDGE })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    let marked = true;
    for (let i = 0; i < data.length; i += info.channels) {
      const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
      if (r < 255 - MARKER_TOLERANCE || g > MARKER_TOLERANCE || b < 255 - MARKER_TOLERANCE) {
        marked = false;
        break;
      }
    }
    return marked
      ? { flagged: true, categories: ['dev_marker'] }
      : { flagged: false, categories: [] };
  }
}
