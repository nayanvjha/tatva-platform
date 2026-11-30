// @vitest-environment jsdom
import type { WorkspaceDesignStatuses } from '@tatva/contracts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MemberResult } from '@/lib/member-api';
import { ContextPanel } from './ContextPanel';
import { DesignStatusChip, statusMap, useDesignStatuses } from './DesignStatusChip';

/** AI3-02: the design status chip on the web. Statuses here are TEST FIXTURES. */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const O = '00000000-0000-4000-8000-000000000001';
const R = '00000000-0000-4000-8000-000000000002';
const STATUSES: WorkspaceDesignStatuses = {
  concepts: [{ output_id: O, design_status: 'visual_concept' }],
  rooms: [{ design_project_id: R, design_status: 'preliminary_design' }],
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const show = (node: React.ReactNode) => act(() => root.render(node));
const flush = () =>
  act(async () => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
  });

describe('DesignStatusChip (AI3-02)', () => {
  it('shows the plain label and its line', () => {
    show(<DesignStatusChip status="preliminary_design" />);
    const row = host.querySelector('[data-design-status="preliminary_design"]');
    expect(row?.textContent).toContain('Early design');
    expect(row?.textContent).toContain('Sizes are estimates');
  });

  it('W1.01: shows the output level beside the status, level 1 for a visual idea', () => {
    show(<DesignStatusChip status="visual_concept" />);
    expect(host.querySelector('[data-output-level="1"]')?.textContent).toContain(
      'Level 1: Visual idea only',
    );
    show(<DesignStatusChip status="preliminary_design" />);
    expect(host.querySelector('[data-output-level="2"]')?.textContent).toContain(
      'Level 2: Measured layout',
    );
  });

  it('renders nothing without a status', () => {
    show(<DesignStatusChip status={null} />);
    expect(host.querySelector('[data-design-status]')).toBeNull();
    expect(host.querySelector('[data-output-level]')).toBeNull();
  });

  it('shows in the context panel above "Why this design" only when given', () => {
    const base = {
      versions: [],
      currentId: null,
      picked: [],
      busy: false,
      readOnly: false,
      actions: {} as never,
      details: null,
    };
    show(<ContextPanel {...base} designStatus="visual_concept" />);
    expect(host.querySelector('[data-design-status="visual_concept"]')?.textContent).toContain(
      'Visual idea',
    );
    show(<ContextPanel {...base} />);
    expect(host.querySelector('[data-design-status]')).toBeNull();
  });

  it('maps concepts and rooms; a failed route gives no status', async () => {
    expect(statusMap(STATUSES).get(O)).toBe('visual_concept');
    expect(statusMap(STATUSES).get(R)).toBe('preliminary_design');
    const good = (): Promise<MemberResult<WorkspaceDesignStatuses>> =>
      Promise.resolve({ ok: true, status: 200, data: STATUSES });
    const gone = (): Promise<MemberResult<WorkspaceDesignStatuses>> =>
      Promise.resolve({ ok: false, status: 404, code: 'NOT_FOUND' } as never);
    let seen: ReadonlyMap<string, string> = new Map();
    function Probe({ load }: { load: typeof good | null }) {
      seen = useDesignStatuses(load, 'k');
      return null;
    }
    show(<Probe load={good} />);
    await flush();
    expect(seen.get(O)).toBe('visual_concept');
    show(<Probe load={gone} />);
    await flush();
    expect(seen.size).toBe(0);
    show(<Probe load={null} />);
    expect(seen.size).toBe(0);
  });
});
