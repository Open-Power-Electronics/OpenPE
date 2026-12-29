'use client';
import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type ReactElement,
  type ReactNode,
  type SetStateAction,
} from 'react';
import type { AgentFile } from '@/lib/agent/files';
import AnnotationAttachments from '../agent/AnnotationAttachments';
import { useAgentFiles } from '../agent/useAgentFiles';
import { Blocks, FolderPlus, FolderOpen, House, Settings } from 'lucide-react';
import type { HomeExampleId as ExampleId } from '@/lib/home-examples';
import HomeProjectSection from './HomeProjectSection';
import HomeBackdrop from './HomeBackdrop';
import Logo from '../Logo';
import HomeUpdateNotice from './HomeUpdateNotice';
import AgentComposer, { type AgentComposerProps } from '../agent/AgentComposer';
import NavigationButton from '../NavigationButton';
import DesktopUpdateButton from '../DesktopUpdateButton';
import AgentPicker, { type AgentPickerProps } from '../agent/AgentPicker';
import ProjectNavigation, {
  type ProjectNavigationItem,
  type ProjectAction,
} from '../project/ProjectNavigation';
import type { SessionAction } from '@/lib/agent/chat-sessions';
import type { useExampleList } from './useExampleList';

export type HomeBrief = { text: string; files: AgentFile[] };

const circuitBriefs = [
  'Power a 5 V, 2 A LED strip from a 12 V battery.',
  'Charge a 12 V battery from a 100 W solar panel with MPPT.',
  'Drive a 250 W brushless motor from a 36 V battery.',
  'Build a 65 W USB-C PD charger for a 24 V supply.',
  'Convert 48 V DC to an isolated 5 V, 1 A sensor supply.',
  'Run a 100 W, 230 V AC fan from a 24 V battery.',
];

function HomeComposer(props: AgentComposerProps) {
  const [index, setIndex] = useState(0);
  const [composing, setComposing] = useState(false);
  const cycling =
    props.active && !props.input && !props.hasAttachments && !props.readingFiles && !composing;
  return (
    <div
      className="home-composer"
      data-cycling={cycling || undefined}
      onCompositionStartCapture={() => setComposing(true)}
      onCompositionEndCapture={() => setComposing(false)}
      onAnimationIteration={(event) => {
        if (cycling && event.animationName === 'home-example-fade')
          setIndex((current) => (current + 1) % circuitBriefs.length);
      }}
    >
      <AgentComposer {...props} placeholder={circuitBriefs[index]} />
    </div>
  );
}

// Startup uses the same rail before project and Agent state are available.
export function HomeSidebar({
  actions,
  children,
}: {
  actions?: {
    onHome: () => void;
    onNew: () => void;
    onOpen: () => void;
    onPlugins: () => void;
    onSettings: () => void;
  };
  children?: ReactNode;
}) {
  return (
    <nav className="home-sidebar" aria-label="Home navigation" inert={!actions}>
      <NavigationButton
        compact
        icon={House}
        label="Home"
        active={Boolean(actions)}
        onClick={actions?.onHome}
      />
      <NavigationButton compact icon={FolderPlus} label="New project" onClick={actions?.onNew} />
      <NavigationButton compact icon={FolderOpen} label="Open project" onClick={actions?.onOpen} />
      <NavigationButton compact icon={Blocks} label="Plugins" onClick={actions?.onPlugins} />
      {children ?? <div className="rail-spacer" />}
      <NavigationButton compact icon={Settings} label="Settings" onClick={actions?.onSettings} />
    </nav>
  );
}

