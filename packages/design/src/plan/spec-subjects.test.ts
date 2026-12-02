import { describe, expect, it } from 'vitest';
import { BENCHMARK_HOME } from './benchmark-home';
import { specSubjects } from './spec-subjects';

/** Scenario 2 W3.01: the subjects a specification line may name on the benchmark home. */
describe('specSubjects', () => {
  const subjects = specSubjects(BENCHMARK_HOME);
  it('lists each closed room floor and ceiling, its wall faces, and every furniture piece', () => {
    expect(subjects.filter((s) => s.kind === 'room_floor').map((s) => s.id)).toContain('room1');
    expect(subjects.filter((s) => s.kind === 'ceiling').map((s) => s.id)).toContain('room1');
    const faces = subjects.filter((s) => s.kind === 'wall_face' && s.room_id === 'room1');
    expect(faces.length).toBeGreaterThanOrEqual(4);
    for (const f of faces) expect(f.id).toMatch(/^room1:[^:]+:\d+$/);
    expect(subjects.filter((s) => s.kind === 'element')).toHaveLength(
      BENCHMARK_HOME.furniture.length,
    );
  });

  it('has no duplicate subject', () => {
    const keys = subjects.map((s) => `${s.kind}|${s.id}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
