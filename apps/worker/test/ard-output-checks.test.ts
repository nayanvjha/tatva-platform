import { aspectRatioOf, drawSyntheticRoom, syntheticPng } from '@tatva/ai';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { checkOutput, perceptualHash } from '../src/ai/output-checks';

/**
 * ARD 12 (carried item 3): the 06 aspect check compares with the aspect the request asked for. A
 * 644 by 1000 photo is asked for 2:3 (the nearest supported shape), 3.5 percent off its own shape;
 * comparing with the photo discarded every such concept as CHECK_FAILED.
 */
describe('output checks aspect (ARD 12)', () => {
  it('a 2:3 output of a 644 by 1000 photo passes when 2:3 was asked, and fails against the photo shape', async () => {
    const room = syntheticPng(drawSyntheticRoom('bedroom_box', 4, { width: 1024, height: 1536 }));
    const input = await sharp(Buffer.from(room))
      .resize(644, 1000, { fit: 'fill' })
      .jpeg()
      .toBuffer();
    const output = Buffer.from(
      syntheticPng(drawSyntheticRoom('living_box', 9, { width: 1024, height: 1536 })),
    );
    const phash = await perceptualHash(input);
    const asked = await checkOutput(
      output,
      { width: 644, height: 1000, phash, requestedAspect: aspectRatioOf('2:3') },
      'strict',
    );
    expect(asked.checks.aspect).toBe(true);
    expect(asked.checks.size).toBe(true);
    const old = await checkOutput(output, { width: 644, height: 1000, phash }, 'strict');
    expect(old.checks.aspect).toBe(false);
    expect(aspectRatioOf('auto')).toBeNull();
  });
});
