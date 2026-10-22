import { fireEvent, render, screen } from '@testing-library/react-native';
import { Image, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { size } from '@/theme';
import { AreaPill } from './discovery/AreaPill';
import { AreaSheet } from './discovery/AreaSheet';
import { ContactBar } from './discovery/ContactBar';
import { firstName, monogram, repliesIn, shortList } from './discovery/copy';
import {
  DiscoveryKit,
  KIT_AREAS,
  KIT_CARD,
  KIT_CHECKS,
  KIT_TRADES,
} from './discovery/DiscoveryKit';
import { FactsSheet } from './discovery/FactsSheet';
import { FilterSheet, NO_FILTERS, type FilterCount, type Filters } from './discovery/FilterSheet';
import { OrderingSheet } from './discovery/OrderingSheet';
import { PairToggle } from './discovery/PairToggle';
import { ProfessionalCard } from './discovery/ProfessionalCard';
import { TradeMarks } from './discovery/TradeMarks';
import { VerificationRow } from './discovery/VerificationRow';

jest.mock('expo-router', () => ({
  router: { back: jest.fn(), canGoBack: jest.fn(() => true), replace: jest.fn() },
}));
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: jest.fn(() => ({ width: 390, height: 844, scale: 3, fontScale: 1 })),
}));

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const wrap = (ui: React.ReactElement) =>
  render(<SafeAreaProvider initialMetrics={metrics}>{ui}</SafeAreaProvider>);
const flat = (style: unknown) => {
  const s =
    typeof style === 'function' ? (style as (x: object) => unknown)({ pressed: false }) : style;
  return StyleSheet.flatten(s as never) as Record<string, unknown>;
};
const noop = () => undefined;

/** Every target is at least 44 high: from its own height or a Button's slop. */
function expectTarget(el: { props: Record<string, unknown> }) {
  const s = flat(el.props.style);
  const slop = typeof el.props.hitSlop === 'number' ? el.props.hitSlop : 0;
  const h = Number(s.minHeight ?? s.height ?? 0) + slop * 2;
  expect(h).toBeGreaterThanOrEqual(size.target);
}

describe('discovery copy helpers', () => {
  it('builds the trade marks, first names, short lists and reply times', () => {
    expect(monogram('Interior Designer')).toBe('ID');
    expect(monogram('Carpenter')).toBe('Ca');
    expect(monogram('Civil/Site')).toBe('CS');
    expect(firstName('Sharma Interiors')).toBe('Sharma');
    expect(shortList(['A', 'B', 'C', 'D'])).toBe('A, B +2');
    expect(shortList(['A'])).toBe('A');
    expect(repliesIn(null)).toBeNull();
    expect(repliesIn(30)).toBe('Usually replies in 1 minute');
    expect(repliesIn(3 * 3600)).toBe('Usually replies in 3 hours');
    expect(repliesIn(2 * 86400)).toBe('Usually replies in 2 days');
  });
});

