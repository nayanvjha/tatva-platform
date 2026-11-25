import { render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { wsConcept, wsProject, wsRun } from '@/lib/testing/workspace-fixtures';
import { ConceptStrip } from './ConceptStrip';
import { t } from './workspace-copy';
import { errorLine, reviewOf } from './workspace-model';

// ARD 13 (D-ARD-20): an AI image being checked, or held, on the phone. TEST FIXTURES only.

jest.mock('@/lib/session/store', () => ({ sessionStore: { get: () => Promise.resolve('token') } }));

const CHECKING = 'This image is being checked. You can share it once the check is done.';
const HELD = 'This image was held by our safety check. Nothing was used up.';
const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

describe('image check on the phone (ARD 13)', () => {
  it('copy matches the web', () => {
    expect(t('ws.review.checking')).toBe(CHECKING);
    expect(t('ws.review.held')).toBe(HELD);
  });

  it('AI_OUTPUT_UNDER_REVIEW answers the checking line, or the held line', () => {
    expect(errorLine({ code: 'AI_OUTPUT_UNDER_REVIEW', details: { state: 'checking' } })).toBe(
      CHECKING,
    );
    expect(errorLine({ code: 'AI_OUTPUT_UNDER_REVIEW', details: { state: 'held' } })).toBe(HELD);
  });

  it('a held concept is a held tile with no picture and cannot be chosen', () => {
    const project = wsProject({
      runs: [
        wsRun({
          status: 'done',
          stage: 'done',
          of: 2,
          concepts: [
            wsConcept(1, false, { review: 'checking' }),
            wsConcept(2, false, { review: 'held', file_id: null }),
          ],
        }),
      ],
    });
    render(
      <SafeAreaProvider initialMetrics={metrics}>
        <ConceptStrip project={project} selectedOutputId={null} onSelect={jest.fn()} />
      </SafeAreaProvider>,
    );
    expect(screen.getByText(HELD)).toBeTruthy();
    const held = screen.getByRole('button', { name: `Concept 2, ${HELD}` });
    expect(held.props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.getByRole('button', { name: 'Concept 1, Not kept' })).toBeTruthy();
  });

  it('reviewOf finds the check by concept or by the version made from it', () => {
    const c = wsConcept(1, false, {
      review: 'checking',
      version_id: '00000000-0000-4000-8000-000000000501',
    });
    const p = wsProject({ runs: [wsRun({ concepts: [c, wsConcept(2)] })] });
    expect(reviewOf(p, { outputId: c.output_id })).toBe('checking');
    expect(reviewOf(p, { versionId: '00000000-0000-4000-8000-000000000501' })).toBe('checking');
    expect(reviewOf(p, { versionId: '00000000-0000-4000-8000-000000000999' })).toBeUndefined();
  });
});
