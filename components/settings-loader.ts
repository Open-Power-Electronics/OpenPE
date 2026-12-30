import { createElement, lazy, useState, type ComponentProps } from 'react';

const loadSettings = () => import('./SettingsDialog');
const DeferredSettings = lazy(loadSettings);
let ready: typeof import('./SettingsDialog').default | undefined;

export function preloadSettings() {
  if (ready) return;
  // A speculative failure leaves the normal on-demand import available.
  void loadSettings().then(
    (module) => {
      ready = module.default;
    },
    () => undefined,
  );
}

export function SettingsDialog(props: ComponentProps<typeof DeferredSettings>) {
  // Skip the loading modal on a warm first click. Keep one component identity
  // throughout this opening even when a pending preload finishes mid-dialog.
  const [Content] = useState(() => ready ?? DeferredSettings);
  return createElement(Content, props);
}