describe('ProfessionalCard (kit k-procard)', () => {
  it('is one link named for the professional, with no price, phone or rating', () => {
    const onPress = jest.fn();
    render(<ProfessionalCard card={KIT_CARD} onPress={onPress} />);
    const card = screen.getByRole('link', {
      name: 'Sharma Interiors, Interior Designer, verified',
    });
    fireEvent.press(card);
    expect(onPress).toHaveBeenCalled();
    expect(screen.getByText('Interior Designer, Carpenter')).toBeTruthy();
    expect(screen.getByText('DLF Phase 2, Sector 43 +1')).toBeTruthy();
    expect(screen.getByText('8 years')).toBeTruthy();
    expect(screen.getByText('Usually replies in 3 hours')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    for (const t of [/₹/, /rating/i, /featured/i, /\+91/]) expect(screen.queryByText(t)).toBeNull();
  });

  it('says one year in the singular', () => {
    render(<ProfessionalCard card={{ ...KIT_CARD, years_experience: 1 }} />);
    expect(screen.getByText('1 year')).toBeTruthy();
  });

  it('shows the trade monogram without a cover, and hides unknown years and reply time', () => {
    render(
      <ProfessionalCard
        card={{ ...KIT_CARD, years_experience: null, first_reply_median_s: null }}
      />,
    );
    expect(screen.getByText('ID')).toBeTruthy();
    expect(screen.queryByText(/years/)).toBeNull();
    expect(screen.queryByText(/Usually replies/)).toBeNull();
  });

  it('falls back to the monogram when the cover fails', () => {
    const card = {
      ...KIT_CARD,
      cover: {
        file_id: '00000000-0000-4000-8000-000000000077',
        url: 'https://x.test/a.jpg',
        width: 800,
        height: 600,
        alt: 'Work',
      },
    };
    const { UNSAFE_getByType } = render(<ProfessionalCard card={card} />);
    fireEvent(UNSAFE_getByType(Image), 'error');
    expect(screen.getByText('ID')).toBeTruthy();
  });
});

describe('TradeMarks (H-30)', () => {
  it('shows eight, expands and folds, and toggles one trade at a time', () => {
    const onSelect = jest.fn();
    const { rerender } = render(
      <TradeMarks trades={KIT_TRADES} selectedId={null} onSelect={onSelect} />,
    );
    expect(screen.queryByRole('button', { name: 'Lighting' })).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Show all trades' }));
    expect(screen.getByRole('button', { name: 'Lighting' })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Show fewer trades' }));
    expect(screen.queryByRole('button', { name: 'Lighting' })).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Carpenter' }));
    expect(onSelect).toHaveBeenLastCalledWith(KIT_TRADES[2]!.id);
    rerender(<TradeMarks trades={KIT_TRADES} selectedId={KIT_TRADES[2]!.id} onSelect={onSelect} />);
    const on = screen.getByRole('button', { name: 'Carpenter' });
    expect(on.props.accessibilityState).toMatchObject({ selected: true });
    fireEvent.press(on);
    expect(onSelect).toHaveBeenLastCalledWith(null);
    expectTarget(on);
  });

  it('has no expander for eight or fewer', () => {
    render(<TradeMarks trades={KIT_TRADES.slice(0, 8)} selectedId={null} onSelect={noop} />);
    expect(screen.queryByRole('button', { name: 'Show all trades' })).toBeNull();
  });
});

describe('AreaPill and AreaSheet', () => {
  it('names the area and is a 44 target', () => {
    render(<AreaPill name={null} onPress={noop} />);
    const pill = screen.getByRole('button', { name: 'Area: Anywhere in Gurugram. Change area' });
    expectTarget(pill);
  });

  it('chooses an area and closes, filters on the phone, and says when nothing matches', () => {
    const onChoose = jest.fn();
    const onClose = jest.fn();
    wrap(
      <AreaSheet
        visible
        onClose={onClose}
        areas={KIT_AREAS}
        selectedId={KIT_AREAS[0]!.id}
        onChoose={onChoose}
        noSavedArea
      />,
    );
    expect(screen.getByText('Choose an area')).toBeTruthy();
    expect(
      screen.getByText('This changes what you see now. To set your home area, go to Account.'),
    ).toBeTruthy();
    expect(
      screen.getByRole('radio', { name: 'DLF Phase 1' }).props.accessibilityState,
    ).toMatchObject({ checked: true });
    fireEvent.press(screen.getByRole('radio', { name: 'Sector 45' }));
    expect(onChoose).toHaveBeenCalledWith(KIT_AREAS[7]);
    expect(onClose).toHaveBeenCalled();
    fireEvent.press(screen.getByRole('radio', { name: 'Anywhere in Gurugram' }));
    expect(onChoose).toHaveBeenLastCalledWith(null);
    fireEvent.changeText(screen.getByLabelText('Search areas'), 'sector 4');
    expect(screen.queryByRole('radio', { name: 'DLF Phase 1' })).toBeNull();
    expect(screen.getByRole('radio', { name: 'Sector 49' })).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Search areas'), 'Noida');
    expect(screen.getByText("No Gurugram area matches 'Noida'.")).toBeTruthy();
    expect(screen.getByText('Check the spelling.')).toBeTruthy();
  });

  it('shows loading and a retry when the list failed', () => {
    const onRetry = jest.fn();
    const { rerender } = wrap(
      <AreaSheet
        visible
        onClose={noop}
        areas={[]}
        selectedId={null}
        onChoose={noop}
        state="loading"
      />,
    );
    expect(screen.getByLabelText('Loading areas')).toBeTruthy();
    rerender(
      <SafeAreaProvider initialMetrics={metrics}>
        <AreaSheet
          visible
          onClose={noop}
          areas={[]}
          selectedId={null}
          onChoose={noop}
          state="failed"
          onRetry={onRetry}
        />
      </SafeAreaProvider>,
    );
    expect(screen.getByText("We couldn't load the list of areas.")).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalled();
  });
});

describe('OrderingSheet', () => {
  it('reads the server text line by line, and never invents one', () => {
    const { rerender } = wrap(
      <OrderingSheet visible onClose={noop} text={'One rule.\nNo one pays to appear higher.'} />,
    );
    expect(screen.getByText('How results are ordered')).toBeTruthy();
    expect(flat(screen.getByText('No one pays to appear higher.').props.style)).toMatchObject({
      fontWeight: '500',
    });
    rerender(
      <SafeAreaProvider initialMetrics={metrics}>
        <OrderingSheet visible onClose={noop} text={null} />
      </SafeAreaProvider>,
    );
    expect(
      screen.getByText("We couldn't load this explanation. Close this and try again."),
    ).toBeTruthy();
    // The scrim and the footer button are both named Close.
    expect(screen.getAllByRole('button', { name: 'Close' })).toHaveLength(2);
  });
});

describe('FilterSheet (H-31)', () => {
  function sheet(count: FilterCount, draft: Filters = NO_FILTERS, onChange = jest.fn()) {
    wrap(
      <FilterSheet
        visible
        onClose={noop}
        trades={KIT_TRADES}
        areas={KIT_AREAS}
        draft={draft}
        onChange={onChange}
        count={count}
        onApply={noop}
      />,
    );
    return onChange;
  }

  it('says the live count and each count state', () => {
    sheet({ state: 'ready', total: 24 });
    expect(screen.getByRole('button', { name: 'Show 24 professionals' })).toBeTruthy();
  });
  it.each([
    [{ state: 'ready', total: 1 } as const, 'Show 1 professional', false],
    [{ state: 'ready', total: 0 } as const, 'No matches', true],
    [{ state: 'counting' } as const, 'Show professionals', true],
    [{ state: 'failed' } as const, 'Show results', false],
    [{ state: 'offline' } as const, 'Show professionals', true],
  ])('%o: %s', (count, label, disabled) => {
    sheet(count);
    const b = screen.getByRole('button', { name: label });
    expect(b.props).toMatchObject({ accessibilityState: { disabled } });
    if (count.state === 'offline')
      expect(screen.getByText('Search needs a connection.')).toBeTruthy();
  });

  it('picks one trade, toggles areas, and sets experience', () => {
    const onChange = sheet({ state: 'ready', total: 3 });
    fireEvent.press(screen.getByRole('radio', { name: 'Carpenter' }));
    expect(onChange).toHaveBeenLastCalledWith({ ...NO_FILTERS, categoryId: KIT_TRADES[2]!.id });
    fireEvent.press(screen.getByRole('button', { name: 'DLF Phase 2' }));
    expect(onChange).toHaveBeenLastCalledWith({ ...NO_FILTERS, localityIds: [KIT_AREAS[1]!.id] });
    fireEvent.press(screen.getByRole('radio', { name: '5+ years' }));
    expect(onChange).toHaveBeenLastCalledWith({ ...NO_FILTERS, minYears: 5 });
    expect(screen.getByRole('button', { name: 'Clear all' }).props).toMatchObject({
      accessibilityState: { disabled: true },
    });
  });

  it('stops at five areas with the caption in the warning tone, and shows all areas with search', () => {
    const five = KIT_AREAS.slice(0, 5).map((a) => a.id);
    const onChange = sheet({ state: 'ready', total: 3 }, { ...NO_FILTERS, localityIds: five });
    fireEvent.press(screen.getByRole('button', { name: 'Golf Course Road' }));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole('button', { name: 'Show all areas' }));
    expect(screen.getByLabelText('Search areas')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sector 50' })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Anywhere in Gurugram' }));
    expect(onChange).toHaveBeenLastCalledWith({ ...NO_FILTERS, localityIds: [] });
    fireEvent.press(screen.getByRole('button', { name: 'Clear all' }));
    expect(onChange).toHaveBeenLastCalledWith(NO_FILTERS);
  });
});

