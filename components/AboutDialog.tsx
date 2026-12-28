'use client';

import { version as appVersion } from '../package.json';
import Dialog from './Dialog';
import LibraryLicenses from './library/LibraryLicenses';
import Logo from './Logo';
import styles from './AboutDialog.module.css';

export default function AboutDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog
      title="OpenPE"
      label="About OpenPE"
      icon={<Logo size={20} />}
      compact
      wide
      onClose={onClose}
    >
      <div className={styles.introduction}>
        <p className={styles.descriptor}>AI-Native Workbench for Power Electronic Engineer</p>
        <p className={styles.version}>Version {appVersion}</p>
      </div>
      <LibraryLicenses />
    </Dialog>
  );
}