export default function Home({
  active,
  inert,
  exampleList,
  homeColumns,
  brief,
  setBrief,
  projects,
  error,
  onHome,
  onNew,
  onOpen,
  onExample,
  onRenameRecent,
  onResume,
  onNewSession,
  onSessionAction,
  onProjectAction,
  onSettings,
  onPlugins,
  composer,
  agentPicker,
}: {
  active: boolean;
  inert?: boolean;
  exampleList: ReturnType<typeof useExampleList>;
  homeColumns?: number;
  brief: HomeBrief;
  setBrief: Dispatch<SetStateAction<HomeBrief>>;
  projects: readonly ProjectNavigationItem[];
  error: string;
  onHome: () => void;
  onNew: (brief?: HomeBrief) => void;
  onOpen: () => void;
  onExample: (id: ExampleId) => void;
  onRenameRecent: (id: ExampleId) => void;
  onResume: (id: string, sessionId?: string) => void;
  onNewSession: (id: string) => void;
  onSessionAction: (projectId: string, sessionId: string, action: SessionAction) => void;
  onProjectAction: (id: string, action: ProjectAction) => void;
  onSettings: () => void;
  onPlugins: () => void;
  agentPicker: AgentPickerProps;
  composer: Pick<
    AgentComposerProps,
    | 'provider'
    | 'available'
    | 'effort'
    | 'setEffort'
    | 'deepseekReasoning'
    | 'setDeepSeekReasoning'
    | 'approvalMode'
    | 'setApprovalMode'
    | 'model'
    | 'setModel'
    | 'observedModel'
  >;
}) {
  const [loadPreview, setLoadPreview] = useState<(id: ExampleId) => Promise<ReactElement>>();
  const [previewError, setPreviewError] = useState('');
  const [actionError, setActionError] = useState('');
  const { sections, starred, isStarred, toggleStar, error: discoveryError, revision } = exampleList;
  const contentActive = active && !inert;
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [fileError, setFileError] = useState('');
  function setFiles(files: AgentFile[]) {
    setBrief((current) => ({ ...current, files }));
    setFileError('');
  }
  const { attachFiles, readingFiles, fileReadPending } = useAgentFiles(
    brief.files,
    setFiles,
    setFileError,
  );
  const additionalExamples = sections.find(
    (section) => section.id === 'reference-heading',
  )?.examples;
  useEffect(() => {
    if (!contentActive || loadPreview || previewError) return;
    // Load the bundled data after the first paint. Each active card then
    // schedules its own thumbnail without rerendering Home and the composer.
    let cancelled = false;
    const idle = window.requestIdleCallback(
      () => {
        void import('./HomeThumbnail')
          .then(({ previewHomeExample }) => {
            if (!cancelled) setLoadPreview(() => previewHomeExample);
          })
          .catch(() => {
            if (!cancelled) setPreviewError('Could not load example previews. Retry to load them.');
          });
      },
      { timeout: 500 },
    );
    return () => {
      cancelled = true;
      window.cancelIdleCallback(idle);
    };
  }, [contentActive, loadPreview, previewError]);
  return (
    <div className="home-layout">
      <HomeSidebar actions={{ onHome, onNew: () => onNew(), onOpen, onPlugins, onSettings }}>
        <ProjectNavigation
          active={active}
          projects={projects}
          onSelect={onResume}
          onNewSession={onNewSession}
          onSessionAction={onSessionAction}
          onAction={onProjectAction}
        />
        <div className="rail-spacer" />
        {active && <DesktopUpdateButton />}
        <AgentPicker {...agentPicker} compact />
      </HomeSidebar>
      <section className="home-surface" aria-label="Welcome to OpenPE" inert={inert}>
        <HomeBackdrop />
        <div className="home-scroll">
          <div className="home-content">
            <div className="home-intro">
              <div className="home-hero">
                <div className="home-brand">
                  <Logo size={48} />
                  <span>OpenPE</span>
                </div>
                <h1>
                  What will you <strong>Power</strong> next, <strong>Engineer</strong>
                </h1>
              </div>
              {error && (
                <p className="home-recovery-error" role="alert">
                  {error}
                </p>
              )}
              {previewError && (
                <p role="alert">
                  {previewError}{' '}
                  <button className="secondary" onClick={() => setPreviewError('')}>
                    Retry previews
                  </button>
                </p>
              )}
              {discoveryError && <p role="alert">{discoveryError}</p>}
              {actionError && <p role="alert">{actionError}</p>}
              {fileError && <p role="alert">{fileError}</p>}
              <HomeComposer
                {...composer}
                active={contentActive}
                requiresAgent={false}
                inputRef={inputRef}
                input={brief.text}
                setInput={(text) => setBrief((current) => ({ ...current, text }))}
                onFiles={attachFiles}
                readingFiles={readingFiles}
                submitting={readingFiles}
                hasAttachments={brief.files.length > 0}
                attachments={
                  brief.files.length > 0 && (
                    <AnnotationAttachments
                      annotations={[]}
                      files={brief.files}
                      onFilesChange={setFiles}
                      readingFiles={readingFiles}
                      onFocusInput={() => {
                        if (contentActive) inputRef.current?.focus({ preventScroll: true });
                      }}
                    />
                  )
                }
                inputLabel="Describe your circuit"
                submitLabel="Start project"
                maxLength={16000}
                onSubmit={() => {
                  if (!contentActive || fileReadPending.current) return;
                  setFileError('');
                  onNew(brief);
                }}
              />
            </div>
            {sections
              .filter((section) => section.id !== 'reference-heading')
              .map((section) => (
                <HomeProjectSection
                  key={section.id}
                  columns={homeColumns}
                  title={section.title}
                  entries={section.examples}
                  starred={section.id === 'example-heading' ? starred : undefined}
                  additional={section.id === 'example-heading' ? additionalExamples : undefined}
                  isStarred={isStarred}
                  onToggleStar={toggleStar}
                  active={contentActive}
                  recent={section.id === 'recent-heading'}
                  revision={revision}
                  loadPreview={loadPreview}
                  onOpen={onExample}
                  onRename={onRenameRecent}
                  onError={setActionError}
                />
              ))}
          </div>
        </div>
        {contentActive && <HomeUpdateNotice />}
      </section>
    </div>
  );
}
