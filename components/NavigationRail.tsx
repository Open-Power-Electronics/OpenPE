'use client';

import { memo, useState, type ReactNode } from 'react';
import { Blocks, FolderOpen, FolderPlus, House, Settings } from 'lucide-react';
import AgentPicker, { type AgentPickerProps } from './agent/AgentPicker';
import DesktopUpdateButton from './DesktopUpdateButton';
import DockNamePopup, { useDockName } from './DockNamePopup';
import NavigationButton from './NavigationButton';
import { preloadSettings } from './settings-loader';

const labels = {
  home: 'Home navigation',
  workspace: 'Workspace navigation',
  plugins: 'Plugin page navigation',
};
type Page = keyof typeof labels;
export type NavigationActions = {
  onHome: () => void;
  onNew: () => void;
  onOpen: () => void;
  onPlugins: () => void;
  onSettings: () => void;
};

// Keep action controls stable across conversation and project updates.
const FileActions = memo(function FileActions({
  page,
  actions,
}: {
  page: Page;
  actions?: NavigationActions;
}) {
  return (
    <>
      <NavigationButton
        icon={House}
        label="Home"
        active={page === 'home' && !!actions}
        onClick={actions?.onHome}
      />
      <NavigationButton icon={FolderPlus} label="New project" onClick={actions?.onNew} />
      <NavigationButton icon={FolderOpen} label="Open project" onClick={actions?.onOpen} />
      <NavigationButton
        icon={Blocks}
        label="Plugins"
        active={page === 'plugins'}
        onClick={actions?.onPlugins}
      />
    </>
  );
});

const RailSettings = memo(function RailSettings({
  active,
  agentPicker,
  onSettings,
}: {
  active: boolean;
  agentPicker?: AgentPickerProps;
  onSettings?: () => void;
}) {
  return (
    <>
      <div className="rail-spacer" />
      {active && <DesktopUpdateButton />}
      {agentPicker && <AgentPicker {...agentPicker} compact />}
      <NavigationButton
        icon={Settings}
        label="Settings"
        onIntent={preloadSettings}
        onClick={onSettings}
      />
    </>
  );
});

// Startup renders the inert rail before project and Agent state are available.
export default function NavigationRail({
  page,
  active = false,
  actions,
  agentPicker,
  leading,
  children,
}: {
  page: Page;
  active?: boolean;
  actions?: NavigationActions;
  agentPicker?: AgentPickerProps;
  leading?: ReactNode;
  children?: ReactNode;
}) {
  const { target, showName, hideName } = useDockName(active);
  const [dismissed, setDismissed] = useState(false);
  function showAction(element: EventTarget) {
    if (!(element instanceof Element)) return;
    // Project folders and conversation rings manage their own popups.
    const button = element.closest<HTMLButtonElement>('nav > button, .rail-agent > button');
    if (!button || button.getAttribute('aria-expanded') === 'true') return;
    const title = button.getAttribute('aria-label');
    if (title) {
      setDismissed(false);
      showName(title, button);
    }
  }
  function dismissName() {
    setDismissed(true);
    hideName();
  }
  return (
    <nav
      className={page === 'workspace' ? 'nav-rail' : 'home-sidebar'}
      aria-label={labels[page]}
      inert={!actions}
      onPointerOver={(event) => showAction(event.target)}
      onPointerOut={hideName}
      onPointerDownCapture={dismissName}
      onFocus={(event) => {
        if (event.target.matches(':focus-visible')) showAction(event.target);
      }}
      onBlur={hideName}
      onKeyDownCapture={dismissName}
    >
      {leading}
      <FileActions page={page} actions={actions} />
      {children}
      <RailSettings active={active} agentPicker={agentPicker} onSettings={actions?.onSettings} />
      <DockNamePopup target={target} enabled={active && !dismissed} />
    </nav>
  );
}
