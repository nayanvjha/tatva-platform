import { describe, expect, it } from 'vitest';
import {
  figureBasisProblem,
  INDIA_SOURCES,
  isKnownSourceId,
  sourceLine,
  TATVA_ASSUMPTION,
} from './sources';
import { allIndiaFigures } from './figures';

describe('DS-051 India source registry', () => {
  it('has unique ids, a title, a publisher and an edition on every source', () => {
    const ids = INDIA_SOURCES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain(TATVA_ASSUMPTION);
    for (const s of INDIA_SOURCES) {
      expect(s.title.trim()).not.toBe('');
      expect(s.publisher.trim()).not.toBe('');
      expect(s.edition_or_date.trim()).not.toBe('');
      if (s.accessed !== null) expect(s.accessed).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      if (s.url !== null) expect(s.url).toMatch(/^https:\/\//);
      // A verified source that was read in this pass has a URL and a date.
      if (s.verified && s.accessed) expect(s.url).not.toBeNull();
    }
  });

  it('refuses an unknown id and an assumption without a reason', () => {
    expect(isKnownSourceId('no-such-source')).toBe(false);
    expect(figureBasisProblem({ source_id: 'no-such-source' })).toMatch(/unknown source id/);
    expect(figureBasisProblem({ source_id: TATVA_ASSUMPTION, reason: '  ' })).toMatch(
      /without a reason/,
    );
    expect(figureBasisProblem({ source_id: 'mbbl-2016', clause: '4.6' })).toBeNull();
  });

  it('every figure in the India data references a known source or a reasoned assumption', () => {
    const figures = allIndiaFigures();
    expect(figures.length).toBeGreaterThan(40);
    const problems = figures
      .map((f) => ({ where: f.where, problem: figureBasisProblem(f.basis) }))
      .filter((p) => p.problem);
    expect(problems).toEqual([]);
  });

  it('writes a readable line with the title and edition, or the assumption label', () => {
    expect(sourceLine({ source_id: 'mbbl-2016', clause: '4.6.1' })).toBe(
      'Model Building Bye-Laws 2016, 2016 (revision of MBBL 2004), 4.6.1',
    );
    expect(sourceLine({ source_id: TATVA_ASSUMPTION, reason: 'a working value' })).toBe(
      'Tatva assumption: a working value',
    );
  });

  it('uses only registered sources that something references, plus none unused', () => {
    const used = new Set(allIndiaFigures().map((f) => f.basis.source_id));
    for (const s of INDIA_SOURCES) expect(used.has(s.id), s.id).toBe(true);
  });
});
