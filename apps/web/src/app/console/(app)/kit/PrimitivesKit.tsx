'use client';

import {
  ActionToast,
  ContextMenu,
  IconButton,
  ImageFrame,
  Menu,
  Popover,
  SegmentedControl,
  Sheet,
  Text,
  Tooltip,
  type MenuItemDef,
  type RatioName,
} from '@tatva/ui-web';
import { Icon } from '@tatva/icons/web';
import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import styles from './kit.module.css';

const RATIOS: RatioName[] = ['portrait', 'landscape', 'wide', 'square', 'panorama'];

// A 1 x 1 warm grey PNG: stands in for a decoded thumbhash in the gallery.
const PLACEHOLDER =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/58BAwAI/AL+hc2rNAAAAABJRU5ErkJggg==';

/**
 * G-01 gallery: every new @tatva/ui-web primitive in its states. Real components with real
 * behaviour; nothing here is a dead button (master plan rule 6).
 */
export function PrimitivesKit() {
  const [log, setLog] = useState('Nothing chosen yet.');
  const [view, setView] = useState<'2d' | '3d' | 'list'>('2d');
  const [grid, setGrid] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [toast, setToast] = useState<{ key: number; text: string } | null>(null);
  const items: MenuItemDef[] = [
    {
      id: 'copy',
      label: 'Copy',
      hint: 'Ctrl+C',
      icon: <Icon name="duplicate" size={16} />,
      onSelect: () => setLog('Copy chosen.'),
    },
    { id: 'rename', label: 'Rename', hint: 'F2', onSelect: () => setLog('Rename chosen.') },
    { id: 'archive', label: 'Archive', disabled: true, onSelect: () => setLog('Archive chosen.') },
    {
      id: 'delete',
      label: 'Delete',
      destructive: true,
      separatorBefore: true,
      icon: <Icon name="delete" size={16} />,
      onSelect: () => setLog('Delete chosen.'),
    },
  ];

  return (
    <div className={styles.stack} data-testid="primitives-kit">
      <section className={styles.list} aria-labelledby="kit-buttons">
        <Text role="title-3" as="h2" id="kit-buttons">
          Button: sizes, variants, pressed
        </Text>
        <div className={styles.row}>
          <Button size="sm">Small</Button>
          <Button size="md">Medium</Button>
          <Button size="lg">Large</Button>
          <Button size="xl">Extra large</Button>
        </div>
        <div className={styles.row}>
          <Button variant="secondary">Secondary</Button>
          <Button variant="tertiary">Tertiary</Button>
          <Button variant="destructive">Destructive</Button>
          <Button variant="on-image">On image</Button>
          <Button loading loadingLabel="Publishing">
            Save
          </Button>
          <Button disabled onInactiveClick={() => setLog('Save is not ready: add a name first.')}>
            Save (not ready)
          </Button>
        </div>
      </section>

      <section className={styles.list} aria-labelledby="kit-iconbuttons">
        <Text role="title-3" as="h2" id="kit-iconbuttons">
          IconButton and Tooltip
        </Text>
        <div className={styles.row}>
          <IconButton
            label="Undo"
            shortcut="Ctrl+Z"
            icon={<Icon name="undo" size={20} />}
            onClick={() => setLog('Undo pressed.')}
          />
          <IconButton
            label="Redo"
            size={32}
            icon={<Icon name="redo" size={16} />}
            onClick={() => setLog('Redo pressed.')}
          />
          <IconButton
            label="Copy"
            size={24}
            icon={<Icon name="duplicate" size={16} />}
            onClick={() => setLog('Copy pressed.')}
          />
          <IconButton
            label="Grid"
            variant="outline"
            selected={grid}
            icon={<Icon name="view-grid" size={20} />}
            onClick={() => setGrid((g) => !g)}
          />
          <IconButton
            label="Notifications"
            variant="filled"
            badge={12}
            icon={<Icon name="notifications" size={20} />}
            onClick={() => setLog('Notifications pressed.')}
          />
          <IconButton
            label="More"
            variant="on-image"
            icon={<Icon name="more" size={20} />}
            onClick={() => setLog('More pressed.')}
          />
          <IconButton
            label="Delete"
            disabled
            disabledReason="Choose something to delete first"
            icon={<Icon name="delete" size={20} />}
          />
          <IconButton label="Uploading" loading icon={<Icon name="duplicate" size={20} />} />
          <Tooltip content="Opens the shortcut list" placement="below">
            <Button variant="secondary" size="sm" onClick={() => setLog('Shortcuts pressed.')}>
              Shortcuts
            </Button>
          </Tooltip>
        </div>
      </section>

      <section className={styles.list} aria-labelledby="kit-menus">
        <Text role="title-3" as="h2" id="kit-menus">
          Menu, context menu and popover
        </Text>
        <div className={styles.row}>
          <Menu
            label="Room actions"
            trigger="Room actions"
            items={items}
            triggerClassName={styles.kitTrigger}
          />
          <Popover label="Filter" trigger="Filter" triggerClassName={styles.kitTrigger}>
            <Text role="small">Popover content: a short form or a list.</Text>
            <Button size="sm" variant="secondary" onClick={() => setLog('Filter applied.')}>
              Apply
            </Button>
          </Popover>
          <Button variant="secondary" onClick={() => setSheet(true)}>
            Open side sheet
          </Button>
        </div>
        <ContextMenu label="Plan actions" items={items}>
          <button type="button" className={styles.contextTarget}>
            Right click here, or focus and press Shift+F10
          </button>
        </ContextMenu>
        <Text role="small" tone="secondary">
          <span role="status">{log}</span>
        </Text>
        <Sheet open={sheet} title="Room details" onClose={() => setSheet(false)}>
          <div className={styles.list}>
            <Text role="body">
              A side sheet for inspectors and detail panels. Tab stays inside.
            </Text>
            <Button onClick={() => setSheet(false)}>Done</Button>
          </div>
        </Sheet>
      </section>

      <section className={styles.list} aria-labelledby="kit-segmented">
        <Text role="title-3" as="h2" id="kit-segmented">
          SegmentedControl
        </Text>
        <SegmentedControl
          label="Plan view"
          value={view}
          onChange={setView}
          options={[
            { value: '2d', label: '2D' },
            { value: '3d', label: '3D' },
            { value: 'list', label: 'List' },
          ]}
        />
      </section>

      <section className={styles.list} aria-labelledby="kit-images">
        <Text role="title-3" as="h2" id="kit-images">
          ImageFrame: ratios, focal point, placeholder, missing
        </Text>
        <div className={styles.grid}>
          {RATIOS.map((r) => (
            <ImageFrame
              key={r}
              src="/wall-samples/living-evening-window.jpg"
              alt="Living room with an evening window"
              ratio={r}
              focal={{ x: 0.7, y: 0.4 }}
              caption={`Ratio: ${r}`}
              credit="Photo: Tatva sample"
            />
          ))}
          <ImageFrame
            src={null}
            alt="Image not added yet"
            ratio="landscape"
            placeholder={PLACEHOLDER}
            caption="Placeholder (thumbhash stand-in)"
          />
          <ImageFrame
            src="/wall-samples/does-not-exist.jpg"
            alt="Kitchen render could not load"
            ratio="landscape"
            missingIcon={<Icon name="image-missing" size={20} />}
            caption="Missing image state"
          />
          <ImageFrame
            src="/wall-samples/living-arch-serene.jpg"
            alt="Arched living room"
            ratio="portrait"
            ratioMd="landscape"
            ratioLg="panorama"
            caption="4:5 phone, 3:2 tablet, 21:9 desktop"
          />
        </div>
      </section>

      <section className={styles.list} aria-labelledby="kit-text">
        <Text role="title-3" as="h2" id="kit-text">
          Text roles
        </Text>
        <Text role="eyebrow" as="p">
          Eyebrow
        </Text>
        <Text role="display-l" as="p">
          Display L
        </Text>
        <Text role="pull-quote" as="p">
          A home should feel calm on a Monday morning.
        </Text>
        <Text role="body-lg">Body large for reading text on editorial pages.</Text>
        <Text role="caption" as="p" numeric>
          Caption with figures: 3 200 mm by 4 100 mm
        </Text>
        <Text role="credit" as="p">
          Photo: Tatva sample
        </Text>
      </section>

      <section className={styles.list} aria-labelledby="kit-actiontoast">
        <Text role="title-3" as="h2" id="kit-actiontoast">
          Toast with an action
        </Text>
        <div className={styles.row}>
          <Button
            variant="secondary"
            onClick={() => setToast({ key: Date.now(), text: 'Changed: wall moved.' })}
          >
            Show toast with Undo
          </Button>
        </div>
        <ActionToast
          message={toast?.text ?? null}
          messageKey={toast?.key ?? null}
          actionLabel="Undo"
          onAction={() => setLog('Undo from the toast.')}
          onDone={() => setToast(null)}
        />
      </section>
    </div>
  );
}
