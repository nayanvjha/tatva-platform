import { act, useState, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Button } from '../ui/Button';
import { buttonClass } from '../ui/button-class';
import { ActionToast } from './ActionToast';
import { IconButton } from './IconButton';
import { focalPosition, ImageFrame } from './ImageFrame';
import { ContextMenu, Menu, type MenuItemDef } from './Menu';
import { SegmentedControl } from './SegmentedControl';
import { Sheet } from './Sheet';
import { Text } from './Text';
import { Tooltip, TOOLTIP_DELAY_MS } from './Tooltip';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
  vi.useRealTimers();
});

const render = (ui: ReactElement) => act(() => root.render(ui));
const key = (el: Element | null, k: string, init: KeyboardEventInit = {}) =>
  act(() => {
    el!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...init }));
  });
const click = (el: Element | null) =>
  act(() => {
    (el as HTMLElement).click();
  });
const active = () => document.activeElement as HTMLElement | null;

const items = (log: string[]): MenuItemDef[] => [
  { id: 'copy', label: 'Copy', onSelect: () => log.push('copy'), hint: 'Ctrl+C' },
  { id: 'cut', label: 'Cut', onSelect: () => log.push('cut') },
  { id: 'paste', label: 'Paste', onSelect: () => log.push('paste') },
  { id: 'delete', label: 'Delete', onSelect: () => log.push('delete'), destructive: true },
];

describe('Button (G-01 additions)', () => {
  it('has a pressed state class, the phone sizes and the on-image variant', () => {
    const html = renderToStaticMarkup(
      <Button variant="on-image" size="xl">
        Save
      </Button>,
    );
    expect(buttonClass('primary', 'md')).toMatch(/pressable/);
    expect(html).toMatch(/pressable/);
    expect(html).toMatch(/onImage/);
    expect(html).toMatch(/_xl_/);
    expect(buttonClass('secondary', 'lg')).toMatch(/_lg_/);
  });
});

describe('IconButton', () => {
  it('requires a label', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => renderToStaticMarkup(<IconButton label="" icon={<svg />} />)).toThrow(/label/);
    spy.mockRestore();
  });

  it('uses the label as its name, reports selected and the badge, and has three sizes', () => {
    render(
      <>
        <IconButton label="Notifications" icon={<svg />} badge={120} badgeCap={99} size={32} />
        <IconButton label="Grid" icon={<svg />} selected size={24} tooltip={false} />
      </>,
    );
    const [bell, grid] = [...host.querySelectorAll('button')];
    expect(bell!.getAttribute('aria-label')).toBe('Notifications, 99+');
    expect(bell!.dataset.size).toBe('32');
    expect(grid!.getAttribute('aria-pressed')).toBe('true');
    expect(grid!.dataset.size).toBe('24');
  });

  it('keeps a disabled button focusable with its reason, and ignores presses', () => {
    const onClick = vi.fn();
    render(
      <IconButton
        label="Delete"
        icon={<svg />}
        disabled
        disabledReason="Nothing chosen"
        onClick={onClick}
      />,
    );
    const b = host.querySelector('button')!;
    click(b);
    expect(onClick).not.toHaveBeenCalled();
    expect(b.getAttribute('aria-disabled')).toBe('true');
    const reason = document.getElementById(b.getAttribute('aria-describedby')!);
    expect(reason?.textContent).toBe('Nothing chosen');
  });
});

describe('Tooltip', () => {
  it('shows at once on focus, hides on Escape, and after the delay on hover', () => {
    vi.useFakeTimers();
    render(
      <Tooltip content="Undo" shortcut="Ctrl+Z" isName>
        <button type="button" aria-label="Undo">
          U
        </button>
      </Tooltip>,
    );
    const tip = host.querySelector('[role="tooltip"]') as HTMLElement;
    const b = host.querySelector('button')!;
    expect(tip.hidden).toBe(true);
    act(() => b.focus());
    expect(tip.hidden).toBe(false);
    // The name is already the label: only the shortcut is linked as a description.
    expect(document.getElementById(b.getAttribute('aria-describedby')!)?.textContent).toBe(
      'Ctrl+Z',
    );
    key(b, 'Escape');
    expect(tip.hidden).toBe(true);
    act(() => b.blur());
    act(() => {
      // jsdom has no PointerEvent; React builds pointerenter from a bubbling pointerover.
      b.dispatchEvent(new MouseEvent('pointerover', { bubbles: true, relatedTarget: null }));
    });
    act(() => {
      vi.advanceTimersByTime(TOOLTIP_DELAY_MS + 1);
    });
    expect(tip.hidden).toBe(false);
  });

  it('renders text, never HTML', () => {
    const html = renderToStaticMarkup(
      <Tooltip content="<b>x</b>">
        <button type="button">x</button>
      </Tooltip>,
    );
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
  });
});

