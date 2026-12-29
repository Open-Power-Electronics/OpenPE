'use client';
import { useEffect, useId, useRef, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  FolderOpen,
  Lightbulb,
  RotateCcw,
  RotateCw,
  Sun,
  Unplug,
  PanelsTopLeft,
} from 'lucide-react';
import type { Agent } from './agent/Chat';
import AppearanceSettings, {
  ToggleSetting,
  type AppearanceSettingsHandle,
  type useAppearance,
} from './AppearanceSettings';
import AgentLogo from './agent/AgentLogo';
import { agentVersion } from './agent/agent-version';
import Dialog from './Dialog';
import FooterAction from './FooterAction';
import LoadingSignal from './LoadingSignal';
import { agentProviders } from '@/lib/agent/providers';
import { defaultAppearance } from '@/lib/appearance';
import { useAgentSettings } from './agent/AgentSettings';
import { agentNotificationStatus } from './agent/useAgentNotifications';
import type { AgentNotificationStatus } from '@/lib/bridge';
import Select from './Select';
import type { FollowUpMode } from '@/lib/agent/settings';
import ModelPreviewSettings, { ModelTransparencySettings } from './assembly/ModelPreviewSettings';
import ModelRenderSettings, {
  type RenderSettingsHandle,
} from './assembly/render/ModelRenderSettings';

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
  const renderPanel = useRef<RenderSettingsHandle>(null);
  const [switchingMode, setSwitchingMode] = useState(false);
  const [modeError, setModeError] = useState('');
  const agentSettings = useAgentSettings();
  const [notificationStatus, setNotificationStatus] = useState<AgentNotificationStatus>();
  const notifications = agentSettings.settings.turnNotifications === true;
  useEffect(() => {
    if (!window.openpe || section !== 'agents' || !notifications) return;
    let active = true;
    const refresh = async () => {
      const status = await agentNotificationStatus().catch(() => 'failed' as const);
      if (active) setNotificationStatus(status);
    };
    void refresh();
    window.addEventListener('focus', refresh);
    return () => {
      active = false;
      window.removeEventListener('focus', refresh);
    };
  }, [section, notifications]);
  const [changingCli, setChangingCli] = useState('');
  const [cliError, setCliError] = useState('');
  const cliPending = useRef(false);
  const composing = useRef(false);
  async function configureCli(
    provider: (typeof agentProviders)[number]['id'],
    action: 'choose' | 'automatic',
  ) {
    if (!window.openpe || detecting || cliPending.current || composing.current) return;
    cliPending.current = true;
    setChangingCli(provider);
    setCliError('');
    try {
      if (await window.openpe.configureAgentCli(provider, action)) await onDetect();
    } catch (reason) {
      setCliError(
        (reason as Error).message.replace(
          /^Error invoking remote method '[^']+': (?:Error: )?/,
          '',
        ),
      );
    } finally {
      setChangingCli('');
      cliPending.current = false;
    }
  }
  const { layoutPreferences } = appearance;
  const id = useId();
  const sections = [
    { id: 'appearance', label: 'Appearance', icon: Sun },
    { id: 'workspace', label: 'Workspace', icon: PanelsTopLeft },
    { id: 'render', label: 'Render', icon: Lightbulb },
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
  function saveSettings(action: 'apply' | 'done') {
    const applyPalette = appearancePanel.current?.preparePalette();
    if (!applyPalette) {
      setSection('appearance');
      return;
    }
    if (!renderPanel.current?.save()) {
      setSection('render');
      return;
    }
    applyPalette();
    if (action === 'done') onClose();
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
          {section === 'render' && (
            <FooterAction
              label="Reset"
              variant="secondary"
              onClick={() => renderPanel.current?.reset()}
            />
          )}
          <FooterAction label="Apply" variant="secondary" onClick={() => saveSettings('apply')} />
          <FooterAction label="Done" onClick={() => saveSettings('done')} />
        </>
      }
    >
      <div
        className="settings-layout"
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={() => {
          composing.current = false;
        }}
      >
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
              <ModelTransparencySettings />
            </div>
          </div>
        </div>
        <div
          className="settings-pane"
          role="tabpanel"
          id={id + '-render'}
          aria-labelledby={id + '-render-tab'}
          hidden={section !== 'render'}
          tabIndex={0}
        >
          <ModelRenderSettings ref={renderPanel} />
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
                className="icon-button settings-detect-agents"
                aria-label="Detect agents"
                title={detecting ? 'Detecting…' : 'Detect agents'}
                aria-busy={detecting}
                onClick={() => {
                  if (composing.current || cliPending.current) return;
                  setCliError('');
                  void onDetect();
                }}
                disabled={detecting || !!changingCli}
              >
                <RotateCw size={16} aria-hidden="true" />
              </button>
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
                        agentSettings.update({
                          ...agentSettings.settings,
                          followUpMode: value as FollowUpMode,
                        })
                      }
                      options={[
                        {
                          value: 'queue',
                          label: 'Queue',
                          ariaDescription:
                            'Send messages in order after the current task succeeds.',
                        },
                        {
                          value: 'steer',
                          label: 'Steer',
                          ariaDescription:
                            'Send text to the active Codex turn. Attachments and other Agents use the queue.',
                        },
                      ]}
                    />
                  </div>
                  {window.openpe && (
                    <ToggleSetting
                      label="Agent notifications"
                      description={
                        notifications && notificationStatus === 'unknown'
                          ? 'Alerts show the conversation title and status. Check system settings to confirm notification access.'
                          : undefined
                      }
                      checked={notifications}
                      disabled={
                        !agentSettings.ready ||
                        (!notifications &&
                          Boolean(notificationStatus && notificationStatus !== 'unknown'))
                      }
                      onChange={(enabled) => {
                        if (composing.current) return;
                        const { turnNotifications: _enabled, ...settings } = agentSettings.settings;
                        agentSettings.update({
                          ...settings,
                          ...(enabled && { turnNotifications: true }),
                        });
                      }}
                    />
                  )}
                  {notificationStatus && notificationStatus !== 'unknown' && (
                    <p className="agent-notification-status dialog-error" role="status">
                      {notificationStatus === 'unsupported'
                        ? 'Desktop notifications are unavailable on this system.'
                        : notificationStatus === 'denied'
                          ? 'Notifications are blocked. Allow OpenPE in system settings and restart the app.'
                          : 'Notifications are unavailable. Check system settings and restart OpenPE.'}
                    </p>
                  )}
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
              <section aria-labelledby={id + '-providers-heading'}>
                <h4 id={id + '-providers-heading'} className="settings-group-heading">
                  Providers
                </h4>
                {(cliError || error) && (
                  <p className="dialog-error" role="alert">
                    {cliError || error}
                  </p>
                )}
                <div className="agent-connections">
                  {agentProviders.map(({ id, settingsName }) => {
                    const a = agents.find((a) => a.id === id);
                    const version = agentVersion(a?.version);
                    const busy = detecting || changingCli === id;
                    const status = busy
                      ? 'Detecting…'
                      : a?.available
                        ? 'CLI detected · Sign-in not verified'
                        : a?.installed
                          ? 'CLI detected · unavailable'
                          : 'Not detected';
                    const choose = 'Choose CLI for ' + settingsName;
                    const automatic = 'Use automatic detection for ' + settingsName;
                    return (
                      <div className="connection-item" key={id}>
                        <div className={`connection-icon ${id}`}>
                          <AgentLogo provider={id} size={24} />
                        </div>
                        <div>
                          <strong>{settingsName}</strong>
                          {version && <span>{version}</span>}
                          {a?.path && (
                            <span className="connection-path" title={a.path}>
                              {a.custom && <b>Custom · </b>}
                              <bdi>{a.path}</bdi>
                            </span>
                          )}
                          {a?.custom && !busy && !a.available && (
                            <span role="alert">
                              {a.error || 'Choose a CLI or use automatic detection.'}
                            </span>
                          )}
                        </div>
                        {typeof window !== 'undefined' && window.openpe && (
                          <div className="connection-actions">
                            {a?.custom && (
                              <button
                                type="button"
                                className="icon-button"
                                disabled={detecting || !!changingCli}
                                aria-label={automatic}
                                title={automatic}
                                onClick={() => void configureCli(id, 'automatic')}
                              >
                                <RotateCcw size={16} aria-hidden="true" />
                              </button>
                            )}
                            <button
                              type="button"
                              className="icon-button"
                              disabled={detecting || !!changingCli}
                              aria-label={choose}
                              title={choose}
                              onClick={() => void configureCli(id, 'choose')}
                            >
                              <FolderOpen size={17} aria-hidden="true" />
                            </button>
                          </div>
                        )}
                        <span
                          role="img"
                          title={status}
                          aria-label={status}
                          aria-description={!busy && !a?.available ? a?.error : undefined}
                        >
                          {busy ? (
                            <LoadingSignal size={18} />
                          ) : a?.available ? (
                            <CheckCircle2 size={19} className="green" />
                          ) : (
                            <Unplug size={19} className="muted" />
                          )}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
