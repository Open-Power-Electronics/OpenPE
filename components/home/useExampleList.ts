import { useEffect, useMemo, useState } from 'react';
import type { DiscoveredExample, RecentProject, StarredProjects } from '@/lib/bridge';
import { homeExampleCatalog, homeExamples, homeReferences } from '@/lib/home-examples';
import { projectDisplayName } from '../project/project-display-name';

const browserKey = 'openpe.starredExamples';
const noStars: StarredProjects = { examples: [], entries: [] };

function browserStars(): StarredProjects {
  const saved = localStorage.getItem(browserKey);
  if (saved === null) return noStars;
  const examples = JSON.parse(saved);
  if (
    !Array.isArray(examples) ||
    new Set(examples).size !== examples.length ||
    !examples.every((id) => homeExampleCatalog.some((item) => item.id === id))
  )
    throw new Error('Invalid starred examples.');
  return { examples, entries: [] };
}

function displayProject(entry: RecentProject) {
  return entry.id.startsWith('recent:')
    ? { ...entry, title: projectDisplayName(entry.title) }
    : entry;
}

// A pinned example uses its catalog ID. Ordinary history uses the opaque native ID.
export function projectStars(
  stars: StarredProjects,
  catalog: readonly RecentProject[],
  discovered: readonly DiscoveredExample[] | null,
) {
  const aliases = new Map(discovered?.map((entry) => [entry.recentId, entry.id]));
  const byId = new Map(catalog.map((entry) => [entry.id, entry]));
  const selected = new Set(stars.examples);
  const starred: RecentProject[] = [];
  for (const entry of stars.entries) {
    const exampleId = aliases.get(entry.id);
    if (exampleId && selected.has(exampleId)) continue;
    if (exampleId) {
      aliases.delete(entry.id);
      aliases.set(exampleId, entry.id);
    }
    selected.add(entry.id);
    starred.push(displayProject(entry));
  }
  for (const id of stars.examples) {
    const example = byId.get(id);
    if (example) starred.push(example);
  }
  const starId = (id: string) => aliases.get(id) ?? id;
  return { starred, starId, isStarred: (id: string) => selected.has(starId(id)) };
}

export function useExampleList(active: boolean, screen: string) {
  const [discovered, setDiscovered] = useState<DiscoveredExample[] | null>(null);
  const [recent, setRecent] = useState<RecentProject[]>([]);
  const [stars, setStars] = useState<StarredProjects>(noStars);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!active) return;
    if (!window.openpe) {
      try {
        setStars(browserStars());
        setError('');
      } catch {
        setError('Could not read starred examples.');
      }
      return;
    }
    let current = true,
      request = 0;
    const reload = async () => {
      const token = ++request;
      const results = await Promise.allSettled([
        window.openpe!.listExamples(),
        window.openpe!.listRecent(),
      ]);
      if (!current || token !== request) return;
      const [examplesResult, recentResult] = results;
      if (examplesResult.status === 'fulfilled') setDiscovered(examplesResult.value.entries);
      if (recentResult.status === 'fulfilled') {
        setRecent(recentResult.value.entries);
        setStars(recentResult.value.starred ?? noStars);
      } else setRecent([]);
      setRevision((value) => value + 1);
      setError(
        results
          .flatMap((result) =>
            result.status === 'fulfilled'
              ? result.value.warnings
              : [
                  result.reason instanceof Error
                    ? result.reason.message
                    : 'Could not read Home projects.',
                ],
          )
          .join('\n'),
      );
    };
    void reload();
    window.addEventListener('focus', reload);
    const unsubscribe = window.openpe.onRecentChanged(reload);
    return () => {
      current = false;
      window.removeEventListener('focus', reload);
      unsubscribe();
    };
  }, [active, screen]);
  const sections = useMemo(
    () => [
      {
        id: 'recent-heading',
        title: 'Recent',
        examples: recent.map(displayProject),
      },
      {
        id: 'example-heading',
        title: 'Examples',
        examples: homeExamples.filter(
          (entry) => !discovered || discovered.some((item) => item.id === entry.id),
        ),
      },
      {
        id: 'reference-heading',
        title: 'Reference circuits',
        examples: homeReferences.filter(
          (entry) => !discovered || discovered.some((item) => item.id === entry.id),
        ),
      },
      ...(discovered?.some((entry) => entry.id.startsWith('local-'))
        ? [
            {
              id: 'local-heading',
              title: 'Local projects',
              examples: discovered.filter((entry) => entry.id.startsWith('local-')),
            },
          ]
        : []),
    ],
    [discovered, recent],
  );
  const { starred, isStarred, starId } = useMemo(
    () =>
      projectStars(
        stars,
        sections.slice(1).flatMap<RecentProject>((s) => s.examples),
        discovered,
      ),
    [stars, sections, discovered],
  );
  async function toggleStar(id: string) {
    const key = starId(id);
    if (window.openpe) return window.openpe.starProject(key, !isStarred(id));
    const { examples } = browserStars();
    const next = examples.includes(key)
      ? examples.filter((item) => item !== key)
      : [key, ...examples];
    localStorage.setItem(browserKey, JSON.stringify(next));
    setStars({ examples: next, entries: [] });
  }
  return { sections, starred, isStarred, toggleStar, error, revision };
}