describe('Menu', () => {
  it('opens from its button; arrows, Home, End and type-ahead move; Escape returns focus', () => {
    const log: string[] = [];
    render(<Menu label="Edit" trigger="Edit" items={items(log)} />);
    const trigger = host.querySelector('button')!;
    act(() => trigger.focus());
    click(trigger);
    const menu = document.querySelector('[role="menu"]')!;
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(active()?.dataset.menu).toBe('copy');
    key(menu, 'ArrowDown');
    expect(active()?.dataset.menu).toBe('cut');
    key(menu, 'End');
    expect(active()?.dataset.menu).toBe('delete');
    key(menu, 'ArrowDown');
    expect(active()?.dataset.menu).toBe('copy');
    key(menu, 'Home');
    key(menu, 'ArrowUp');
    expect(active()?.dataset.menu).toBe('delete');
    key(menu, 'p');
    expect(active()?.dataset.menu).toBe('paste');
    key(menu, 'c');
    expect(active()?.dataset.menu).toBe('copy');
    key(menu, 'Escape');
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(active()).toBe(trigger);
  });

  it('picks an item, closes, and runs it', () => {
    const log: string[] = [];
    render(<Menu label="Edit" trigger="Edit" items={items(log)} />);
    click(host.querySelector('button'));
    click(document.querySelector('[data-menu="cut"]'));
    expect(log).toEqual(['cut']);
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });
});

describe('ContextMenu', () => {
  it('opens on Shift+F10 and on right click, but not inside a text field', () => {
    const log: string[] = [];
    render(
      <ContextMenu label="Plan" items={items(log)}>
        <button type="button">Room</button>
        <input aria-label="Name" />
      </ContextMenu>,
    );
    const room = host.querySelector('button')!;
    act(() => room.focus());
    key(room, 'F10', { shiftKey: true });
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
    key(document.querySelector('[role="menu"]'), 'Escape');
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(active()).toBe(room);

    const input = host.querySelector('input')!;
    const native = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    act(() => {
      input.dispatchEvent(native);
    });
    expect(native.defaultPrevented).toBe(false);
    expect(document.querySelector('[role="menu"]')).toBeNull();

    act(() => {
      room.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX: 10,
          clientY: 20,
        }),
      );
    });
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
  });
});

describe('Sheet', () => {
  function Harness() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          Open details
        </button>
        <Sheet open={open} title="Details" onClose={() => setOpen(false)}>
          <input aria-label="Width" />
          <button type="button">Apply</button>
        </Sheet>
      </>
    );
  }

  it('moves focus in, traps Tab, closes on Escape and returns focus', () => {
    render(<Harness />);
    const opener = host.querySelector('button')!;
    act(() => opener.focus());
    click(opener);
    const sheet = document.querySelector('[role="dialog"]')!;
    expect(sheet.getAttribute('aria-modal')).toBe('true');
    expect(active()?.textContent).toBe('Close');
    const apply = [...sheet.querySelectorAll('button')].find((b) => b.textContent === 'Apply')!;
    act(() => apply.focus());
    key(apply, 'Tab');
    expect(active()?.textContent).toBe('Close');
    key(active(), 'Tab', { shiftKey: true });
    expect(active()).toBe(apply);
    key(apply, 'Escape');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(active()).toBe(opener);
  });
});

