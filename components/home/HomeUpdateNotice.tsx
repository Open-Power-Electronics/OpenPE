'use client';

import { useEffect, useId, useState } from 'react';
import { ArrowUpRight, Sparkles, X } from 'lucide-react';
import styles from './HomeUpdateNotice.module.css';

const highlightsByVersion: Readonly<Record<string, readonly { title: string; detail: string }[]>> =
  {
    '0.3.3': [
      {
        title: 'Altium Designer import',
        detail: 'Review supported sheets and boards before importing them into a new project.',
      },
      {
        title: 'Split editor',
        detail: 'View the schematic and board side by side with a shared undo history.',
      },
      {
        title: 'Teardrops',
        detail: 'Add or remove teardrops on one net or across the board.',
      },
    ],
  };

export default function HomeUpdateNotice() {
  const [version, setVersion] = useState<string | null>(null);
  const [linkFailed, setLinkFailed] = useState(false);
  const titleId = useId();

  useEffect(() => {
    let active = true;
    void window.openpe
      ?.updateNotice?.()
      .then((value) => {
        if (active) setVersion(value);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  if (!version) return null;
  const highlights = highlightsByVersion[version];

  return (
    <aside className={styles.notice} aria-labelledby={titleId}>
      <header className={styles.header}>
        <span className={styles.icon} aria-hidden="true">
          <Sparkles size={16} />
        </span>
        <h2 id={titleId}>What’s new in OpenPE {version}</h2>
        <button
          className={styles.dismiss}
          type="button"
          aria-label="Dismiss update notice"
          title="Dismiss update notice"
          onClick={() => {
            setVersion(null);
            void window.openpe?.dismissUpdateNotice().catch(() => {});
          }}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </header>
      {highlights && (
        <ul className={styles.highlights}>
          {highlights.map(({ title, detail }) => (
            <li key={title}>
              <strong>{title}</strong>
              <p>{detail}</p>
            </li>
          ))}
        </ul>
      )}
      <footer className={styles.footer}>
        <button
          className={styles.releaseNotes}
          type="button"
          onClick={() => {
            setLinkFailed(false);
            void window.openpe?.openUpdateReleaseNotes().catch(() => setLinkFailed(true));
          }}
        >
          Release notes <ArrowUpRight size={14} aria-hidden="true" />
        </button>
        {linkFailed && <p role="alert">Could not open release notes.</p>}
      </footer>
    </aside>
  );
}