describe('ContactBar (H-32)', () => {
  it('says Tatva never shares numbers and offers one message button', () => {
    const onMessage = jest.fn();
    wrap(<ContactBar firstName="Sharma" onMessage={onMessage} />);
    expect(
      screen.getByText('Tatva never shares phone numbers. Message Sharma here to start.'),
    ).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Message Sharma' }));
    expect(onMessage).toHaveBeenCalled();
  });
  it('is disabled with the reason offline and restricted, and hidden on your own profile', () => {
    const { rerender } = wrap(<ContactBar firstName="Sharma" state="offline" onMessage={noop} />);
    expect(screen.getByRole('button', { name: 'Message Sharma' }).props.accessibilityHint).toBe(
      'Connect to contact Sharma.',
    );
    rerender(
      <SafeAreaProvider initialMetrics={metrics}>
        <ContactBar firstName="Sharma" state="restricted" onMessage={noop} />
      </SafeAreaProvider>,
    );
    expect(screen.getByRole('button', { name: 'Message Sharma' }).props).toMatchObject({
      accessibilityState: { disabled: true },
    });
    rerender(
      <SafeAreaProvider initialMetrics={metrics}>
        <ContactBar firstName="Sharma" state="own" onMessage={noop} />
      </SafeAreaProvider>,
    );
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('PairToggle (H-34)', () => {
  it('is two tabs, 44 high each', () => {
    const onChange = jest.fn();
    render(<PairToggle value="after" onChange={onChange} />);
    const before = screen.getByRole('tab', { name: 'Before' });
    expect(screen.getByRole('tab', { name: 'After' }).props.accessibilityState).toMatchObject({
      selected: true,
    });
    fireEvent.press(before);
    expect(onChange).toHaveBeenCalledWith('before');
    expectTarget(before);
  });
});

describe('VerificationRow and FactsSheet (H-32, H-33)', () => {
  it('reads the verified line and opens the facts', () => {
    const onPress = jest.fn();
    render(
      <VerificationRow checks={KIT_CHECKS} verifiedAt={KIT_CARD.verified_at} onPress={onPress} />,
    );
    const row = screen.getByRole('button', { name: 'Verified by Tatva. See what was checked' });
    expect(
      screen.getByText('Verified by Tatva: identity and business checked, Aug 2026'),
    ).toBeTruthy();
    fireEvent.press(row);
    expect(onPress).toHaveBeenCalled();
    expectTarget(row);
  });

  it('lists each check with its date, the limits and the links, and never a number', () => {
    const onOrdering = jest.fn();
    wrap(
      <FactsSheet
        visible
        onClose={noop}
        firstName="Sharma"
        checks={KIT_CHECKS}
        verifiedAt={KIT_CARD.verified_at}
        verifiedMonth="Aug 2026"
        onOrdering={onOrdering}
        onHowItWorks={noop}
      />,
    );
    expect(screen.getByText('What Tatva checked')).toBeTruthy();
    expect(
      screen.getByText(
        "Our team checked these before Sharma's profile appeared on Tatva. Verified Aug 2026.",
      ),
    ).toBeTruthy();
    expect(screen.getByText('Government photo ID')).toBeTruthy();
    expect(screen.getByText('Business proof (GST certificate)')).toBeTruthy();
    expect(screen.getByText('Two references')).toBeTruthy();
    expect(screen.getAllByText('Checked on Wed 12 Aug 2026')).toHaveLength(2);
    expect(screen.getByText('Checked Aug 2026')).toBeTruthy();
    expect(screen.getByText("What verification doesn't mean")).toBeTruthy();
    expect(screen.getByText('Verification is not a guarantee of work quality.')).toBeTruthy();
    expect(
      screen.getByText('Everyone you see on Tatva is verified. No one pays to appear higher.'),
    ).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'How results are ordered' }));
    expect(onOrdering).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'How verification works' })).toBeTruthy();
    expect(screen.queryByText(/06ABCDE|GSTIN|\d{6,}/)).toBeNull();
  });

  it('shows the loading rows and the failed state', () => {
    const { rerender } = wrap(
      <FactsSheet
        visible
        onClose={noop}
        firstName="Sharma"
        checks={[]}
        verifiedAt={null}
        verifiedMonth="Aug 2026"
        state="loading"
        onOrdering={noop}
        onHowItWorks={noop}
      />,
    );
    expect(screen.getByLabelText('Loading what was checked')).toBeTruthy();
    rerender(
      <SafeAreaProvider initialMetrics={metrics}>
        <FactsSheet
          visible
          onClose={noop}
          firstName="Sharma"
          checks={[]}
          verifiedAt={null}
          verifiedMonth="Aug 2026"
          state="failed"
          onOrdering={noop}
          onHowItWorks={noop}
        />
      </SafeAreaProvider>,
    );
    expect(
      screen.getByText("We couldn't load what was checked. Close this and try again."),
    ).toBeTruthy();
  });
});

describe('DiscoveryKit gallery', () => {
  it('renders every part', () => {
    wrap(<DiscoveryKit toast={noop} />);
    expect(screen.getByText('Discovery (P8)')).toBeTruthy();
    expect(screen.getAllByRole('link').length).toBeGreaterThanOrEqual(3);
    expect(screen.getAllByRole('tab')).toHaveLength(2);
  });
});
