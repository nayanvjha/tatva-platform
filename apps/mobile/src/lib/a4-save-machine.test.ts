import {
  BANNER_AFTER,
  initialSave,
  isDirty,
  retryDelay,
  saveReducer,
  shouldSave,
  showFailureBanner,
  statusLine,
  type SaveEvent,
  type SaveState,
} from './editor/save';

/** A4 phase 11.4 (D-A4-16, D-A4-17): the B-04 save machine and the top bar's status line. */

const run = (s: SaveState, ...events: SaveEvent[]) => events.reduce(saveReducer, s);

describe('save machine (A4 11.4)', () => {
  it('a change arms the save; the server reply makes it Saved at the new version', () => {
    let s = run(initialSave(3), { type: 'changed', revision: 1 });
    expect(s.status).toBe('pending');
    expect(statusLine(s, 1)).toBe('Saving');
    expect(shouldSave(s, 1)).toBe(true);
    s = run(s, { type: 'start', revision: 1 });
    expect(statusLine(s, 1)).toBe('Saving');
    expect(shouldSave(s, 1)).toBe(false);
    s = run(s, { type: 'saved', version: 4 });
    expect(s).toMatchObject({ status: 'saved', baseVersion: 4, savedRevision: 1, failures: 0 });
    expect(statusLine(s, 1)).toBe('Saved');
    expect(isDirty(s, 1)).toBe(false);
  });

  it('a change during a save is saved again when the save returns', () => {
    let s = run(initialSave(0), { type: 'changed', revision: 1 }, { type: 'start', revision: 1 });
    s = run(s, { type: 'changed', revision: 2 });
    expect(s.inFlight).toBe(1);
    s = run(s, { type: 'saved', version: 1 });
    expect(isDirty(s, 2)).toBe(true);
    expect(statusLine(s, 2)).toBe('Saving');
    expect(shouldSave(s, 2)).toBe(true);
  });

  it('offline keeps the change on the phone and sends it when the connection is back', () => {
    let s = run(
      initialSave(2),
      { type: 'changed', revision: 1 },
      { type: 'start', revision: 1 },
      { type: 'network_error' },
    );
    expect(statusLine(s, 1)).toBe('Saved on this phone');
    s = run(s, { type: 'changed', revision: 2 });
    expect(s.status).toBe('offline');
    expect(shouldSave(s, 2)).toBe(false);
    s = run(s, { type: 'online' });
    expect(s.status).toBe('pending');
    expect(shouldSave(s, 2)).toBe(true);
  });

  it('server failures retry with backoff and raise the banner from the third', () => {
    let s = initialSave(1);
    for (let i = 1; i <= BANNER_AFTER; i++) {
      s = run(
        s,
        { type: 'changed', revision: 1 },
        { type: 'start', revision: 1 },
        { type: 'server_error' },
      );
      expect(statusLine(s, 1)).toBe("Couldn't save. Retrying");
      expect(showFailureBanner(s)).toBe(i >= BANNER_AFTER);
    }
    expect(retryDelay(1)).toBe(2000);
    expect(retryDelay(2)).toBe(5000);
    expect(retryDelay(9)).toBe(15000);
    s = run(s, { type: 'start', revision: 1 }, { type: 'saved', version: 2 });
    expect(showFailureBanner(s)).toBe(false);
  });

  it('a conflict and a lost session stop saving and keep the work on the phone', () => {
    const c = run(
      initialSave(1),
      { type: 'changed', revision: 1 },
      { type: 'start', revision: 1 },
      { type: 'conflict' },
    );
    expect(c.status).toBe('conflict');
    expect(statusLine(c, 1)).toBe('Saved on this phone');
    expect(run(c, { type: 'changed', revision: 2 }).status).toBe('conflict');
    const resolved = run(c, { type: 'resolved', version: 5, revision: -1 });
    expect(resolved.status).toBe('saved');
    expect(isDirty(resolved, 2)).toBe(true);
    expect(shouldSave(resolved, 2)).toBe(true);
    const out = run(initialSave(1), { type: 'start', revision: 1 }, { type: 'signed_out' });
    expect(statusLine(out, 1)).toBe('Saved on this phone');
    expect(shouldSave(out, 1)).toBe(false);
  });

  it('shows no status before the first save of a new canvas', () => {
    expect(statusLine(initialSave(0), 0)).toBeNull();
    expect(statusLine(initialSave(4), 0)).toBe('Saved');
  });
});
