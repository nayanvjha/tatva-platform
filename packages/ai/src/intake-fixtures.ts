import { createHash } from 'node:crypto';
import type { RoomAnalysis, RoomPhotoWarning } from '@tatva/contracts';
import { solidPng } from './png';

/**
 * TB-2 intake fixtures (D-TB-13): seven small generated PNGs, one per result the service decides.
 * The fake adapter picks the result by the photo's sha256, so the e2e suite and a phone walk reach
 * every result without a real model. Wrong file and too large have no image: the size, type and
 * scan checks refuse them before the model is asked. The same bytes are committed under
 * `apps/api/test/ai/fixtures/` (a test checks they match).
 */
export interface IntakeFixture {
  name: 'ok' | 'too-dark' | 'blurred' | 'too-close' | 'person' | 'document' | 'not-a-room';
  file: string;
  bytes: Uint8Array;
  sha256: string;
  refusal: RoomAnalysis['refusal'];
  warnings: RoomPhotoWarning[];
}

const make = (
  name: IntakeFixture['name'],
  rgb: [number, number, number],
  refusal: RoomAnalysis['refusal'],
  warnings: RoomPhotoWarning[],
): IntakeFixture => {
  const bytes = solidPng(16, 16, rgb);
  return {
    name,
    file: `${name}.png`,
    bytes,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    refusal,
    warnings,
  };
};

export const INTAKE_FIXTURES: readonly IntakeFixture[] = [
  make('ok', [232, 225, 213], null, []),
  make('too-dark', [20, 18, 16], null, ['too_dark']),
  make('blurred', [180, 170, 160], null, ['blurred']),
  make('too-close', [125, 93, 46], null, ['too_close']),
  make('person', [210, 160, 140], 'person', []),
  make('document', [250, 250, 250], 'document', []),
  make('not-a-room', [40, 120, 60], 'not_a_room', []),
];

const BY_SHA = new Map(INTAKE_FIXTURES.map((f) => [f.sha256, f]));

export function intakeFixture(sha256: string): IntakeFixture | undefined {
  return BY_SHA.get(sha256);
}
