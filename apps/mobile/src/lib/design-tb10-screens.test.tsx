import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { DesignExport, type DesignProject, type DesignSceneV2 } from '@tatva/contracts';
import { createBlankScene, measurement, upgradeScene, validateScene } from '@tatva/design';
import * as Sharing from 'expo-sharing';
import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { DS } from '@/components/design/copy';
import { DesignEditor } from '@/components/design/DesignEditor';
import { ToastProvider } from '@/components/Overlays';
import type * as ApiModule from '@/lib/api';

/**
 * TB10.3 (D-TB-94): the editor's Export sheet. Opens from the tools row; each row asks the API for
 * its format, writes the base64 to the cache and opens the share sheet with that file's type; an
 * API error is a toast; offline turns both rows off. The API is mocked by path.
 */

type Opts = { method?: string; body?: unknown };
const mockRequest = jest.fn<Promise<unknown>, [string, Opts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return { ...actual, api: { request: (path: string, opts?: Opts) => mockRequest(path, opts) } };
});
const { ApiError } = jest.requireActual<typeof ApiModule>('@/lib/api');

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
}));

const mockFiles = new Map<string, { data: string; encoding?: string }>();
jest.mock('expo-file-system', () => {
  class MockFile {
    name: string;
    uri: string;
    constructor(_d: unknown, name: string) {
      this.name = name;
      this.uri = `file:///cache/${name}`;
    }
    get exists() {
      return mockFiles.has(this.name);
    }
    create() {
      mockFiles.set(this.name, { data: '' });
    }
    write(data: string, opts?: { encoding?: string }) {
      mockFiles.set(this.name, { data, encoding: opts?.encoding });
    }
    delete() {
      mockFiles.delete(this.name);
    }
  }
  return { Paths: { cache: {}, document: {} }, File: MockFile };
});

// eslint-disable-next-line @typescript-eslint/no-require-imports
const netinfo = () => require('@react-native-community/netinfo') as { __emit: (s: object) => void };
const goOnline = () =>
  act(() => netinfo().__emit({ isConnected: true, isInternetReachable: true }));
const goOffline = () =>
  act(() => netinfo().__emit({ isConnected: false, isInternetReachable: false }));

const ID = '00000000-0000-4000-8000-000000000a10';
const AT = '2026-11-06T08:00:00.000Z';
const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const wrap = (node: ReactNode) =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ToastProvider>{node}</ToastProvider>
    </SafeAreaProvider>,
  );
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
};

function bedroom(): DesignSceneV2 {
  const tape = (mm: number) => measurement(mm, 'tape', { onSite: true });
  return upgradeScene(
    createBlankScene({
      name: 'Our bedroom',
      roomType: 'bedroom',
      width: tape(3_600),
      depth: tape(4_200),
      ceilingHeight: tape(2_900),
    }),
  );
}

function project(): DesignProject {
  const scene = bedroom();
  return {
    id: ID,
    title: 'Our bedroom',
    room_type: 'bedroom',
    visibility: 'private',
    version: 2,
    scene: scene as unknown as DesignProject['scene'],
    validation: validateScene(scene),
    attribution: null,
    created_at: AT,
    updated_at: AT,
  };
}

const FILE: Record<'dxf' | 'glb', DesignExport> = {
  dxf: DesignExport.parse({
    format: 'dxf',
    filename: 'our-bedroom.dxf',
    content_type: 'application/dxf',
    bytes: 3,
    data_base64: 'MApF',
    units: 'mm',
    estimated_count: 0,
    engine: 'tatva-design-validator-2',
    generated_at: AT,
  }),
  glb: DesignExport.parse({
    format: 'glb',
    filename: 'our-bedroom.glb',
    content_type: 'model/gltf-binary',
    bytes: 4,
    data_base64: 'Z2xURg==',
    units: 'm',
    estimated_count: 0,
    engine: 'tatva-design-validator-2',
    generated_at: AT,
  }),
};

let exportAnswer: (format: 'dxf' | 'glb') => Promise<unknown>;
const exportCalls = () => mockRequest.mock.calls.filter(([p]) => p.includes('/export'));

beforeEach(() => {
  mockRequest.mockReset();
  mockFiles.clear();
  (Sharing.shareAsync as jest.Mock).mockClear();
  exportAnswer = (format) => Promise.resolve(FILE[format]);
  mockRequest.mockImplementation((path: string) => {
    const m = /\/export\?format=(dxf|glb)$/.exec(path);
    if (m) return exportAnswer(m[1] as 'dxf' | 'glb');
    // The assistant chip: not available here.
    return Promise.reject(new ApiError('NOT_FOUND', 404, 'req-1'));
  });
});

