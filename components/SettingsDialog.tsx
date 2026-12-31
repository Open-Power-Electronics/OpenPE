'use client';
import { useEffect, useId, useRef, useState } from 'react';
import {
  Bot,
  Settings,
  CheckCircle2,
  FolderOpen,
  RotateCcw,
  RotateCw,
  Sun,
  Unplug,
  PanelsTopLeft,
} from 'lucide-react';
import type { Agent } from '@/lib/agent/discovery';
import AppearanceSettings, {
  FontSettings,
  HomePreferences,
  SchematicPreferences,
  LayoutPreferences,
  type AppearanceSettingsHandle,
} from './AppearanceSettings';
import ToggleSetting from './ToggleSetting';
import type { useAppearance } from './useAppearance';
import AgentLogo from './agent/AgentLogo';
import { agentVersion } from './agent/agent-version';
import Dialog from './Dialog';
import SettingsResetButton from './SettingsResetButton';
import FooterAction from './FooterAction';
import LoadingSignal from './LoadingSignal';
import { agentProviders } from '@/lib/agent/providers';
import { defaultAppearance, defaultLayoutPreferences } from '@/lib/appearance';
import { defaultAgentSettings } from '@/lib/agent/settings';
import { resetPreferences } from './settings-defaults';
import { VisualizationTabs } from './tags/TagVisualization';
import { useAgentSettings } from './agent/AgentSettings';
import { agentNotificationStatus } from './agent/useAgentNotifications';
import type { AgentNotificationStatus } from '@/lib/bridge';
import Select from './Select';
import type { FollowUpMode } from '@/lib/agent/settings';
import ModelPreviewSettings, {
  ModelTransparencySettings,
  resetModelPreview,
} from './assembly/ModelPreviewSettings';
import ModelRenderSettings, {
  type RenderSettingsHandle,
} from './assembly/render/ModelRenderSettings';
import { guardButtonActivation } from './button-activation';

const sections = [
  { id: 'appearance', label: 'Appearance', icon: Sun },
  { id: 'workspace', label: 'Workspace', icon: PanelsTopLeft },
  { id: 'agents', label: 'Agents', icon: Bot },
] as const;
type Section = (typeof sections)[number]['id'];
const appearanceTabs = [
  ['theme', 'Theme'],
  ['fonts', 'Fonts'],
  ['home', 'Home'],
] as const;
const workspaceTabs = [
  ['schematic', 'Schematic'],
  ['layout', 'Layout'],
  ['assembly', 'Assembly'],
  ['render', 'Render'],
] as const;
type AppearanceTab = (typeof appearanceTabs)[number][0];
type WorkspaceTab = (typeof workspaceTabs)[number][0];
type Page = AppearanceTab | WorkspaceTab;
const resetLabels: Record<Page, string> = {
  theme: 'Reset theme',
  fonts: 'Reset fonts',
  home: 'Reset Home',
  schematic: 'Reset schematic settings',
  layout: 'Reset layout settings',
  assembly: 'Reset assembly settings',
  render: 'Reset render settings',
};

function SettingsHeader({
  title,
  resetLabel,
  disabled,
  onReset,
}: {
  title: string;
  resetLabel: string;
  disabled: boolean;
  onReset: () => void;
}) {
  return (
    <div className="settings-section-header">
      <h3 className="settings-section-heading">{title}</h3>
      <SettingsResetButton label={resetLabel} disabled={disabled} onClick={onReset} />
    </div>
  );
}

type AgentOptions = {
  agents: Agent[];
  detecting: boolean;
  error: string;
  onDetect: (options?: { changed: string }) => Promise<void>;
  onEnterRawMode?: () => Promise<void>;
  onClose: () => void;
};

