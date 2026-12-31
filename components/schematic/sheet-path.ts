import type { SheetPage } from '@/lib/schematic/hierarchy';

export function schematicPagePath(pages: readonly SheetPage[], id: string) {
  const path: SheetPage[] = [];
  let page = pages.find(({ circuit }) => circuit.id === id);
  while (page) {
    path.unshift(page);
    const parentId: string | undefined = page.parentId;
    page = pages.find(({ circuit }) => circuit.id === parentId);
  }
  return path;
}

export function schematicPageLabel(pages: readonly SheetPage[], page: SheetPage) {
  return page.parentId
    ? schematicPagePath(pages, page.circuit.id)
        .slice(1)
        .map(({ name }) => name)
        .join(' › ')
    : 'Home';
}
