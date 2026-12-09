import { Fragment, type ReactNode } from 'react';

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