export default function SettingsDialog({
  appearance,
  initialSection = 'appearance',
  ...agentOptions
}: AgentOptions & {
  appearance: ReturnType<typeof useAppearance>;
  initialSection?: Section;
}) {
  const { onClose } = agentOptions;
  const [section, setSection] = useState<Section>(initialSection);
  // Retain visited controls and their drafts until this dialog closes.
  const [visited, setVisited] = useState<(Section | Page)[]>([initialSection]);
  const [appearanceTab, setAppearanceTab] = useState<AppearanceTab>('theme');
  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>('schematic');
  const [resets, setResets] = useState<Partial<Record<Page, number>>>({});
  const [previewError, setPreviewError] = useState('');
  const appearancePanel = useRef<AppearanceSettingsHandle>(null);
  const renderPanel = useRef<RenderSettingsHandle>(null);
  const composing = useRef(false);
  const { layoutPreferences } = appearance;
  const id = useId();

  function visit(next: Section | Page) {
    setVisited((current) => (current.includes(next) ? current : [...current, next]));
  }
  function selectSection(next: Section) {
    visit(next);
    setSection(next);
  }

  function resetPage(page: Page) {
    if (composing.current) return;
    if (page === 'render') {
      renderPanel.current?.reset();
      return;
    }
    if (page === 'assembly') {
      try {
        resetModelPreview();
        setPreviewError('');
        setResets((previous) => ({ ...previous, assembly: (previous.assembly ?? 0) + 1 }));
      } catch {
        setPreviewError('Could not reset all preview settings. Try again.');
      }
      return;
    }
    if (page === 'layout' && layoutPreferences.enabled)
      void layoutPreferences.update(defaultLayoutPreferences.placementSuggestions);
    appearance.update(resetPreferences(appearance.appearance, page));
    if (page === 'theme' || page === 'fonts')
      setResets((previous) => ({ ...previous, [page]: (previous[page] ?? 0) + 1 }));
  }
  function saveSettings(action: 'apply' | 'done') {
    if (composing.current) return;
    const applyPalette = appearancePanel.current?.preparePalette();
    if (applyPalette === null) {
      setAppearanceTab('theme');
      selectSection('appearance');
      return;
    }
    if (renderPanel.current?.save() === false) {
      setWorkspaceTab('render');
      selectSection('workspace');
      return;
    }
    applyPalette?.();
    if (action === 'done') onClose();
  }
  return (
    <Dialog
      title="Settings"
      icon={<Settings size={18} aria-hidden="true" />}
      className="settings-dialog"
      onClose={onClose}
      footer={
        <>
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
            selectSection(sections[next].id);
            event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
          }}
        >
          {sections.map(({ id: key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              role="tab"
              data-autofocus={section === key ? true : undefined}
              id={id + '-' + key + '-tab'}
              aria-controls={id + '-' + key}
              aria-selected={section === key}
              tabIndex={section === key ? 0 : -1}
              onKeyDown={guardButtonActivation}
              onClick={() => selectSection(key)}
            >
              <Icon size={18} aria-hidden="true" />
              {label}
            </button>
          ))}
        </nav>

        {sections.map(({ id: key, label }) => {
          const page =
            key === 'appearance' ? appearanceTab : key === 'workspace' ? workspaceTab : key;
          return (
            <div
              key={key}
              className="settings-pane"
              role="tabpanel"
              id={id + '-' + key}
              aria-labelledby={id + '-' + key + '-tab'}
              hidden={section !== key}
              tabIndex={0}
            >
              {visited.includes(key) && (
                <div className="settings-pane-content">
                  {page !== 'agents' && (
                    <SettingsHeader
                      title={label}
                      resetLabel={resetLabels[page]}
                      disabled={
                        page !== 'render' &&
                        (!appearance.ready || (page === 'layout' && layoutPreferences.busy))
                      }
                      onReset={() => resetPage(page)}
                    />
                  )}
                  {key === 'appearance' && (
                    <VisualizationTabs<AppearanceTab>
                      label="Appearance settings"
                      tabs={appearanceTabs}
                      active={appearanceTab}
                      onChange={(tab) => {
                        setAppearanceTab(tab);
                        visit(tab);
                      }}
                      className="settings-tabs"
                      contentClass="settings-tab-body"
                    >
                      <div hidden={appearanceTab !== 'theme'}>
                        <AppearanceSettings
                          key={resets.theme}
                          ref={appearancePanel}
                          settings={appearance}
                        />
                      </div>
                      {visited.includes('fonts') && (
                        <div hidden={appearanceTab !== 'fonts'}>
                          <FontSettings key={resets.fonts} settings={appearance} />
                        </div>
                      )}
                      {visited.includes('home') && (
                        <div hidden={appearanceTab !== 'home'}>
                          <HomePreferences settings={appearance} />
                        </div>
                      )}
                    </VisualizationTabs>
                  )}
                  {key === 'workspace' && (
                    <VisualizationTabs<WorkspaceTab>
                      label="Workspace settings"
                      tabs={workspaceTabs}
                      active={workspaceTab}
                      onChange={(tab) => {
                        setWorkspaceTab(tab);
                        visit(tab);
                      }}
                      className="settings-tabs"
                      contentClass="settings-tab-body"
                    >
                      <div hidden={workspaceTab !== 'schematic'}>
                        <SchematicPreferences settings={appearance} />
                      </div>
                      {visited.includes('layout') && (
                        <div hidden={workspaceTab !== 'layout'}>
                          <LayoutPreferences settings={appearance} />
                        </div>
                      )}
                      {visited.includes('assembly') && (
                        <div hidden={workspaceTab !== 'assembly'}>
                          <div className="settings-groups" key={resets.assembly}>
                            {previewError && (
                              <p role="alert" className="dialog-error">
                                {previewError}
                              </p>
                            )}
                            <ModelPreviewSettings />
                            <ModelTransparencySettings />
                          </div>
                        </div>
                      )}
                      {visited.includes('render') && (
                        <div hidden={workspaceTab !== 'render'}>
                          <ModelRenderSettings ref={renderPanel} />
                        </div>
                      )}
                    </VisualizationTabs>
                  )}
                  {key === 'agents' && (
                    <AgentPreferences
                      {...agentOptions}
                      appearance={appearance}
                      visible={section === 'agents'}
                    />
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Dialog>
  );
}

function AgentPreferences({
  appearance,
  agents,
  detecting,
  error,
  onDetect,
  onEnterRawMode,
  onClose,
  visible,
}: AgentOptions & { appearance: ReturnType<typeof useAppearance>; visible: boolean }) {
  const id = useId();
  const [switchingMode, setSwitchingMode] = useState(false);
  const [modeError, setModeError] = useState('');
  const agentSettings = useAgentSettings();
  const [notificationStatus, setNotificationStatus] = useState<AgentNotificationStatus>();
  const notifications = agentSettings.settings.turnNotifications === true;
  useEffect(() => {
    if (!window.openpe || !visible || !notifications) return;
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
  }, [visible, notifications]);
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
      if (await window.openpe.configureAgentCli(provider, action))
        await onDetect({ changed: provider });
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

  return (
    <>
      <SettingsHeader
        title="Agents"
        resetLabel="Reset agent workflow"
        disabled={!appearance.ready || !agentSettings.ready || switchingMode}
        onReset={() => {
          if (composing.current) return;
          if (appearance.appearance.smartPunctuation !== defaultAppearance.smartPunctuation)
            appearance.update({
              ...appearance.appearance,
              smartPunctuation: defaultAppearance.smartPunctuation,
            });
          agentSettings.update({
            ...defaultAgentSettings,
            ...(agentSettings.settings.conversationListPinned && { conversationListPinned: true }),
          });
          setNotificationStatus(undefined);
        }}
      />
      <div
        className="settings-groups"
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={() => {
          composing.current = false;
        }}
      >
        <section aria-labelledby={id + '-workflow-heading'}>
          <h4 id={id + '-workflow-heading'} className="settings-group-heading">
            Agent workflow
          </h4>
          <div className="settings-card">
            <div className="appearance-row">
              <span>Messages sent while running</span>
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
                    ariaDescription: 'Send messages in order after the current task succeeds.',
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
            <ToggleSetting
              label="Smart punctuation"
              checked={appearance.appearance.smartPunctuation}
              disabled={!appearance.ready}
              onChange={(smartPunctuation) => {
                if (!composing.current)
                  appearance.update({ ...appearance.appearance, smartPunctuation });
              }}
            />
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
                description="Turn off to switch to Direct Mode."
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
            {appearance.error && (
              <p className="dialog-error" role="alert">
                {appearance.error}
              </p>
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
          <div className="settings-group-header">
            <h4 id={id + '-providers-heading'} className="settings-group-heading">
              Providers
            </h4>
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
          {(cliError || error) && (
            <p className="dialog-error" role="alert">
              {cliError || error}
            </p>
          )}
          <div className="settings-card agent-connections">
            {agentProviders.map(({ id, settingsName }) => {
              const a = agents.find((a) => a.id === id);
              const version = agentVersion(a?.version);
              const busy = (detecting && !a) || changingCli === id;
              const status = busy
                ? 'Detecting…'
                : !a && error
                  ? 'CLI status unknown'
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
    </>
  );
}
