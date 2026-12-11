'use client';
import { useId, useRef, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  RotateCw,
  Sun,
  Unplug,
  PanelsTopLeft,
} from 'lucide-react';
import type { Agent } from './Chat';
import AppearanceSettings, {
  ToggleSetting,
  type AppearanceSettingsHandle,
  type useAppearance,
} from './AppearanceSettings';
import AgentLogo from './AgentLogo';
import Dialog from './Dialog';
import FooterAction from './FooterAction';
import LoadingSignal from './LoadingSignal';
import { agentProviders } from '@/lib/agent-providers';
import { defaultAppearance } from '@/lib/appearance';
import { useAgentSettings } from './AgentSettings';
import Select from './Select';
import type { FollowUpMode } from '@/lib/agent-settings';
import ModelPreviewSettings from './ModelPreviewSettings';

export default function SettingsDialog({
  appearance,
  agents,
  detecting,
  error,
  onDetect,
  onEnterRawMode,
  onClose,
  initialSection = 'appearance',
}: {
  appearance: ReturnType<typeof useAppearance>;
  agents: Agent[];
  detecting: boolean;
  error: string;
  onDetect: () => Promise<void>;
  onEnterRawMode?: () => Promise<void>;
  onClose: () => void;
  initialSection?: 'appearance' | 'workspace' | 'agents';
}) {
  const [section, setSection] = useState<string>(initialSection);
  const [appearanceResetCount, setAppearanceResetCount] = useState(0);
  const appearancePanel = useRef<AppearanceSettingsHandle>(null);
  const [switchingMode, setSwitchingMode] = useState(false);
  const [modeError, setModeError] = useState('');
  const agentSettings = useAgentSettings();
  const { layoutPreferences } = appearance;
  const id = useId();
  const sections = [
    { id: 'appearance', label: 'Appearance', icon: Sun },
    { id: 'workspace', label: 'Workspace', icon: PanelsTopLeft },
    { id: 'agents', label: 'Agents', icon: Bot },
  ];
  function resetAppearance() {
    const { leftButtonDrag, schematicLayers, gridSpacing, layoutGridSpacing, modelGridSpacing } =
      appearance.appearance;
    appearance.update({
      ...defaultAppearance,
      leftButtonDrag,
      schematicLayers,
      gridSpacing,
      layoutGridSpacing,
      modelGridSpacing,
    });
    setAppearanceResetCount((count) => count + 1);
  }
  function finishSettings() {
    if (appearancePanel.current?.applyPalette() === false) {
      setSection('appearance');
      return;
    }
    onClose();
  }
  return (
    <Dialog
      title="Settings"
      className="settings-dialog"
      onClose={onClose}
      footer={
        <>
          {section === 'appearance' && (
            <FooterAction
              label="Reset"
              variant="secondary"
              disabled={!appearance.ready}
              onClick={resetAppearance}
            />
          )}
          <FooterAction label="Done" onClick={finishSettings} />
        </>
      }
    >
      <div className="settings-layout">
        <nav
          className="settings-sidebar"
          role="tablist"
          aria-label="Settings sections"
          aria-orientation="vertical"
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
            if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const index = sections.findIndex((item) => item.id === section);
            const next =
              event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? sections.length - 1
                  : (index + (event.key === 'ArrowDown' ? 1 : -1) + sections.length) %
                    sections.length;
            setSection(sections[next].id);
            event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
          }}
        >
          {sections.map(({ id: key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              role="tab"
              id={id + '-' + key + '-tab'}
              aria-controls={id + '-' + key}
              aria-selected={section === key}
              tabIndex={section === key ? 0 : -1}
              onClick={() => setSection(key)}
            >
              <Icon size={18} aria-hidden="true" />
              {label}
            </button>
          ))}
        </nav>
        <div
          className="settings-pane"
          role="tabpanel"
          id={id + '-appearance'}
          aria-labelledby={id + '-appearance-tab'}
          hidden={section !== 'appearance'}
          tabIndex={0}
        >
          <div className="settings-pane-content">
            <AppearanceSettings
              key={appearanceResetCount}
              ref={appearancePanel}
              settings={appearance}
            />
          </div>
        </div>
        <div
          className="settings-pane"
          role="tabpanel"
          id={id + '-workspace'}
          aria-labelledby={id + '-workspace-tab'}
          hidden={section !== 'workspace'}
          tabIndex={0}
        >
          <div className="settings-pane-content">
            <div className="settings-section-header">
              <h3 className="settings-section-heading">Workspace</h3>
            </div>
            <div className="workspace-settings">
              <section aria-labelledby={id + '-workflow-heading'}>
                <h4 id={id + '-workflow-heading'} className="settings-group-heading">
                  Agent workflow
                </h4>
                <div className="appearance-card appearance-group">
                  <div className="appearance-row">
                    <span>Messages sent while the Agent is running</span>
                    <Select
                      label="Messages sent while running"
                      value={agentSettings.settings.followUpMode}
                      disabled={!agentSettings.ready}
                      onChange={(value) =>
                        agentSettings.update({ followUpMode: value as FollowUpMode })
                      }
                      options={[
                        { value: 'queue', label: 'Queue' },
                        { value: 'steer', label: 'Steer' },
                      ]}
                    />
                  </div>
                  {onEnterRawMode && (
                    <ToggleSetting
                      label="OpenPE harness"
                      checked
                      disabled={switchingMode}
                      onChange={async () => {
                        if (switchingMode) return;
                        setSwitchingMode(true);
                        setModeError('');
                        try {
                          await onEnterRawMode();
                          onClose();
                        } catch (error) {
                          setModeError((error as Error).message);
                        } finally {
                          setSwitchingMode(false);
                        }
                      }}
                    />
                  )}
                  {agentSettings.error && (
                    <p className="dialog-error" role="alert">
                      {agentSettings.error}
                    </p>
                  )}
                  {modeError && (
                    <p className="dialog-error" role="alert">
                      {modeError}
                    </p>
                  )}
                </div>
              </section>
              <section aria-labelledby={id + '-layout-heading'}>
                <h4 id={id + '-layout-heading'} className="settings-group-heading">
                  Layout
                </h4>
                <div className="appearance-card appearance-group">
                  <ToggleSetting
                    label="Layout shadow suggestions"
                    checked={layoutPreferences.enabled}
                    disabled={layoutPreferences.busy}
                    onChange={layoutPreferences.update}
                  />
                  {layoutPreferences.error && (
                    <p className="dialog-error" role="alert">
                      {layoutPreferences.error}
                    </p>
                  )}
                </div>
              </section>
              <ModelPreviewSettings />
            </div>
          </div>
        </div>
        <div
          className="settings-pane"
          role="tabpanel"
          id={id + '-agents'}
          aria-labelledby={id + '-agents-tab'}
          hidden={section !== 'agents'}
          tabIndex={0}
        >
          <div className="settings-pane-content">
            <div className="settings-section-header">
              <h3 className="settings-section-heading">Agents</h3>
              <button
                className="icon-button"
                aria-label="Detect agents"
                title="Detect agents"
                aria-busy={detecting}
                onClick={() => void onDetect()}
                disabled={detecting}
              >
                <RotateCw size={17} aria-hidden="true" />
              </button>
            </div>
            {error && (
              <p className="dialog-error" role="alert">
                {error}
              </p>
            )}
            <div className="agent-connections">
              {agentProviders.map(({ id, settingsName }) => {
                const a = agents.find((a) => a.id === id);
                const installed = a?.installed;
                return (
                  <div className="connection-item" key={id}>
                    <div className={`connection-icon ${id}`}>
                      <AgentLogo provider={id} size={24} />
                    </div>
                    <div>
                      <strong>{settingsName}</strong>
                      <span>
                        {detecting
                          ? 'Detecting…'
                          : a?.available
                            ? a.version || 'CLI detected'
                            : installed
                              ? 'CLI detected · unavailable'
                              : 'Not detected'}
                      </span>
                    </div>
                    {detecting ? (
                      <LoadingSignal size={18} />
                    ) : a?.available ? (
                      <span role="img" aria-label="CLI detected; sign-in not verified">
                        <CheckCircle2 size={19} className="green" />
                      </span>
                    ) : (
                      <span
                        role="img"
                        aria-description={a?.error}
                        aria-label={installed ? 'CLI unavailable' : 'Not detected'}
                      >
                        <Unplug size={19} className="muted" />
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