async function openSheet() {
  wrap(<DesignEditor project={project()} onSaved={() => undefined} />);
  goOnline();
  await flush();
  fireEvent.press(screen.getByTestId('design-export'));
  await flush();
}

describe('TB10.3 export sheet', () => {
  it('opens from the tools row with both formats and the viewer line', async () => {
    await openSheet();
    expect(screen.getByTestId('export-sheet')).toBeTruthy();
    expect(screen.getByText(DS.exportDxf)).toBeTruthy();
    // W1.05: the DXF row names the version and millimetres.
    expect(screen.getByText(DS.exportDxfHint)).toBeTruthy();
    expect(screen.getByText(DS.exportGlb)).toBeTruthy();
    expect(screen.getByText(DS.exportLead)).toBeTruthy();
    expect(DS.exportLead).toBe(
      'Opens in free CAD and 3D viewers. Sizes marked est. are estimates.',
    );
    expect(screen.queryByTestId('export-saved-only')).toBeNull();
  });

  it('DXF: asks for dxf, writes the base64 to the cache and shares it as application/dxf', async () => {
    await openSheet();
    let written: { data: string; encoding?: string } | undefined;
    (Sharing.shareAsync as jest.Mock).mockImplementationOnce(() => {
      written = mockFiles.get('our-bedroom.dxf');
      return Promise.resolve();
    });
    fireEvent.press(screen.getByTestId('export-dxf'));
    await flush();
    expect(exportCalls().map(([p]) => p)).toEqual([`/design/projects/${ID}/export?format=dxf`]);
    expect(written).toEqual({ data: 'MApF', encoding: 'base64' });
    expect(Sharing.shareAsync).toHaveBeenCalledWith(
      'file:///cache/our-bedroom.dxf',
      expect.objectContaining({ mimeType: 'application/dxf', dialogTitle: 'our-bedroom.dxf' }),
    );
    // The cache copy is removed after sharing.
    expect(mockFiles.size).toBe(0);
  });

  it('glTF: asks for glb and shares it as model/gltf-binary', async () => {
    await openSheet();
    let written: { data: string; encoding?: string } | undefined;
    (Sharing.shareAsync as jest.Mock).mockImplementationOnce(() => {
      written = mockFiles.get('our-bedroom.glb');
      return Promise.resolve();
    });
    fireEvent.press(screen.getByTestId('export-glb'));
    await flush();
    expect(exportCalls().map(([p]) => p)).toEqual([`/design/projects/${ID}/export?format=glb`]);
    expect(written).toEqual({ data: 'Z2xURg==', encoding: 'base64' });
    expect(Sharing.shareAsync).toHaveBeenCalledWith(
      'file:///cache/our-bedroom.glb',
      expect.objectContaining({ mimeType: 'model/gltf-binary' }),
    );
  });

  it('shows the busy row while the file is made', async () => {
    let resolve: (v: unknown) => void = () => undefined;
    exportAnswer = () => new Promise((r) => (resolve = r));
    await openSheet();
    fireEvent.press(screen.getByTestId('export-dxf'));
    await flush();
    expect(screen.getAllByText(DS.exportPreparing).length).toBeGreaterThan(0);
    expect(screen.getByTestId('export-glb').props.accessibilityState).toMatchObject({
      disabled: true,
    });
    act(() => {
      resolve(FILE.dxf);
    });
    await flush();
    expect(Sharing.shareAsync).toHaveBeenCalledTimes(1);
  });

  it('an API error is a toast and nothing is shared', async () => {
    exportAnswer = () => Promise.reject(new ApiError('INTERNAL_ERROR', 500, 'req-2'));
    await openSheet();
    fireEvent.press(screen.getByTestId('export-glb'));
    await flush();
    expect(screen.getByText(DS.exportFailed)).toBeTruthy();
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
    expect(mockFiles.size).toBe(0);
  });

  it('offline: both rows are off and say why; no call is made', async () => {
    await openSheet();
    goOffline();
    await flush();
    for (const id of ['export-dxf', 'export-glb']) {
      expect(screen.getByTestId(id).props.accessibilityState).toMatchObject({ disabled: true });
      fireEvent.press(screen.getByTestId(id));
    }
    await flush();
    expect(screen.getAllByText(DS.exportOffline)).toHaveLength(2);
    expect(exportCalls()).toHaveLength(0);
  });
});
