import { Fragment, type KeyboardEvent, type ReactNode } from 'react';

/** Navigation stays on the current level, even when a submenu is already open. */
export function moveMenuFocus(event: KeyboardEvent<HTMLDivElement>) {
  const { key, currentTarget } = event;
  if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key)) return;
  const rows = Array.from(
    currentTarget.querySelectorAll<HTMLButtonElement>(':scope > button:not(:disabled)'),
  );
  if (!rows.length) return;
  event.preventDefault();
  const index = rows.indexOf(event.target as HTMLButtonElement);
  if (key === 'Home') rows[0].focus();
  else if (key === 'End') rows[rows.length - 1].focus();
  else if (index < 0) rows.find((row) => row.getAttribute('aria-checked') === 'true')?.focus();
  else rows[(index + (key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length].focus();
}

export default function ContextMenuGroups<Item extends { group: string }>({
  items,
  renderItem,
}: {
  items: readonly Item[];
  renderItem: (item: Item) => ReactNode;
}) {
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    const group = groups.get(item.group);
    if (group) group.push(item);
    else groups.set(item.group, [item]);
  }
  return Array.from(groups, ([id, group], index) => (
    <Fragment key={id}>
      {index > 0 && <hr className="context-menu-separator" />}
      {group.map(renderItem)}
    </Fragment>
  ));
}
