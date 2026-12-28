import { useEffect, useMemo, useState } from 'react';
import type { DiscoveredExample, RecentProject } from '@/lib/bridge';
import { homeExamples, homeReferences } from '@/lib/home-examples';
import { projectDisplayName } from '../project/project-display-name';

export function useExampleList(active: boolean, screen: string) {
  const [discovered, setDiscovered] = useState<DiscoveredExample[] | null>(null);
  const [recent, setRecent] = useState<RecentProject[]>([]);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!active || !window.openpe) return;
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
      if (recentResult.status === 'fulfilled') setRecent(recentResult.value.entries);
      else setRecent([]);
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
        examples: recent.map((entry) =>
          entry.id.startsWith('recent:')
            ? { ...entry, title: projectDisplayName(entry.title) }
            : entry,
        ),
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
  return { sections, error, revision };
}
