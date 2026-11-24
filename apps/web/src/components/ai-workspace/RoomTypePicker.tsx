'use client';

/*
 * ARD 07 (prompt 07 E.15 and G): the room types in their fixed order (D-ARD-19, Indian rooms first),
 * from `GET /workspace/room-types` or the same list from contracts when it fails. A compact grid of
 * chips, so Pooja, Balcony and Utility show without scrolling on a 375 px wide phone.
 */

import {
  workspaceRoomTypeList,
  type WorkspaceRoomType,
  type WorkspaceRoomTypeItem,
} from '@tatva/contracts';
import { RadioGroup, type Choice } from './RadioGroup';
import { WS, t, type WsKey } from './workspace-copy';

const has = (k: string): k is WsKey => k in WS;

/** The room types from the public route, else the same fixed list from contracts; Auto first. */
export function roomChoices(items: WorkspaceRoomTypeItem[] | null): Choice<WorkspaceRoomType>[] {
  const list = (items && items.length ? items : workspaceRoomTypeList().items)
    .slice()
    .sort((a, b) => a.order - b.order);
  const rest = list
    .filter((i) => i.value !== 'auto')
    .map((i) => {
      const key = `ws.room.${i.value}`;
      return { value: i.value, label: has(key) ? t(key) : i.label };
    });
  return [{ value: 'auto', label: t('ws.settings.auto') }, ...rest];
}

export function RoomTypePicker({
  items,
  value,
  onChange,
  disabled,
  describedBy,
}: {
  items: WorkspaceRoomTypeItem[] | null;
  value: WorkspaceRoomType;
  onChange: (v: WorkspaceRoomType) => void;
  disabled: boolean;
  describedBy?: string;
}) {
  return (
    <RadioGroup
      label={t('ws.room.title')}
      kind="compact"
      choices={roomChoices(items)}
      value={value}
      onChange={onChange}
      disabled={disabled}
      describedBy={describedBy}
    />
  );
}
