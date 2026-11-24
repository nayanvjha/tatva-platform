/*
 * ARD 07 (prompt 07 E.15, D-ARD-19): the room type list on the phone, in the fixed
 * `WorkspaceRoomType` order with Auto first. Wrapping chips, never a horizontal scroller, so every
 * room (pooja, balcony and utility included) is on the first screen of a 375 pt wide phone.
 */

import {
  WorkspaceRoomType,
  type WorkspaceRoomTypeItem,
  type WorkspaceSettings,
} from '@tatva/contracts';
import { WS, t, type WsKey } from './workspace-copy';
import { WsChips, WsText, type ChipOption } from './ws-kit';

const AUTO = 'auto';
const ORDER = WorkspaceRoomType.options;
const has = (k: string): k is WsKey => k in WS;

/**
 * The room types in the contracts order (the route's `order` cannot move them), Auto first. Labels
 * are the `ws.room.*` copy, else the route's label.
 */
export function roomChoices(items: readonly WorkspaceRoomTypeItem[]): ChipOption<string>[] {
  const rest = items
    .filter((i) => i.value !== AUTO)
    .slice()
    .sort((a, b) => ORDER.indexOf(a.value) - ORDER.indexOf(b.value))
    .map((i) => {
      const key = `ws.room.${i.value}`;
      return { value: String(i.value), label: has(key) ? t(key) : i.label };
    });
  return [{ value: AUTO, label: t('ws.settings.auto') }, ...rest];
}

export function RoomTypePicker({
  roomTypes,
  value,
  onChange,
  disabled,
}: {
  roomTypes: readonly WorkspaceRoomTypeItem[];
  value: WorkspaceSettings['room_type'];
  onChange: (v: WorkspaceSettings['room_type']) => void;
  disabled: boolean;
}) {
  const current = value ?? AUTO;
  return (
    <>
      <WsChips
        testID="ws-room"
        label={t('ws.room.title')}
        options={roomChoices(roomTypes)}
        value={current}
        onChange={(v) => onChange(v as WorkspaceSettings['room_type'])}
        disabled={disabled}
      />
      {current === AUTO ? (
        <WsText variant="small" tone="secondary">
          {t('ws.room.auto_help')}
        </WsText>
      ) : null}
    </>
  );
}