describe('ImageFrame', () => {
  it('maps the focal point to object-position and reserves the ratio', () => {
    expect(focalPosition({ x: 0.25, y: 1.4 })).toBe('25% 100%');
    expect(focalPosition()).toBe('50% 50%');
    render(
      <ImageFrame
        src="/a.jpg"
        alt="Living room"
        ratio="portrait"
        ratioLg="panorama"
        focal={{ x: 0.3, y: 0.6 }}
      />,
    );
    const img = host.querySelector('img')!;
    expect(img.style.objectPosition).toBe('30% 60%');
    expect(host.querySelector('figure')!.dataset.ratio).toBe('portrait');
    expect(host.querySelector('[data-placeholder]')!.className).toMatch(/portrait/);
    expect(host.querySelector('[data-placeholder]')!.className).toMatch(/lgPanorama/);
    expect(host.querySelector('[aria-busy], [role="progressbar"]')).toBeNull();
  });

  it('shows the thumbhash placeholder, or bg-sunken when there is none', () => {
    render(
      <ImageFrame src="/a.jpg" alt="" ratio="square" placeholder="data:image/png;base64,AAAA" />,
    );
    const box = host.querySelector('[data-placeholder]') as HTMLElement;
    expect(box.dataset.placeholder).toBe('thumbhash');
    expect(box.style.backgroundImage).toContain('data:image/png');
    render(<ImageFrame src="/a.jpg" alt="" ratio="square" />);
    expect((host.querySelector('[data-placeholder]') as HTMLElement).dataset.placeholder).toBe(
      'sunken',
    );
  });

  it('shows the missing state with the alt text as caption when the image fails', () => {
    render(
      <ImageFrame
        src="/broken.jpg"
        alt="Kitchen render"
        ratio="landscape"
        caption="Kitchen"
        credit="Render: Tatva AI"
      />,
    );
    act(() => {
      host.querySelector('img')!.dispatchEvent(new Event('error'));
    });
    const missing = host.querySelector('[data-state="missing"]')!;
    expect(missing.textContent).toBe('Kitchen render');
    expect(host.querySelector('figcaption')!.textContent).toBe('KitchenRender: Tatva AI');
  });
});

describe('SegmentedControl', () => {
  it('is a radio group with one tab stop; arrows, Home and End choose', () => {
    function Harness() {
      const [v, setV] = useState<'2d' | '3d' | 'list'>('2d');
      return (
        <SegmentedControl
          label="View"
          value={v}
          onChange={setV}
          options={[
            { value: '2d', label: '2D' },
            { value: '3d', label: '3D' },
            { value: 'list', label: 'List' },
          ]}
        />
      );
    }
    render(<Harness />);
    const radios = [...host.querySelectorAll('[role="radio"]')] as HTMLElement[];
    expect(radios.map((r) => r.tabIndex)).toEqual([0, -1, -1]);
    key(radios[0]!, 'ArrowRight');
    expect(radios[1]!.getAttribute('aria-checked')).toBe('true');
    key(radios[1]!, 'End');
    expect(radios[2]!.getAttribute('aria-checked')).toBe('true');
    key(radios[2]!, 'ArrowRight');
    expect(radios[0]!.getAttribute('aria-checked')).toBe('true');
  });
});

describe('Text and ActionToast', () => {
  it('Text sets the role class and a sensible element', () => {
    const html = renderToStaticMarkup(
      <>
        <Text role="display-xl">Homes</Text>
        <Text role="credit">Photo: A. Rao</Text>
        <Text role="caption" numeric>
          3 200 mm
        </Text>
      </>,
    );
    expect(html).toMatch(/<h1[^>]*data-role="display-xl"/);
    expect(html).toMatch(/<span[^>]*data-role="credit"/);
    expect(html).toMatch(/numeric/);
  });

  it('ActionToast waits while focused and runs its action once', () => {
    vi.useFakeTimers();
    const onAction = vi.fn();
    const onDone = vi.fn();
    render(
      <ActionToast
        message="Changed: wall."
        messageKey={1}
        actionLabel="Undo"
        onAction={onAction}
        onDone={onDone}
      />,
    );
    const undo = host.querySelector('button')!;
    act(() => undo.focus());
    act(() => {
      vi.advanceTimersByTime(9000);
    });
    expect(onDone).not.toHaveBeenCalled();
    click(undo);
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[role="status"]')!.textContent).toContain('Changed: wall.');
  });
});
