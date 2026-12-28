import { isSystemTag, type ComponentTag } from '../../lib/component-tags';

const byName = new Intl.Collator('en', { sensitivity: 'base', numeric: true });

export function tagsForDisplay<T extends Pick<ComponentTag, 'id' | 'name'>>(tags: readonly T[]) {
  return [...tags].sort(
    (a, b) =>
      Number(isSystemTag(b.id)) - Number(isSystemTag(a.id)) || byName.compare(a.name, b.name),
  );
}
