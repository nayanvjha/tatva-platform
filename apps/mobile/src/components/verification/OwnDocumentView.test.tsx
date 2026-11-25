import { render, screen, waitFor } from '@testing-library/react-native';
import { Image } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { clearPrivateLinks } from '@/lib/private-link';
import { fetchPrivateLink } from '@/lib/private-link-fetch';
import { OwnDocumentView } from './OwnDocumentView';

// LIVE-03: a restored document photo opens from its signed link, with no Authorization header and
// no redirect. Ids are TEST FIXTURES.
const mocked = fetchPrivateLink as jest.MockedFunction<typeof fetchPrivateLink>;
const FILE = '22222222-2222-4222-8222-222222222222';
const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const wrap = (ui: React.ReactElement) =>
  render(<SafeAreaProvider initialMetrics={metrics}>{ui}</SafeAreaProvider>);

beforeEach(() => {
  clearPrivateLinks();
  mocked.mockClear();
});

describe('OwnDocumentView', () => {
  it('shows a restored photo from its signed link with no header', async () => {
    wrap(<OwnDocumentView visible title="Photo ID" photo={{ fileId: FILE }} onClose={() => {}} />);
    await waitFor(() => expect(screen.UNSAFE_queryByType(Image)).not.toBeNull());
    const source = screen.UNSAFE_getByType(Image).props.source as Record<string, unknown>;
    expect(source).toEqual({ uri: `https://storage.test/files/${FILE}/display.jpg` });
    expect(mocked).toHaveBeenCalledWith(FILE, 'display');
  });

  it('asks for no link while closed', () => {
    wrap(
      <OwnDocumentView
        visible={false}
        title="Photo ID"
        photo={{ fileId: FILE }}
        onClose={() => {}}
      />,
    );
    expect(mocked).not.toHaveBeenCalled();
  });

  it('shows the outline when the link is refused', async () => {
    mocked.mockRejectedValueOnce(new Error('NOT_FOUND'));
    wrap(<OwnDocumentView visible title="Photo ID" photo={{ fileId: FILE }} onClose={() => {}} />);
    await waitFor(() => expect(mocked).toHaveBeenCalled());
    await waitFor(() => expect(screen.UNSAFE_queryByType(Image)).toBeNull());
  });

  it('shows a photo still on the phone from its local copy', () => {
    wrap(
      <OwnDocumentView
        visible
        title="Photo ID"
        photo={{ uri: 'file:///doc.jpg' }}
        onClose={() => {}}
      />,
    );
    expect(screen.UNSAFE_getByType(Image).props.source).toEqual({ uri: 'file:///doc.jpg' });
    expect(mocked).not.toHaveBeenCalled();
  });
});
