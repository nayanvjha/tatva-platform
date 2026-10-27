import { AiCapabilityLive } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { NTF } from './catalogue';

describe('NTF-67 AI run ready (MB-8-T20)', () => {
  it('carries generic text only: no image, no prompt, no output, no run id', () => {
    for (const capability of AiCapabilityLive.options) {
      const copy = NTF.aiRunReady(capability);
      expect(copy).toMatchObject({ code: 'NTF-67', group: 'updates', deepLink: '/ai/history' });
      expect(Object.keys(copy).sort()).toEqual(
        ['body', 'code', 'deepLink', 'group', 'priority', 'title'].sort(),
      );
      expect(copy.body).toBe('Open Tatva to see it.');
      expect(copy.title).toMatch(/is ready$/);
      expect(JSON.stringify(copy)).not.toMatch(
        /https?:|\.(?:png|jpe?g|webp)|[0-9a-f]{8}-[0-9a-f]{4}/i,
      );
    }
  });
});
