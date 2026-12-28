'use client';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { ArrowDown, CircuitBoard, Check, CheckCheck, Ellipsis, Plus } from 'lucide-react';
import { exceedsUtf8ByteLimit, utf8ByteLength } from '@/api/utf8-byte-limit';
import { circuitFingerprint, type Circuit } from '@/lib/circuit';
import type { PCB } from '@/lib/pcb/board';
import { layoutAnnotationContext } from '@/lib/pcb/annotations';
import type { AgentWorkspaceContext } from '@/context/agent-workspace-context';
import { resolveDesignTargets, type ReferenceContext } from '@/context/agent-reference-context';
import {
  submittedReferences,
  type DesignReference,
  type DraftReference,
} from '@/lib/agent/references';
import { chatRequestHistory, sameChatHistory, type Message } from '@/lib/agent/chat-sessions';
import type { DeepSeekReasoningPreference } from '@/lib/workspace-state';
import { suggestedSessionTitle, withoutSessionTitle } from '@/lib/agent/session-title';
import { agentName, validAgentModelId } from '@/lib/agent/providers';
import { api } from '@/lib/bridge';
import { extractProposal, type Operation } from '@/lib/agent/proposals';
import AgentLogo from './AgentLogo';
import { AgentComposerControls, type AgentComposerProps, useComposerModel } from './AgentComposer';
import type { CompletionProps } from './useAgentCompletions';
import AgentSuggestions from './AgentSuggestions';
import { useAgentSettings } from './AgentSettings';
import { useAgentNotifications } from './useAgentNotifications';
import AgentMessageQueue from './AgentMessageQueue';
import AgentMessageActions from './AgentMessageActions';
import { panelFindRevealEvent } from '../panel-find';
import { isGoToCodeLineShortcut } from './markdown/agent-code-navigation';
import AgentAttentionNavigation from './AgentAttentionNavigation';
import useRetiringConversationControl from './useRetiringConversationControl';
import AgentUserMessage from './AgentUserMessage';
import AgentToolCall from './AgentToolCall';
import AgentTurn from './AgentTurn';
import AgentTurnChanges, { type LocateChange } from './AgentTurnChanges';
import type { AgentDesignChange } from '@/lib/agent/design-change';
import AgentTurnReads from './AgentTurnReads';
import AgentReadingScope from './AgentReadingScope';
import type { ReadingScope } from '../project/useProjectFolder';
import { addFileRead, readForAgent, type FileCitation, type FileRead } from '@/lib/project/folder';
import AgentResponse from './AgentResponse';
import AgentDiagnostic from './AgentDiagnostic';
import type { ActivityAnchor } from './agent-turn-timeline';
import AgentQuestions from './AgentQuestions';
import { updateAgentProcess, type AgentProcessEntry } from './agent-process-state';
import {
  appendToolActivity,
  reviewHistoryEvictions,
  toolPreview,
  toolResultStatus,
  type AgentToolActivity,
} from './agent-tool-activity';
import AnnotationAttachments from './AnnotationAttachments';
import { validateAgentFiles, type AgentFile } from '@/lib/agent/files';
import { readAgentFiles } from './read-agent-files';
import { validateAnnotations, type AgentAnnotation } from '@/lib/agent/annotations';
import {
  readChatEvents,
  responseText,
  resolveAgentCapability,
  type AgentCapabilities,
  type AgentCapabilityRequest,
  type AgentCommandReview,
  type AgentQuestionRequest,
  type ChatOutcome,
  type ChatTimings,
  type ReasoningEffort,
} from '@/lib/agent/chat-stream';
import { ChatProgress } from './ChatTiming';

export type Agent = {
  id: string;
  available: boolean;
  installed?: boolean;
  version?: string;
  error?: string;
  path?: string;
  custom?: boolean;
  supportsEffort?: boolean;
  supportsCapabilities?: boolean;
};
export type ChatDesign = { doc: Circuit; pcb?: PCB | null; pcbSchematic?: Circuit };
type QueuedMessage = {
  id: string;
  text: string;
  fromEdit: boolean;
  references: readonly DraftReference[];
  annotations: AgentAnnotation[];
  files: AgentFile[];
  provider: string;
  model: string;
  effort: ReasoningEffort | undefined;
  deepseekReasoningEffort?: string;
  approvalMode: 'review' | 'auto';
};
type RetrySubmission = { source: 'retry'; message: Message; originalCount: number };
type Submission =
  { source: 'draft' } | { source: 'queue'; message: QueuedMessage } | RetrySubmission;

type NativeContinuation = {
  sessionId: string;
  nativeSessionOwner: string;
  continuation: string;
  lastMessageId: string;
  steered?: {
    provider: string;
    model: string;
    allAccepted: boolean;
    messages?: readonly Message[];
  };
};

function releaseNativeContinuation(record: NativeContinuation | undefined) {
  if (!record) return;
  const { sessionId, nativeSessionOwner, continuation } = record;
  void api('chat/continuation/close', {
    method: 'POST',
    body: JSON.stringify({ sessionId, nativeSessionOwner, continuation }),
  }).catch(() => {});
}

const readingScrollAreas = [
  '.agent-process-body',
  '.agent-process-text',
  '.agent-code-block > pre',
  '.agent-math-scroll',
  '.tool-preview-reader',
  '.agent-questions textarea',
  '.agent-question-dock',
  '.agent-questions[data-docked] .agent-question-body',
  '.agent-question-archive-body',
  '.agent-question-answers',
  '.agent-diagnostic-text',
].join(', ');

const attentionActions = [
  '.agent-turn-changes :is(summary, button)',
  '.agent-turn-reads :is(summary, button)',
  '.agent-attention-navigation button',
  '.agent-message-retry',
  '.chat-jump-latest',
  '.proposal-apply',
  '.agent-question-locate',
  '.suggestion',
  '.agent-user-reference',
].join(', ');

const maxDraftLength = 16000;
const maxSteeringInputs = 32;
const latestRevealDistance = 160;
const transcriptEndTolerance = 2;
const generationStoppedText = 'Generation stopped';
const generationStoppedMessage = `${generationStoppedText}.`;

function attachmentCount(message: Message) {
  return (message.annotations?.length ?? 0) + (message.files?.length ?? 0);
}

function canRetryReply(reply: Message | undefined) {
  return (
    reply?.role === 'assistant' && (reply.outcome === 'failed' || reply.outcome === 'cancelled')
  );
}

function distanceFromTranscriptEnd(element: HTMLElement) {
  return element.scrollHeight - element.scrollTop - element.clientHeight;
}

type LatestPlacement = number | 'occluded';

function latestPlacementFor(rects: readonly DOMRect[], container: HTMLElement): LatestPlacement {
  const layer = container.querySelector('.chat-scroll-controls');
  const button = layer?.querySelector('button');
  if (!rects.length || !layer || !button) return 0;
  const anchor = layer.getBoundingClientRect().top;
  const bounds = button.getBoundingClientRect();
  const gap = 6;
  const viewportTop = Math.max(0, container.getBoundingClientRect().top);
  const blockers = rects.filter(
    (rect) =>
      rect.width > 0 &&
      rect.height > 0 &&
      rect.left < bounds.right &&
      rect.right > bounds.left &&
      rect.bottom > viewportTop &&
      rect.top < anchor,
  );
  let top = anchor - bounds.height;
  for (const rect of blockers.sort((a, b) => b.bottom - a.bottom)) {
    if (rect.top < top + bounds.height + gap && rect.bottom > top - gap)
      top = rect.top - bounds.height - gap;
  }
  if (top < viewportTop) return document.activeElement === button ? 0 : 'occluded';
  return Math.ceil(anchor - bounds.height - top);
}

function readingScrollArea(target: Element) {
  let area = target.closest(readingScrollAreas);
  while (area) {
    if (area.scrollHeight > area.clientHeight + 1 || area.scrollWidth > area.clientWidth + 1)
      return area;
    area = area.parentElement?.closest(readingScrollAreas) ?? null;
  }
  return null;
}

export default function Chat({
  doc,
  pcb,
  pcbSchematic,
  hasDesign = Boolean(doc.parts.length || pcb?.footprints.length),
  getDesign,
  agents,
  provider,
  effort,
  setEffort,
  deepseekReasoning,
  setDeepSeekReasoning,
  approvalMode,
  setApprovalMode,
  model,
  setModel,
  messages,
  setMessages,
  onSettings,
  onApply,
  active,
  workbenchSuspended = false,
  sessionId,
  conversationTitle,
  requestTitle = false,
  onSuggestedTitle,
  sidebarVisible,
  input,
  references = [],
  getReferencePages,
  sheetDetails,
  onLocateReference,
  onNewSession,
  projectClosing,
  setInput,
  onRunningChange,
  annotations,
  setAnnotations,
  files = [],
  setFiles,
  getWorkspaceContext,
  capabilities,
  onLocateChange,
  onOpenRead,
  readingScope,
}: CompletionProps & {
  doc: Circuit;
  pcb?: PCB | null;
  pcbSchematic?: Circuit;
  hasDesign?: boolean;
  getDesign?: () => ChatDesign;
  agents: Agent[];
  provider: string;
  effort: ReasoningEffort;
  setEffort: (value: ReasoningEffort) => void;
  deepseekReasoning?: DeepSeekReasoningPreference;
  setDeepSeekReasoning?: (value: DeepSeekReasoningPreference) => void;
  approvalMode: 'review' | 'auto';
  setApprovalMode: (value: 'review' | 'auto') => void;
  model: string;
  setModel: (value: string) => void;
  messages: Message[];
  setMessages: React.Dispatch<React.SetStateAction<Message[]>>;
  onSettings: () => void;
  onApply: (ops: Operation[], basis?: string) => boolean;
  active: boolean;
  workbenchSuspended?: boolean;
  sessionId: string;
  conversationTitle: string;
  requestTitle?: boolean;
  onSuggestedTitle?: (title: string, messageId: string) => void;
  sidebarVisible?: boolean;
  input: string;
  onLocateReference?: (reference: DesignReference) => void;
  onRunningChange: (id: string, running: boolean) => void;
  files?: AgentFile[];
  setFiles?: (files: AgentFile[]) => void;
  annotations: AgentAnnotation[];
  setAnnotations: (annotations: AgentAnnotation[]) => void;
  getWorkspaceContext?: (
    signal: AbortSignal,
    bridged: boolean,
  ) => AgentWorkspaceContext | Promise<AgentWorkspaceContext>;
  capabilities?: AgentCapabilities;
  onLocateChange?: LocateChange;
  onOpenRead?: (citation: FileCitation) => void;
  readingScope?: ReadingScope;
}) {
  const [busy, setBusy] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [streamedText, setStreamedText] = useState('');
  const [turnStatus, setTurnStatus] = useState<string>();
  const [contextUsage, setContextUsage] = useState<AgentComposerProps['contextUsage']>();
  const [compactedTurns, setCompactedTurns] = useState<Set<string>>(() => new Set());
  const [liveModel, setLiveModel] = useState('');
  const [startedAt, setStartedAt] = useState(0);
  const [sendError, setSendError] = useState('');
  const agentSettings = useAgentSettings();
  const followUpMode = agentSettings.settings.followUpMode;
  const [queued, setQueued] = useState<QueuedMessage[]>([]);
  const queue = useRef<QueuedMessage[]>([]);
  const [queuePaused, setQueuePaused] = useState(false);
  const paused = useRef(false);
  const [inputTarget, setInputTarget] = useState<Extract<
    import('@/lib/agent/chat-stream').ChatEvent,
    { type: 'input-ready' }
  > | null>(null);
  const [steering, setSteering] = useState(false);
  const steeringRequest = useRef<{
    runId: string;
    requestId: string;
    prompt: string;
    queuedId?: string;
  } | null>(null);
  const steeringItems = useRef(new Map<string, string>());
  const unacknowledgedInputs = useRef(new Set<string>());
  const steeringPending = useRef(false);
  const turnSettings = useRef<Pick<QueuedMessage, 'provider' | 'model' | 'effort'> | null>(null);
  const nativeOwner = useRef<string | undefined>(undefined);
  const nativeContinuation = useRef<NativeContinuation | undefined>(undefined);
  function sameAgent(item: QueuedMessage) {
    return (
      item.provider === turnSettings.current?.provider &&
      item.model === turnSettings.current.model &&
      item.effort === turnSettings.current.effort
    );
  }
  const inputLatest = useRef({ input, references });
  inputLatest.current = { input, references };
  const mounted = useRef(true);
  function updateQueue(next: QueuedMessage[]) {
    queue.current = next;
    setQueued(next);
  }
  function pauseQueue(value: boolean) {
    paused.current = value;
    setQueuePaused(value);
  }
  const [toolCalls, setToolCalls] = useState<AgentToolActivity[]>([]);
  const [turnChanges, setTurnChanges] = useState(new Map<string, AgentDesignChange[]>());
  function recordChange(messageId: string, change: AgentDesignChange) {
    setTurnChanges((turns) =>
      new Map(turns).set(messageId, [...(turns.get(messageId) ?? []), change]),
    );
  }
  const [turnReads, setTurnReads] = useState(new Map<string, readonly FileRead[]>());
  const [processEntries, setProcessEntries] = useState<AgentProcessEntry[]>([]);
  const [activityAnchors, setActivityAnchors] = useState<ActivityAnchor[]>([]);
  useEffect(() => {
    const retained = new Set([
      ...toolCalls.map((item) => JSON.stringify([item.messageId, 'tool', item.id])),
      ...processEntries.map((item) => JSON.stringify([item.messageId, 'process', item.id])),
    ]);
    // An older effect must not prune anchors added by a newer streamed event.
    const expired = new Set(
      activityAnchors.filter(
        (item) => !retained.has(JSON.stringify([item.messageId, item.kind, item.id])),
      ),
    );
    if (expired.size) setActivityAnchors((items) => items.filter((item) => !expired.has(item)));
  }, [toolCalls, processEntries, activityAnchors]);
  const [questions, setQuestions] = useState<
    (Pick<AgentQuestionRequest, 'requestId' | 'questions'> & {
      messageId: string;
      closed?: boolean;
      delivery: 'pending' | 'sending' | 'sent';
    })[]
  >([]);
  const activeQuestions = questions.filter((item) => item.messageId === activeId && !item.closed);
  const pendingQuestions = activeQuestions.filter((item) => item.delivery === 'pending');
  const questionState = pendingQuestions.length
    ? 'waiting'
    : activeQuestions.some((item) => item.delivery === 'sending')
      ? 'sending'
      : undefined;
  const questionRequests = useRef(new Map<string, AgentQuestionRequest>());
  const [questionDock, setQuestionDock] = useState<HTMLDivElement | null>(null);
  const answering = useRef(new Set<string>());
  const [showLatest, setShowLatest] = useState(false);
  const [commandReviews, setCommandReviews] = useState<
    {
      messageId: string;
      command: AgentCommandReview;
      description: string;
      host: AgentCapabilities;
      status: 'pending' | 'applying' | 'applied' | 'rejected' | 'failed' | 'cancelled';
    }[]
  >([]);
  const reviewControls = useRef(new Map<string, AbortController>());
  const pendingReviews = useMemo(() => {
    const ids = new Set(messages.map((message) => message.id));
    return commandReviews.filter((item) => item.status === 'pending' && ids.has(item.messageId));
  }, [commandReviews, messages]);
  const reviewClaims = useRef(new Set<string>());
  const reviewSizes = useRef(new Map<string, number>());
  const approvalLatest = useRef(approvalMode);
  approvalLatest.current = approvalMode;
  const currentBasis = useMemo(
    () => (annotations.length ? circuitFingerprint(doc) : ''),
    [doc, annotations.length],
  );
  const layoutSchematic = pcbSchematic || doc;
  const layoutContext = useMemo(
    () => (annotations.length && pcb ? layoutAnnotationContext(pcb, layoutSchematic) : undefined),
    [pcb, layoutSchematic, annotations.length],
  );
  const follow = useRef(true);
  const reading = useRef<'interaction' | 'scroll' | null>(null);
  const selectingReply = useRef(false);
  const scroll = useRef<HTMLDivElement>(null);
  const attentionClearance = useRef<HTMLDivElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const updateLatestVisibility = useCallback((element: HTMLElement) => {
    const minimum =
      reading.current === 'interaction' ? transcriptEndTolerance : latestRevealDistance;
    const last = transcript.current?.lastElementChild;
    if (!last || distanceFromTranscriptEnd(element) < minimum) {
      setShowLatest(false);
      return;
    }
    // Measure the last entry separately from the space reserved around the transcript.
    const viewportBottom =
      element.getBoundingClientRect().top + element.clientTop + element.clientHeight;
    setShowLatest(last.getBoundingClientRect().bottom - viewportBottom >= minimum);
  }, []);
  const pauseFollowing = useCallback(
    (reason: 'interaction' | 'scroll' | 'selection') => {
      if (reason === 'interaction' || (reason === 'scroll' && !reading.current))
        reading.current = reason;
      follow.current = false;
      if (reason === 'interaction' && scroll.current) updateLatestVisibility(scroll.current);
    },
    [updateLatestVisibility],
  );
  const controller = useRef<AbortController | null>(null);
  const applyLatest = useRef(onApply);
  applyLatest.current = onApply;
  const allowFollowing = useCallback(() => {
    reading.current = null;
    const element = scroll.current;
    if (
      element &&
      !selectingReply.current &&
      distanceFromTranscriptEnd(element) < transcriptEndTolerance
    ) {
      follow.current = true;
      setShowLatest(false);
    }
  }, []);
  const composerInput = useRef<HTMLTextAreaElement>(null);
  const retiredReviewFocus = useRef<string | null>(null);
  const retainReviewFocus = useCallback((messageId: string) => {
    retiredReviewFocus.current = messageId;
  }, []);
  const restoreDraftFocus = useRef<'draft' | 'focused-draft' | 'focused-draft-start' | null>(null);
  // Edit can precede the turn's continuation and survive clearing and undoing text.
  const draftFromEdit = useRef(false);
  const recalledDraft = useRef<{
    id: string;
    text: string;
    annotations: AgentAnnotation[];
    files: AgentFile[];
  } | null>(null);
  const draftComposing = useRef(false);
  const compositionTarget = useRef<EventTarget | null>(null);
  const agent = agents.find((a) => a.id === provider);
  const composerModel = useComposerModel({
    provider,
    available: Boolean(agent?.available),
    effort,
    deepseekReasoning,
    model,
    observedModel: (
      (busy ? liveModel : '') ||
      messages.findLast((message) => message.provider === provider && message.model)?.model ||
      ''
    ).split(' · ')[0],
  });
  const presentationActive = active && sidebarVisible !== false;
  // Only a turn started in this mounted session can notify. Restored messages
  // and unresolved reviews from earlier turns must never trigger delivery.
  const [turnId, setTurnId] = useState<string>();
  const settled = !activeId && turnId ? messages.findLast((item) => item.id === turnId) : undefined;
  const pendingProposal = useMemo(() => {
    if (settled?.outcome !== 'completed' || settled.applied) return false;
    try {
      return Boolean(extractProposal(settled.text));
    } catch {
      return false;
    }
  }, [settled]);
  const needsReview =
    pendingProposal || pendingReviews.some((review) => review.messageId === turnId);
  const reviewNotice = settled?.outcome ? 'completed-review' : 'review';
  useAgentNotifications(
    sessionId,
    Boolean(agentSettings.settings.turnNotifications && !workbenchSuspended),
    presentationActive,
    turnId,
    settled?.outcome === 'cancelled'
      ? undefined
      : questionState === 'waiting'
        ? 'question'
        : needsReview
          ? reviewNotice
          : settled?.outcome,
  );
  const [readingFiles, setReadingFiles] = useState(false);
  const submitting = steering || readingFiles || !agentSettings.ready;
  const showRetry =
    presentationActive && !workbenchSuspended && !busy && (!queued.length || queuePaused);
  const fileReadPending = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => fileReadPending.current?.abort(), []);
  const hasAttachments = !!(annotations.length || files.length);
  async function attachFiles(selection: File[]) {
    if (
      !setFiles ||
      !selection.length ||
      !presentationActive ||
      workbenchSuspended ||
      fileReadPending.current ||
      draftComposing.current
    )
      return;
    const control = new AbortController();
    fileReadPending.current = control;
    setReadingFiles(true);
    setSendError('');
    try {
      const next = await readAgentFiles(files, selection, control.signal);
      if (mounted.current) setFiles(next);
    } catch (error) {
      if (mounted.current) setSendError((error as Error).message);
    } finally {
      fileReadPending.current = null;
      if (mounted.current) setReadingFiles(false);
    }
  }
  const agentWorking = busy && questionState !== 'waiting';
  const [latestPlacement, setLatestPlacement] = useState<LatestPlacement>(0);
  const placeLatestControl = useCallback((element: HTMLElement, selection: Selection | null) => {
    const range =
      selection && !selection.isCollapsed && selection.rangeCount > 0
        ? selection.getRangeAt(0)
        : undefined;
    const rects = range?.intersectsNode(element) ? Array.from(range.getClientRects()) : [];
    setLatestPlacement(latestPlacementFor(rects, element));
  }, []);
  useLayoutEffect(() => {
    if (presentationActive && showLatest && scroll.current)
      placeLatestControl(scroll.current, window.getSelection());
  }, [presentationActive, showLatest, agentWorking, placeLatestControl]);
  useEffect(() => {
    const container = scroll.current;
    if (!presentationActive || !container) return;
    const pause = () => pauseFollowing('interaction');
    container.addEventListener(panelFindRevealEvent, pause);
    return () => container.removeEventListener(panelFindRevealEvent, pause);
  }, [presentationActive, pauseFollowing]);
  const retainLatestControl = useRetiringConversationControl(presentationActive, () => {
    composerInput.current?.focus({ preventScroll: true });
  });
  const retainScopeControl = useRetiringConversationControl(presentationActive, () => {
    composerInput.current?.focus({ preventScroll: true });
  });
  function revealAttention(container: HTMLElement, card: HTMLElement, target: HTMLElement) {
    pauseFollowing('interaction');
    target.focus({ preventScroll: true });
    const bounds = container.getBoundingClientRect();
    const clearance =
      Number.parseFloat(getComputedStyle(container).paddingBottom) +
      (attentionClearance.current?.getBoundingClientRect().height ?? 0);
    const available = container.clientHeight - clearance;
    const cardBounds = card.getBoundingClientRect();
    const view = cardBounds.height <= available ? cardBounds : target.getBoundingClientRect();
    const top = bounds.top + container.clientTop;
    if (view.top < top) container.scrollTop += view.top - top;
    else if (view.bottom > top + available) container.scrollTop += view.bottom - top - available;
  }
  function attentionComposing() {
    return (
      draftComposing.current ||
      Boolean(compositionTarget.current && compositionTarget.current === document.activeElement)
    );
  }
  function guardAttentionKey(event: KeyboardEvent<HTMLElement>) {
    // Review moves focus to Apply. Holding Enter must never approve the command.
    if (
      (event.nativeEvent.isComposing ||
        event.keyCode === 229 ||
        attentionComposing() ||
        (event.repeat && (event.key === 'Enter' || event.key === ' '))) &&
      event.target instanceof Element &&
      event.target.closest(attentionActions)
    ) {
      event.preventDefault();
      event.stopPropagation();
    }
  }
  function navigateReview() {
    const container = scroll.current;
    if (!presentationActive || attentionComposing() || !container) return;
    for (const item of pendingReviews) {
      const card = container.querySelector<HTMLElement>(
        `[data-tool-status="review"][data-review-id="${CSS.escape(item.command.id)}"]`,
      );
      const target = card?.querySelector<HTMLButtonElement>(
        '.proposal-apply:not(.tool-reject):not(:disabled):not([aria-disabled="true"])',
      );
      if (!card || !target?.getClientRects().length) continue;
      revealAttention(container, card, target);
      return;
    }
  }
  function focusAttentionComposer() {
    if (presentationActive) composerInput.current?.focus({ preventScroll: true });
  }
  const focusDraftEnd = useCallback(() => {
    const field = composerInput.current;
    if (!presentationActive || !field) return;
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
    field.scrollTop = field.scrollHeight;
  }, [presentationActive]);
  const canRestoreDraft = useCallback(
    () =>
      presentationActive &&
      !steeringPending.current &&
      !steeringRequest.current &&
      !draftComposing.current &&
      !fileReadPending.current &&
      !restoreDraftFocus.current,
    [presentationActive],
  );
  const restoreMessageDraft = useCallback(
    (message: Message | undefined, source: 'edit' | 'older' | 'newer' | 'first') => {
      const text = message?.text ?? '';
      const restoredAnnotations = structuredClone(message?.annotations ?? []);
      const restoredFiles = structuredClone(message?.files ?? []);
      draftFromEdit.current = source === 'edit';
      recalledDraft.current =
        source !== 'edit' && message
          ? { id: message.id, text, annotations: restoredAnnotations, files: restoredFiles }
          : null;
      composerInput.current?.focus({ preventScroll: true });
      restoreDraftFocus.current = source === 'older' ? 'focused-draft-start' : 'focused-draft';
      setInput(text, message?.references);
      setAnnotations(restoredAnnotations);
      setFiles?.(restoredFiles);
      setSendError('');
    },
    [setInput, setAnnotations, setFiles],
  );
  const emptyDraft = useCallback(
    () =>
      !inputLatest.current.input.length &&
      !composerInput.current?.value.length &&
      !hasAttachments &&
      !fileReadPending.current,
    [hasAttachments],
  );
  const editMessage = useCallback(
    (messageId: string) => {
      const message = messages.find((item) => item.id === messageId && item.role === 'user');
      if (message && canRestoreDraft() && emptyDraft()) restoreMessageDraft(message, 'edit');
    },
    [messages, canRestoreDraft, emptyDraft, restoreMessageDraft],
  );
  const canEditMessage =
    presentationActive &&
    !input.length &&
    !hasAttachments &&
    !readingFiles &&
    !steering &&
    !steeringRequest.current;
  const recalled = recalledDraft.current;
  const browsingHistory =
    recalled?.text === input &&
    recalled.annotations === annotations &&
    (!setFiles || recalled.files === files);
  function stepDraftHistory(direction: -1 | 1) {
    if (!canRestoreDraft()) return false;
    const history = messages.filter(
      (message) =>
        message.role === 'user' &&
        (message.text || message.annotations?.length || message.files?.length),
    );
    const current =
      browsingHistory && recalledDraft.current === recalled
        ? history.findIndex((message) => message.id === recalled.id)
        : -1;
    if (current < 0 && (direction === 1 || !emptyDraft())) return false;
    const next = current < 0 ? history.length - 1 : current + direction;
    if (next < 0) return false;
    restoreMessageDraft(history[next], current < 0 ? 'first' : direction < 0 ? 'older' : 'newer');
    return true;
  }
  useLayoutEffect(() => {
    if (!presentationActive || !browsingHistory) recalledDraft.current = null;
  }, [presentationActive, browsingHistory]);
  useLayoutEffect(() => {
    const messageId = retiredReviewFocus.current;
    if (!messageId) return;
    retiredReviewFocus.current = null;
    if (!presentationActive || document.activeElement !== document.body) return;
    const message = scroll.current?.querySelector<HTMLElement>(
      `.message[data-message-id="${CSS.escape(messageId)}"]`,
    );
    const target =
      message?.querySelector<HTMLElement>(
        '[data-tool-status="review"] .tool-actions > .proposal-apply:not(.tool-reject)',
      ) ||
      message?.querySelector<HTMLElement>('.agent-process > summary') ||
      composerInput.current;
    if (target?.getClientRects().length) target.focus({ preventScroll: true });
  });
  useLayoutEffect(() => {
    const request = restoreDraftFocus.current;
    if (!request) return;
    restoreDraftFocus.current = null;
    const field = composerInput.current;
    if (request !== 'draft' && document.activeElement !== field) return;
    if (request === 'focused-draft-start') {
      if (!presentationActive || !field) return;
      field.setSelectionRange(0, 0);
      field.scrollTop = 0;
    } else focusDraftEnd();
  }, [focusDraftEnd, input, annotations, files, queued, presentationActive]);
  useLayoutEffect(() => {
    // Follow within the conversation only; never scroll the editor's ancestors.
    if (presentationActive && follow.current && scroll.current)
      scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [messages, streamedText, toolCalls, processEntries, questions, presentationActive]);
  useEffect(() => {
    const element = scroll.current;
    if (!presentationActive || !element) return;
    let placementFrame = 0;
    const schedulePlacement = () => {
      if (placementFrame || window.getSelection()?.isCollapsed !== false) return;
      placementFrame = requestAnimationFrame(() => {
        placementFrame = 0;
        placeLatestControl(element, window.getSelection());
      });
    };
    const update = () => {
      const selection = window.getSelection();
      placeLatestControl(element, selection);
      selectingReply.current = Boolean(
        selection &&
        !selection.isCollapsed &&
        selection.rangeCount > 0 &&
        selection.getRangeAt(0).intersectsNode(element),
      );
      if (selectingReply.current) {
        pauseFollowing('selection');
      }
    };
    document.addEventListener('selectionchange', update);
    element.addEventListener('scroll', schedulePlacement, { capture: true, passive: true });
    window.addEventListener('scroll', schedulePlacement, { passive: true });
    window.addEventListener('resize', schedulePlacement);
    const observer = new ResizeObserver(() => {
      if (follow.current) element.scrollTop = element.scrollHeight;
      updateLatestVisibility(element);
      schedulePlacement();
    });
    observer.observe(element);
    // Follow the full transcript height, including space added around rendered content.
    if (transcript.current) observer.observe(transcript.current, { box: 'border-box' });
    update();
    return () => {
      document.removeEventListener('selectionchange', update);
      element.removeEventListener('scroll', schedulePlacement, true);
      window.removeEventListener('scroll', schedulePlacement);
      window.removeEventListener('resize', schedulePlacement);
      observer.disconnect();
      cancelAnimationFrame(placementFrame);
      selectingReply.current = false;
      setLatestPlacement(0);
    };
  }, [presentationActive, pauseFollowing, placeLatestControl, updateLatestVisibility]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.current?.abort();
      releaseNativeContinuation(nativeContinuation.current);
      nativeContinuation.current = undefined;
      for (const control of reviewControls.current.values()) control.abort();
    };
  }, []);
  useEffect(() => {
    const ids = new Set(messages.map((message) => message.id));
    setCompactedTurns((turns) =>
      turns.size ? new Set([...turns].filter((id) => ids.has(id))) : turns,
    );
    setToolCalls((items) => items.filter((item) => ids.has(item.messageId)));
    setTurnChanges((turns) => {
      if (Array.from(turns.keys()).every((id) => ids.has(id))) return turns;
      return new Map([...turns].filter(([id]) => ids.has(id)));
    });
    setTurnReads((turns) => {
      if (Array.from(turns.keys()).every((id) => ids.has(id))) return turns;
      return new Map([...turns].filter(([id]) => ids.has(id)));
    });
    setProcessEntries((items) => items.filter((item) => ids.has(item.messageId)));
    setQuestions((items) => items.filter((item) => ids.has(item.messageId)));
    setCommandReviews((items) =>
      items.filter((item) => {
        if (ids.has(item.messageId)) return true;
        reviewSizes.current.delete(item.command.id);
        reviewClaims.current.delete(item.command.id);
        return false;
      }),
    );
  }, [messages]);
  useEffect(() => {
    onRunningChange(sessionId, busy);
    return () => onRunningChange(sessionId, false);
  }, [busy, sessionId, onRunningChange]);
  function stopGeneration() {
    pauseQueue(true);
    const control = controller.current;
    if (!control || control.signal.aborted) return;
    control.abort();
  }
  const sendLatest = useRef(send);
  sendLatest.current = send;
  useLayoutEffect(() => {
    // Keep the committed transcript by reference before a queued Send can run.
    const record = nativeContinuation.current;
    if (!busy && record?.steered?.allAccepted && messages.at(-1)?.id === record.lastMessageId)
      record.steered.messages ??= messages;
  }, [busy, messages]);
  useEffect(() => {
    if (!workbenchSuspended) return;
    releaseNativeContinuation(nativeContinuation.current);
    nativeContinuation.current = undefined;
    if (controller.current || queue.current.length) pauseQueue(true);
    controller.current?.abort();
    for (const control of reviewControls.current.values()) control.abort();
  }, [workbenchSuspended]);
  useEffect(() => {
    if (
      mounted.current &&
      !workbenchSuspended &&
      !busy &&
      !paused.current &&
      !queuePaused &&
      queued.length &&
      !controller.current
    )
      void sendLatest.current({ source: 'queue', message: queued[0] });
  }, [busy, queuePaused, queued, workbenchSuspended]);

  async function steerMessage(prompt: string, queuedId?: string) {
    const control = controller.current;
    if (!inputTarget || !control || control.signal.aborted || steeringPending.current) return;
    if (queuedId) {
      const item = queue.current.find((entry) => entry.id === queuedId);
      if (
        !item ||
        item.annotations.length ||
        item.files.length ||
        item.references.length ||
        !sameAgent(item)
      )
        return;
    }
    const previous = steeringRequest.current;
    const request =
      previous?.runId === inputTarget.runId &&
      previous.prompt === prompt &&
      previous.queuedId === queuedId
        ? previous
        : {
            runId: inputTarget.runId,
            requestId: crypto.randomUUID(),
            prompt,
            queuedId,
          };
    if (
      queuedId &&
      !steeringItems.current.has(request.requestId) &&
      steeringItems.current.size >= maxSteeringInputs
    )
      return setSendError('The steering limit for this run has been reached.');
    steeringRequest.current = request;
    if (queuedId) steeringItems.current.set(request.requestId, queuedId);
    // Track drafts and queued inputs before delivery can race completion. One
    // more ID than the bridge can accept already rules out full acknowledgment.
    if (unacknowledgedInputs.current.size <= maxSteeringInputs)
      unacknowledgedInputs.current.add(request.requestId);
    steeringPending.current = true;
    setSteering(true);
    setSendError('');
    try {
      await api('chat/steer', {
        method: 'POST',
        signal: control.signal,
        body: JSON.stringify({
          runId: request.runId,
          requestId: request.requestId,
          prompt,
          sessionId,
          token: inputTarget.token,
        }),
      });
    } catch (error) {
      if (!control.signal.aborted && steeringRequest.current?.requestId === request.requestId) {
        if (queuedId) pauseQueue(true);
        if ((error as { code?: string }).code === 'OPENPE_STEER_REJECTED') {
          steeringItems.current.delete(request.requestId);
          steeringRequest.current = null;
        }
        setSendError((error as Error).message);
      }
    } finally {
      steeringPending.current = false;
      if (mounted.current) setSteering(false);
    }
  }

  function canSteerDraft() {
    return (
      followUpMode === 'steer' &&
      busy &&
      Boolean(inputTarget) &&
      !controller.current?.signal.aborted &&
      !references.length &&
      !hasAttachments &&
      !readingFiles
    );
  }

  function clearSubmittedDraft() {
    draftFromEdit.current = false;
    setInput('');
    setAnnotations([]);
    setFiles?.([]);
  }

  function captureReferences(refs: readonly DraftReference[]) {
    if (!refs.length) return;
    if (!getReferencePages || !getWorkspaceContext)
      throw new Error('Open the project before sending design references.');
    return resolveDesignTargets(getReferencePages(), refs).map(({ reference }) => reference);
  }

  const currentSettings = {
    provider,
    approvalMode,
    ...composerModel.request,
    model: composerModel.request.model ?? '',
  };
  async function submit(retry?: RetrySubmission) {
    if (
      submitting ||
      composerModel.submissionBlocked ||
      steeringPending.current ||
      fileReadPending.current
    )
      return;
    if (retry) {
      // Resume claims the queue synchronously, before its dispatch effect starts.
      if (
        !showRetry ||
        controller.current ||
        (queue.current.length && !paused.current) ||
        attentionComposing()
      )
        return;
      focusAttentionComposer();
    }
    if (retry || (!controller.current && !busy && !queue.current.length)) {
      if (!queue.current.length) pauseQueue(false);
      return send(retry ?? { source: 'draft' });
    }
    if (!input.trim() && !hasAttachments) return;
    if (input.length > maxDraftLength)
      return setSendError('Messages are limited to 16,000 characters.');
    let queuedReferences: readonly DraftReference[];
    try {
      validateAnnotations(annotations);
      validateAgentFiles(files);
      queuedReferences = submittedReferences(input, references);
      captureReferences(queuedReferences);
    } catch (error) {
      setSendError((error as Error).message);
      return;
    }
    if (canSteerDraft()) return steerMessage(input.trim());
    if (queue.current.length >= 16)
      return setSendError(
        'The message queue is full. Remove a queued message before adding another.',
      );
    updateQueue([
      ...queue.current,
      {
        id: crypto.randomUUID(),
        text: input.trim(),
        fromEdit: draftFromEdit.current,
        references: queuedReferences,
        annotations: structuredClone(annotations),
        files: structuredClone(files),
        ...currentSettings,
      },
    ]);
    clearSubmittedDraft();
    setSendError('');
  }

  async function send(submission: Submission) {
    if (workbenchSuspended || busy || controller.current) return;
    const pending = submission.source === 'queue' ? submission.message : undefined;
    const {
      provider: turnProvider,
      model: turnModel,
      approvalMode: turnApproval,
      effort: resolvedEffort,
      deepseekReasoningEffort,
    } = pending ?? currentSettings;
    const message =
      submission.source === 'draft'
        ? { text: input.trim(), annotations, files }
        : submission.message;
    const { text: submittedText } = message;
    let { files: sentFiles = [], annotations: sentAnnotations = [] } = message;
    if (submission.source === 'retry') {
      if (
        attachmentCount(submission.message) !== submission.originalCount ||
        (!submittedText && !submission.originalCount)
      )
        return setSendError(
          'The original attachments are unavailable. Attach them again in a new message.',
        );
    } else if (!submittedText && !sentAnnotations.length && !sentFiles.length) return;
    if (!agents.find((item) => item.id === turnProvider)?.available) {
      if (pending) {
        pauseQueue(true);
        setSendError('The queued Agent is unavailable. Check Agent connections before resuming.');
      }
      onSettings();
      return;
    }
    // Capture the live design once at submission. Empty retained conversations
    // need no render or document fingerprint when an editor transaction changes.
    let submitted: ChatDesign;
    try {
      submitted = getDesign?.() ?? { doc, pcb, pcbSchematic };
    } catch (error) {
      if (pending) pauseQueue(true);
      setSendError((error as Error).message);
      return;
    }
    const submittedDoc = submitted.doc;
    const submittedLayout = submitted.pcb
      ? layoutAnnotationContext(submitted.pcb, submitted.pcbSchematic ?? submittedDoc)
      : undefined;
    let workspace: AgentWorkspaceContext | undefined;
    let sentReferences: readonly DraftReference[];
    let referenceContext: ReferenceContext[] | undefined;
    try {
      validateAnnotations(sentAnnotations);
      validateAgentFiles(sentFiles);
      if (submission.source === 'retry') {
        sentAnnotations = structuredClone(sentAnnotations);
        sentFiles = structuredClone(sentFiles);
      }
      sentReferences =
        submission.source === 'draft'
          ? submittedReferences(input, references)
          : (submission.message.references ?? []);
      referenceContext = captureReferences(sentReferences);
      if (submittedText.length > maxDraftLength)
        throw new Error('Messages are limited to 16,000 characters.');
    } catch (e) {
      if (pending) pauseQueue(true);
      setSendError(
        submission.source === 'retry'
          ? `Cannot retry this message. ${(e as Error).message}`
          : (e as Error).message,
      );
      return;
    }
    setSendError('');
    const prompt =
      submittedText ||
      (sentFiles.length
        ? 'Review the attached files and any design annotations.'
        : 'Review the attached design annotations.');
    const fromEdit = pending?.fromEdit ?? (submission.source === 'draft' && draftFromEdit.current);
    if (pending) updateQueue(queue.current.filter((item) => item.id !== pending.id));
    else if (submission.source === 'draft') clearSubmittedDraft();
    setBusy(true);
    const id = crypto.randomUUID();
    setTurnId(id);
    const basis = circuitFingerprint(submittedDoc);
    setMessages((m) => [
      ...m,
      {
        id: crypto.randomUUID(),
        role: 'user',
        text: submittedText,
        ...(sentReferences.length ? { references: sentReferences } : {}),
        ...(sentFiles.length ? { files: sentFiles } : {}),
        ...(sentAnnotations.length ? { annotations: sentAnnotations } : {}),
      },
      { id, role: 'assistant', text: '', basis, provider: turnProvider },
    ]);
    const control = new AbortController();
    controller.current = control;
    steeringItems.current.clear();
    unacknowledgedInputs.current.clear();
    steeringRequest.current = null;
    turnSettings.current = { provider: turnProvider, model: turnModel, effort: resolvedEffort };
    const started = performance.now();
    setStartedAt(started);
    setActiveId(id);
    setStreamedText('');
    setContextUsage(undefined);
    setTurnStatus('Preparing context…');
    questionRequests.current.clear();
    setLiveModel('');
    selectingReply.current = false;
    reading.current = null;
    follow.current = true;
    setShowLatest(false);
    let text = '',
      failure = '',
      compacted = false,
      done = false;
    let outcome = 'failed' as ChatOutcome;
    const nativeSessionOwner = (nativeOwner.current ??= crypto.randomUUID());
    let priorContinuation = nativeContinuation.current;
    nativeContinuation.current = undefined;
    const steered = priorContinuation?.steered;
    const replayAfterSteering =
      steered &&
      (!steered.allAccepted ||
        fromEdit ||
        steered.provider !== turnProvider ||
        steered.model !== turnModel ||
        !steered.messages ||
        !sameChatHistory(steered.messages, messages));
    if (
      priorContinuation &&
      (priorContinuation.sessionId !== sessionId ||
        messages.at(-1)?.id !== priorContinuation.lastMessageId ||
        replayAfterSteering)
    ) {
      releaseNativeContinuation(priorContinuation);
      priorContinuation = undefined;
    }
    let receivedContinuation: NativeContinuation | undefined;
    const acceptedInputIds: string[] = [];
    let timings: ChatTimings = {};
    let responseModel = '';
    let usageModel = turnModel;
    let latestUsage: AgentComposerProps['contextUsage'];
    const clearUsage = () => {
      latestUsage = undefined;
      setContextUsage(undefined);
    };
    let flushTimer: ReturnType<typeof setTimeout> | undefined;
    // Paint only the latest text and usage in each batch, including usage-only updates.
    const scheduleFlush = () => {
      flushTimer ??= setTimeout(() => {
        flushTimer = undefined;
        setStreamedText(text);
        setContextUsage(latestUsage);
      }, 40);
    };
    const runtime = capabilities;
    const handledRequests = new Set<string>();
    const anchorActivity = (kind: ActivityAnchor['kind'], activityId: string) => {
      const offset = responseText(text).length;
      setStreamedText(text);
      setActivityAnchors((items) =>
        items.some((item) => item.messageId === id && item.kind === kind && item.id === activityId)
          ? items
          : [...items, { messageId: id, kind, id: activityId, offset }],
      );
    };
    let reviewCount = 0;
    const pendingLifecycleActions = new Set<Promise<void>>();
    const readDeliveries: Promise<unknown>[] = [];
    const capabilityRequest = async (event: AgentCapabilityRequest) => {
      if (
        event.sessionId !== sessionId ||
        control.signal.aborted ||
        handledRequests.has(event.requestId)
      )
        return;
      handledRequests.add(event.requestId);
      anchorActivity('tool', event.requestId);
      setToolCalls((items) =>
        appendToolActivity(items, {
          id: event.requestId,
          messageId: id,
          tool: event.tool,
          name:
            event.tool === 'openpe_observe' ? 'Project events' : event.arguments.name || event.tool,
          status: 'running',
          arguments: toolPreview(event.arguments),
        }),
      );
      const updateTool = (update: Partial<AgentToolActivity>) => {
        if (control.signal.aborted) return;
        setToolCalls((items) =>
          items.map((item) =>
            item.messageId === id && item.id === event.requestId ? { ...item, ...update } : item,
          ),
        );
      };
      const response = {
        sessionId,
        runId: event.runId,
        requestId: event.requestId,
        token: event.token,
      };
      const read =
        event.tool === 'openpe_query' && event.arguments.name === 'project.folder.read';
      let fileRead: unknown;
      let payload: typeof response & { result?: unknown; error?: string };
      let acknowledge = (_delivered: boolean) => {};
      const resultDelivery = new Promise<boolean>((resolve) => {
        acknowledge = resolve;
      });
      try {
        if (!runtime) throw new Error('The originating workbench capability host is unavailable.');
        const answer = await resolveAgentCapability(
          event,
          {
            query: (...args) => runtime.query(...args),
            observe: (...args) => runtime.observe(...args),
            execute: (name, input, options) =>
              runtime.execute(name, input, {
                ...options,
                onApplied: (change) => recordChange(id, change),
                resultDelivery,
                onAfterResult: (completion) => {
                  pendingLifecycleActions.add(completion);
                  void completion.then(() => pendingLifecycleActions.delete(completion));
                },
              }),
          },
          approvalLatest.current,
          (command, description) => {
            if (reviewCount >= 32) throw new Error('This turn has already created 32 reviews.');
            const bytes = utf8ByteLength(JSON.stringify(command));
            const evictions = reviewHistoryEvictions(
              reviewSizes.current,
              bytes,
              (id) => reviewClaims.current.has(id) && !reviewControls.current.has(id),
            );
            for (const id of evictions) {
              reviewSizes.current.delete(id);
              reviewClaims.current.delete(id);
            }
            reviewSizes.current.set(command.id, bytes);
            reviewCount++;
            updateTool({
              arguments: toolPreview({
                name: command.name,
                input: command.input,
              }),
            });
            setCommandReviews((items) => [
              ...items.filter((item) => !evictions.has(item.command.id)),
              { messageId: id, command, description, host: runtime, status: 'pending' },
            ]);
          },
          control.signal,
        );
        if (read) fileRead = answer;
        const result = read ? readForAgent(answer) : answer;
        if (exceedsUtf8ByteLimit(JSON.stringify(result), 32 * 1024 * 1024 - 4096))
          throw new Error(
            'Capability result exceeds the response budget. Use a narrower query or page.',
          );
        payload = { ...response, result };
        const activityStatus = toolResultStatus(result);
        updateTool({
          status: activityStatus,
          result: activityStatus === 'review' ? undefined : toolPreview(result),
        });
      } catch (error) {
        acknowledge(false);
        payload = { ...response, error: String((error as Error).message).slice(0, 4000) };
        updateTool({
          status: 'failed',
          error: payload.error,
        });
      }
      if (control.signal.aborted) {
        acknowledge(false);
        return;
      }
      try {
        const delivery = api('chat/tool-result', {
          method: 'POST',
          body: JSON.stringify(payload),
          signal: control.signal,
        });
        if (read) readDeliveries.push(delivery);
        await delivery;
        acknowledge(!control.signal.aborted);
        // Only lines that reached the Agent count, never what its reply claims.
        if (read)
          setTurnReads((turns) => {
            const reads = turns.get(id) ?? [];
            const next = addFileRead(reads, fileRead);
            return next === reads ? turns : new Map(turns).set(id, next);
          });
      } catch (error) {
        acknowledge(false);
        updateTool({ deliveryError: `Result delivery failed: ${(error as Error).message}` });
      }
    };
    try {
      workspace = await getWorkspaceContext?.(control.signal, Boolean(runtime));
      if (referenceContext) {
        if (!workspace) throw new Error('Project context is unavailable for these references.');
        workspace = { ...workspace, references: referenceContext };
      }
      control.signal.throwIfAborted();
      const request = {
        sessionId,
        nativeSessionOwner,
        ...(requestTitle ? { requestTitle: true } : {}),
        capabilities: Boolean(runtime),
        provider: turnProvider,
        prompt,
        annotations: sentAnnotations,
        ...(sentFiles.length ? { files: sentFiles } : {}),
        effort: resolvedEffort,
        deepseekReasoningEffort,
        model: turnModel || undefined,
        context: {
          title: submittedDoc.title,
          id: submittedDoc.id,
          basis,
          ...(workspace
            ? { workspace }
            : {
                parts: submittedDoc.parts.map(({ raw, ...p }) => p),
                wires: submittedDoc.wires,
                labels: submittedDoc.labels,
                junctions: submittedDoc.junctions,
                noConnects: submittedDoc.noConnects ?? [],
              }),
          ...(submittedLayout ? { layout: submittedLayout } : {}),
        },
      };
      const submit = (continuation?: string) =>
        api('chat', {
          method: 'POST',
          body: JSON.stringify({
            ...request,
            ...(continuation ? { continuation } : { history: chatRequestHistory(messages) }),
          }),
          signal: control.signal,
        });
      setTurnStatus('Connecting to local service…');
      const res = await submit(priorContinuation?.continuation).catch((error) => {
        if (!priorContinuation || error?.code !== 'OPENPE_AGENT_CONTINUATION_UNAVAILABLE')
          throw error;
        control.signal.throwIfAborted();
        return submit();
      });
      priorContinuation = undefined;
      timings.connectionMs = Math.round(performance.now() - started);
      if (!res.body) throw new Error('The local service returned no response stream.');
      setTurnStatus('Waiting for the model…');
      await readChatEvents(
        res.body,
        (e) => {
          if (
            !done &&
            e.type === 'context-usage' &&
            Number.isSafeInteger(e.usedTokens) &&
            e.usedTokens >= 0
          ) {
            latestUsage = {
              provider: turnProvider,
              model: usageModel,
              usedTokens: e.usedTokens,
              windowTokens:
                e.windowTokens && Number.isSafeInteger(e.windowTokens) && e.windowTokens > 0
                  ? e.windowTokens
                  : undefined,
            };
            scheduleFlush();
          }
          if (!done && (e.type === 'context-usage-cleared' || e.type === 'context-compacted')) {
            clearUsage();
            if (e.type === 'context-compacted') {
              compacted = true;
              setTurnStatus(undefined);
            }
          }
          if (e.type === 'input-ready' && e.sessionId === sessionId) setInputTarget(e);
          if (e.type === 'input-accepted' && e.sessionId === sessionId) {
            // Acknowledgments and completion can arrive together, before React renders.
            if (acceptedInputIds.includes(e.requestId)) return;
            acceptedInputIds.push(e.requestId);
            unacknowledgedInputs.current.delete(e.requestId);
            setMessages((items) => {
              if (items.some((item) => item.id === e.requestId)) return items;
              // Keep accepted steering after the response that was already in progress.
              return [...items, { id: e.requestId, role: 'user', text: e.prompt }];
            });
            const queuedId = steeringItems.current.get(e.requestId);
            if (queuedId) {
              updateQueue(queue.current.filter((item) => item.id !== queuedId));
              steeringItems.current.delete(e.requestId);
            }
            const request = steeringRequest.current;
            if (request?.requestId === e.requestId) {
              const draft = inputLatest.current;
              if (
                !request.queuedId &&
                draft.input.trim() === e.prompt &&
                !draft.references.length
              ) {
                draftFromEdit.current = false;
                setInput('');
              }
              steeringRequest.current = null;
              setSendError('');
            }
          }
          if (e.type === 'process') {
            setTurnStatus('Thinking…');
            anchorActivity('process', e.id);
            setProcessEntries((items) => updateAgentProcess(items, id, e));
          }
          if (e.type === 'question-closed' && e.sessionId === sessionId) {
            questionRequests.current.delete(e.requestId);
            setQuestions((items) =>
              items.map((item) =>
                item.requestId === e.requestId ? { ...item, closed: true } : item,
              ),
            );
          }
          if (
            e.type === 'question-request' &&
            e.sessionId === sessionId &&
            !control.signal.aborted &&
            !questionRequests.current.has(e.requestId)
          ) {
            questionRequests.current.set(e.requestId, e);
            setQuestions((items) =>
              [
                ...items,
                {
                  requestId: e.requestId,
                  questions: e.questions,
                  messageId: id,
                  delivery: 'pending' as const,
                },
              ].slice(-64),
            );
          }
          if (e.type === 'status' && e.stage !== 'receiving') setTurnStatus(e.text);
          if (e.type === 'capability-request') {
            setTurnStatus('Thinking…');
            void capabilityRequest(e);
          }
          if (e.type === 'agent-info') {
            if (!done && validAgentModelId(turnProvider, e.model) && e.model !== usageModel) {
              usageModel = e.model;
              clearUsage();
            }
            responseModel = [e.model, e.reasoningEffort].filter(Boolean).join(' · ');
            setLiveModel(responseModel);
          }
          if (e.type === 'timing') {
            timings = { ...timings, ...e.timings };
          }
          if (e.type === 'text' || e.type === 'text-delta' || e.type === 'text-replace') {
            if (e.type === 'text-delta') text += e.delta;
            else if (e.type === 'text-replace') text = e.text;
            else text += (text ? '\n\n' : '') + e.text;
            if (text && timings.clientFirstTextMs === undefined) {
              timings.clientFirstTextMs = Math.round(performance.now() - started);
            }
            scheduleFlush();
          }
          if (e.type === 'error') failure = e.text;
          if (e.type === 'done') {
            done = true;
            outcome = e.outcome || (failure ? 'failed' : 'completed');
            if (typeof e.continuation === 'string' && /^[0-9a-f]{64}$/.test(e.continuation))
              receivedContinuation = {
                sessionId,
                nativeSessionOwner,
                continuation: e.continuation,
                lastMessageId: acceptedInputIds.at(-1) ?? id,
                ...(acceptedInputIds.length && {
                  steered: {
                    provider: turnProvider,
                    model: turnModel,
                    allAccepted: unacknowledgedInputs.current.size === 0,
                  },
                }),
              };
          }
        },
        control.signal,
      );
      if (!done)
        throw new Error('Connection closed before the response completed. Partial text was kept.');
      if (failure) outcome = 'failed';
      if (outcome === 'completed' && !withoutSessionTitle(text) && !failure) {
        failure = 'No response content received.';
        outcome = 'failed';
      }
      if (outcome === 'failed' && !failure) failure = 'The agent could not finish this response.';
      if (outcome === 'cancelled' && !failure) failure = generationStoppedMessage;
    } catch (e) {
      outcome = control.signal.aborted ? 'cancelled' : 'failed';
      failure = outcome === 'cancelled' ? generationStoppedMessage : (e as Error).message;
    } finally {
      questionRequests.current.clear();
      clearTimeout(flushTimer);
      // A provider may finish immediately after consuming a tool result. Drain
      // only serialized lifecycle requests; unresolved commands still cancel.
      if (outcome === 'completed' && !control.signal.aborted)
        await Promise.allSettled([...pendingLifecycleActions]);
      // For the same reason, the receipt for a file it read can still be on its way.
      if (done && !control.signal.aborted) await Promise.allSettled(readDeliveries);
      if (control.signal.aborted) {
        outcome = 'cancelled';
        failure = generationStoppedMessage;
      }
      releaseNativeContinuation(priorContinuation);
      if (receivedContinuation) {
        if (outcome === 'completed' && mounted.current)
          nativeContinuation.current = receivedContinuation;
        else releaseNativeContinuation(receivedContinuation);
      }
      let applied = false;
      if (outcome === 'completed' && !control.signal.aborted && turnApproval === 'auto') {
        try {
          const ops = extractProposal(text);
          if (ops) applied = applyLatest.current(ops, basis);
        } catch {
          // Invalid proposals remain visible for review and never change the schematic.
        }
      }
      timings.clientTotalMs = Math.round(performance.now() - started);
      setContextUsage(outcome === 'completed' ? latestUsage : undefined);
      if (outcome === 'completed' && compacted)
        setCompactedTurns((turns) => new Set(turns).add(id));
      setMessages((m) =>
        m.map((x) =>
          x.id === id
            ? {
                ...x,
                text,
                errorText: failure || undefined,
                error: outcome !== 'completed',
                outcome,
                timings,
                model: responseModel,
                applied,
              }
            : x,
        ),
      );
      if (requestTitle && outcome === 'completed' && !control.signal.aborted) {
        const title = suggestedSessionTitle(text);
        if (title) onSuggestedTitle?.(title, id);
      }
      setBusy(false);
      setInputTarget(null);
      if (outcome !== 'completed') pauseQueue(true);
      setActiveId(null);
      setTurnStatus(undefined);
      setToolCalls((items) =>
        items.map((item) =>
          item.messageId === id && item.status === 'running'
            ? { ...item, status: 'cancelled', error: 'Tool response interrupted.' }
            : item,
        ),
      );
      // EOF, provider failure and server shutdown cancel any host command still
      // awaiting a tool response. Review buttons own separate user controllers.
      control.abort();
      controller.current = null;
      steeringItems.current.clear();
      unacknowledgedInputs.current.clear();
      steeringRequest.current = null;
      turnSettings.current = null;
    }
  }

  async function applyCommandReview(reviewId: string) {
    if (!reviewSizes.current.has(reviewId) || reviewClaims.current.has(reviewId)) return;
    const item = commandReviews.find((entry) => entry.command.id === reviewId);
    if (!item || item.status !== 'pending') return;
    reviewClaims.current.add(reviewId);
    const control = new AbortController();
    reviewControls.current.set(reviewId, control);
    const updateTool = (update: Partial<AgentToolActivity>) =>
      setToolCalls((items) =>
        items.map((entry) =>
          entry.messageId === item.messageId && entry.id === reviewId
            ? { ...entry, ...update }
            : entry,
        ),
      );
    updateTool({ status: 'applying', result: undefined });
    setCommandReviews((items) =>
      items.map((entry) =>
        entry.command.id === reviewId ? { ...entry, status: 'applying' } : entry,
      ),
    );
    try {
      const result = await item.host.execute(item.command.name, item.command.input, {
        signal: control.signal,
        onApplied: (change) => recordChange(item.messageId, change),
      });
      const cancelled =
        !!result &&
        typeof result === 'object' &&
        'status' in result &&
        result.status === 'cancelled';
      updateTool({
        status: cancelled ? 'cancelled' : 'applied',
        result: toolPreview(result),
      });
      setCommandReviews((items) =>
        items.map((entry) =>
          entry.command.id === reviewId
            ? { ...entry, status: cancelled ? 'cancelled' : 'applied' }
            : entry,
        ),
      );
    } catch (error) {
      updateTool({
        status: 'failed',
        error: (error as Error).message,
      });
      setCommandReviews((items) =>
        items.map((entry) =>
          entry.command.id === reviewId
            ? {
                ...entry,
                status: 'failed',
              }
            : entry,
        ),
      );
    } finally {
      reviewControls.current.delete(reviewId);
    }
  }

  function messageActions(message: Message, reply: Message | undefined) {
    // Send appends the pair together. Accepted steering follows the assistant message.
    const count = attachmentCount(message);
    const retryable = canRetryReply(reply);
    if (!message.text && !count && !retryable) return null;
    return (
      <AgentMessageActions
        messageId={message.id}
        onEdit={editMessage}
        disabled={!canEditMessage || (!message.text && !count)}
        attachmentCount={count}
        onRetry={
          showRetry && retryable
            ? (originalCount) => submit({ source: 'retry', message, originalCount })
            : undefined
        }
        retryDisabled={submitting || composerModel.submissionBlocked}
      />
    );
  }

  function proposal(message: Message) {
    let ops: Operation[] | null = null;
    try {
      ops = extractProposal(message.text);
    } catch {
      return (
        <div className="proposal-invalid">Invalid proposal format. No changes were applied.</div>
      );
    }
    if (!ops) return null;
    return (
      <div className="proposal">
        <div className="proposal-header">
          <CircuitBoard size={15} aria-hidden="true" />
          <strong>
            {ops.length} {ops.length === 1 ? 'change' : 'changes'}
          </strong>
          {message.applied ? (
            <span className="proposal-status">
              <CheckCheck size={14} aria-hidden="true" />
              Applied
            </span>
          ) : (
            <button
              className="proposal-apply"
              aria-label="Apply to schematic"
              onClick={() => {
                if (onApply(ops!, message.basis))
                  setMessages((m) =>
                    m.map((x) => (x.id === message.id ? { ...x, applied: true } : x)),
                  );
              }}
            >
              <Check size={14} aria-hidden="true" />
              Apply
            </button>
          )}
        </div>
        <ul>
          {ops.map((op, i) => (
            <li key={i}>
              {op.type === 'setValue'
                ? `${op.ref} → ${op.value}`
                : op.type === 'addPart'
                  ? `Add ${op.kind} · ${op.value || 'default value'}`
                  : `Remove ${op.ref}`}
            </li>
          ))}
        </ul>
      </div>
    );
  }
  return (
    <aside
      className="chat-panel"
      hidden={!active}
      onCompositionStartCapture={(event) => {
        compositionTarget.current = event.target;
        if (event.target === composerInput.current) draftComposing.current = true;
      }}
      onCompositionEndCapture={(event) => {
        if (compositionTarget.current === event.target) compositionTarget.current = null;
        if (event.target === composerInput.current) draftComposing.current = false;
      }}
      onPointerDownCapture={(event) => {
        if (
          attentionComposing() &&
          event.target instanceof Element &&
          event.target.closest(attentionActions)
        )
          event.preventDefault();
        if (
          draftComposing.current &&
          event.target instanceof Element &&
          event.target.closest(
            '.agent-message-edit, .annotation-attachments-pending button, .agent-reading-scope button, .agent-message-queue button, .chat-new-session, .agent-code-go-to-line, .agent-code-disclosure, .agent-live-work-toggle, .agent-response-diagnostic > summary',
          )
        )
          event.preventDefault();
      }}
      onClickCapture={(event) => {
        if (
          event.target instanceof Element &&
          ((attentionComposing() && event.target.closest(attentionActions)) ||
            (draftComposing.current &&
              event.target.closest(
                '.annotation-attachments-pending button, .agent-reading-scope button, .agent-message-queue button, .agent-code-go-to-line, .agent-code-disclosure, .agent-live-work-toggle, .agent-response-diagnostic > summary',
              )))
        ) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      onKeyUpCapture={guardAttentionKey}
      onKeyDownCapture={(event) => {
        guardAttentionKey(event);
        if (event.defaultPrevented) return;
        if (
          presentationActive &&
          event.target instanceof Element &&
          event.target.matches('.agent-code-block > pre[data-numbered]') &&
          isGoToCodeLineShortcut(event.nativeEvent)
        ) {
          if (draftComposing.current || event.nativeEvent.isComposing || event.keyCode === 229) {
            event.preventDefault();
            event.stopPropagation();
          } else if (!event.repeat) pauseFollowing('interaction');
          return;
        }
        if (
          (draftComposing.current || event.nativeEvent.isComposing || event.keyCode === 229) &&
          event.target instanceof Element &&
          event.target.closest(
            '.agent-reading-scope button, .agent-message-queue button, .chat-new-session, .agent-code-go-to-line, .agent-code-disclosure, .agent-live-work-toggle, .agent-response-diagnostic > summary',
          )
        ) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      <div className="chat-header">
        <div className="session-picker">
          <h2 className="session-title">{conversationTitle}</h2>
        </div>
        {presentationActive && onNewSession && (
          <button
            type="button"
            className="icon-button chat-new-session"
            aria-label="New session"
            title="New session"
            disabled={projectClosing}
            onClick={() => {
              if (draftComposing.current) return;
              if (!messages.length && !busy) composerInput.current?.focus({ preventScroll: true });
              onNewSession();
            }}
          >
            <Plus size={17} aria-hidden="true" />
          </button>
        )}
      </div>
      <div className="chat-body">
        <div
          ref={scroll}
          className="chat-scroll"
          onFocusCapture={(event) => {
            if (event.target.matches('.agent-questions textarea')) pauseFollowing('interaction');
          }}
          onClickCapture={(event) => {
            const target = event.target;
            if (!(target instanceof Element)) return;
            if (!event.currentTarget.contains(target)) return;
            if (
              target.closest(
                `summary, .agent-turn-changes button, a[data-openpe-footnote], .agent-user-toggle, .agent-code-actions > button, .agent-code-disclosure, .agent-live-work-toggle, ${readingScrollAreas}`,
              )
            )
              pauseFollowing('interaction');
          }}
          onKeyDownCapture={(event) => {
            if (
              event.nativeEvent.isComposing ||
              event.keyCode === 229 ||
              event.ctrlKey ||
              event.metaKey ||
              event.altKey ||
              (event.target instanceof Element &&
                event.target.closest('input, textarea, select, button, a, [contenteditable]'))
            )
              return;
            if (
              [
                'ArrowUp',
                'ArrowDown',
                'ArrowLeft',
                'ArrowRight',
                'PageUp',
                'PageDown',
                'Home',
                'End',
                ' ',
              ].includes(event.key) &&
              event.target instanceof Element
            ) {
              if (readingScrollArea(event.target)) pauseFollowing('scroll');
              else if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') allowFollowing();
            }
          }}
          onWheelCapture={(event) => {
            if ((event.deltaX || event.deltaY) && event.target instanceof Element) {
              if (readingScrollArea(event.target)) pauseFollowing('scroll');
              else if (event.deltaY) allowFollowing();
            }
          }}
          onPointerDownCapture={(event) => {
            if (event.defaultPrevented) return;
            if (
              event.target === event.currentTarget ||
              (event.pointerType === 'touch' &&
                event.target instanceof Element &&
                !readingScrollArea(event.target))
            )
              reading.current = null;
          }}
          onScroll={(event) => {
            const element = event.currentTarget;
            follow.current =
              !reading.current &&
              !selectingReply.current &&
              distanceFromTranscriptEnd(element) < transcriptEndTolerance;
            updateLatestVisibility(element);
          }}
        >
          <div ref={transcript} className="chat-transcript">
            {!messages.length ? (
              <AgentSuggestions
                hasDesign={hasDesign}
                hasAttachments={hasAttachments}
                draft={input}
                maxLength={maxDraftLength}
                onChoose={(next) => {
                  if (
                    !canRestoreDraft() ||
                    attentionComposing() ||
                    composerInput.current?.value !== input
                  )
                    return;
                  if (next === input) return focusDraftEnd();
                  restoreDraftFocus.current = 'draft';
                  setInput(next, references);
                }}
              />
            ) : (
              messages.map((m, index) => (
                <article
                  key={m.id}
                  data-message-id={m.id}
                  className={`message ${m.role} ${m.error ? 'error' : ''}`}
                  tabIndex={-1}
                >
                  {m.role === 'assistant' && compactedTurns.has(m.id) && (
                    <div className="agent-compaction">Earlier context compacted</div>
                  )}
                  {m.role === 'assistant' && (
                    <AgentTurn
                      visible={presentationActive}
                      name={agentName(m.provider || provider)}
                      mark={
                        <span className="tiny-agent">
                          <AgentLogo provider={m.provider || provider} size={14} />
                        </span>
                      }
                      startedAt={m.id === activeId ? startedAt : undefined}
                      text={
                        (m.id === activeId ? streamedText : m.text) ||
                        (!busy && !m.errorText && m.outcome !== 'cancelled'
                          ? 'No response content.'
                          : '')
                      }
                      anchors={activityAnchors.filter((item) => item.messageId === m.id)}
                      progress={processEntries.filter((item) => item.messageId === m.id)}
                      tools={toolCalls.filter((item) => item.messageId === m.id)}
                      running={m.id === activeId}
                      status={m.id === activeId && !questionState ? turnStatus : undefined}
                      timings={m.id !== activeId ? m.timings : undefined}
                      outcome={m.outcome}
                      renderText={(text) => (
                        <AgentResponse
                          text={text}
                          active={presentationActive}
                          streaming={m.id === activeId}
                        />
                      )}
                      renderTool={(item, animateEntry) => {
                        const review = commandReviews.find(
                          (entry) => entry.messageId === m.id && entry.command.id === item.id,
                        );
                        return (
                          <AgentToolCall
                            key={item.id}
                            activity={item}
                            animateEntry={animateEntry}
                            reviewCommand={review?.command}
                            reviewDescription={review?.description}
                            onRetireFocus={
                              review?.status === 'pending' || review?.status === 'applying'
                                ? retainReviewFocus
                                : undefined
                            }
                            onApply={
                              review?.status === 'pending'
                                ? () => void applyCommandReview(item.id)
                                : undefined
                            }
                            onReject={
                              review?.status === 'pending'
                                ? () => {
                                    if (
                                      !reviewSizes.current.has(item.id) ||
                                      reviewClaims.current.has(item.id)
                                    )
                                      return;
                                    reviewClaims.current.add(item.id);
                                    setCommandReviews((items) =>
                                      items.map((entry) =>
                                        entry.command.id === item.id
                                          ? { ...entry, status: 'rejected' }
                                          : entry,
                                      ),
                                    );
                                    setToolCalls((items) =>
                                      items.map((entry) =>
                                        entry.messageId === m.id && entry.id === item.id
                                          ? { ...entry, status: 'rejected', result: undefined }
                                          : entry,
                                      ),
                                    );
                                  }
                                : undefined
                            }
                          />
                        );
                      }}
                      // A change can be applied while its turn still runs.
                      evidence={
                        onOpenRead &&
                        turnReads.has(m.id) &&
                        (m.id !== activeId ||
                          commandReviews.some((item) => item.messageId === m.id)) && (
                          <AgentTurnReads
                            reads={turnReads.get(m.id)!}
                            active={presentationActive && !workbenchSuspended}
                            onOpen={onOpenRead}
                          />
                        )
                      }
                      hasQuestionHistory={questions.some(
                        (question) =>
                          question.messageId === m.id &&
                          (m.id !== activeId ||
                            question.closed === true ||
                            question.delivery === 'sent'),
                      )}
                      renderQuestions={(historyTarget) =>
                        questions
                          .filter((question) => question.messageId === m.id)
                          .map((question) => (
                            <AgentQuestions
                              key={question.requestId}
                              requestId={question.requestId}
                              questions={question.questions}
                              disabled={m.id !== activeId || question.closed === true}
                              historyTarget={historyTarget}
                              dock={questionDock}
                              composerInput={composerInput}
                              onAnswer={async (answers) => {
                                const request = questionRequests.current.get(question.requestId);
                                if (
                                  !request ||
                                  controller.current?.signal.aborted ||
                                  answering.current.has(request.requestId)
                                )
                                  throw new Error('This Agent question is no longer active.');
                                answering.current.add(request.requestId);
                                const showDelivery = (delivery: 'pending' | 'sending' | 'sent') =>
                                  setQuestions((items) =>
                                    items.map((item) =>
                                      item.requestId === request.requestId
                                        ? { ...item, delivery }
                                        : item,
                                    ),
                                  );
                                showDelivery('sending');
                                try {
                                  await api('chat/answer', {
                                    method: 'POST',
                                    body: JSON.stringify({
                                      runId: request.runId,
                                      sessionId: request.sessionId,
                                      requestId: request.requestId,
                                      token: request.token,
                                      answers,
                                    }),
                                    signal: controller.current?.signal,
                                  });
                                  questionRequests.current.delete(request.requestId);
                                  showDelivery('sent');
                                } catch (error) {
                                  showDelivery('pending');
                                  throw error;
                                } finally {
                                  answering.current.delete(request.requestId);
                                }
                              }}
                            />
                          ))
                      }
                    />
                  )}
                  {m.role === 'user' && m.text && (
                    <AgentUserMessage
                      text={m.text}
                      active={presentationActive}
                      references={m.references}
                      sheetDetails={sheetDetails}
                      onLocate={onLocateReference}
                    />
                  )}
                  {Boolean(m.annotations?.length || m.files?.length) && (
                    <AnnotationAttachments annotations={m.annotations ?? []} files={m.files} />
                  )}
                  {m.outcome === 'cancelled' ? (
                    <p className="message-error agent-stop-notice" role="status">
                      {generationStoppedText}
                    </p>
                  ) : m.errorText ? (
                    <AgentDiagnostic label="Response diagnostic" text={m.errorText} compact />
                  ) : null}
                  {m.role === 'assistant' && !m.error && m.id !== activeId && proposal(m)}
                  {m.role === 'assistant' &&
                    m.id !== activeId &&
                    onLocateChange &&
                    turnChanges.has(m.id) && (
                      <AgentTurnChanges
                        changes={turnChanges.get(m.id)!}
                        active={presentationActive && !workbenchSuspended}
                        sessionId={sessionId}
                        onLocate={onLocateChange}
                      />
                    )}
                  {m.role === 'user' && messageActions(m, messages[index + 1])}
                </article>
              ))
            )}
            {activeId && questionState && <ChatProgress questionState={questionState} />}
          </div>
          {pendingReviews.length > 0 && (
            <div ref={attentionClearance} className="chat-attention-clearance" aria-hidden="true" />
          )}
          <div className="chat-scroll-controls">
            {showLatest && (
              <button
                type="button"
                className="chat-jump-latest"
                aria-label="Latest messages"
                aria-description={agentWorking ? 'Agent is working.' : undefined}
                title="Latest messages"
                data-running={agentWorking || undefined}
                data-selection-occluded={latestPlacement === 'occluded' || undefined}
                style={
                  typeof latestPlacement === 'number' && latestPlacement
                    ? { bottom: latestPlacement }
                    : undefined
                }
                ref={retainLatestControl}
                onClick={() => {
                  if (!presentationActive || draftComposing.current) return;
                  composerInput.current?.focus({ preventScroll: true });
                  selectingReply.current = false;
                  reading.current = null;
                  follow.current = true;
                  setShowLatest(false);
                  if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
                }}
              >
                {agentWorking && <Ellipsis size={16} strokeWidth={3} aria-hidden="true" />}
                <ArrowDown size={16} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>
      <div className="composer-area">
        <AgentAttentionNavigation
          count={pendingReviews.length}
          active={presentationActive}
          onNavigate={navigateReview}
          onFocusInput={focusAttentionComposer}
        />
        {sendError && (
          <p className="dialog-error" role="alert">
            {sendError}
          </p>
        )}
        <div className="agent-question-dock" ref={setQuestionDock} />
        <AgentComposerControls
          selection={composerModel}
          active={presentationActive}
          scope={
            readingScope && (
              <AgentReadingScope
                scope={readingScope}
                active={presentationActive && !workbenchSuspended}
                clearControl={retainScopeControl}
              />
            )
          }
          contextUsage={contextUsage}
          inputRef={composerInput}
          expandableDraft={presentationActive}
          onAgentSettings={onSettings}
          agentAvailabilityKnown={agents.length > 0}
          attachments={
            <>
              <AgentMessageQueue
                active={presentationActive}
                items={queued.map((item) => ({ ...item, sameAgent: sameAgent(item) }))}
                paused={queuePaused}
                busy={busy}
                canSteer={Boolean(inputTarget) && !controller.current?.signal.aborted}
                submitting={steering}
                canEdit={!input.length && !hasAttachments && !readingFiles}
                onResume={() => pauseQueue(false)}
                onSteer={(id) => {
                  const item = queue.current.find((entry) => entry.id === id);
                  if (item && !item.annotations.length && !item.files.length)
                    void steerMessage(item.text, item.id);
                }}
                onRemove={(id) => updateQueue(queue.current.filter((item) => item.id !== id))}
                onFocusInput={() => {
                  if (presentationActive) composerInput.current?.focus({ preventScroll: true });
                }}
                onFirst={(id) => {
                  const item = queue.current.find((entry) => entry.id === id);
                  if (item)
                    updateQueue([item, ...queue.current.filter((entry) => entry.id !== id)]);
                }}
                onEdit={(id) => {
                  const item = queue.current.find((entry) => entry.id === id);
                  if (
                    !presentationActive ||
                    !item ||
                    input.length ||
                    hasAttachments ||
                    fileReadPending.current
                  )
                    return;
                  restoreDraftFocus.current = 'draft';
                  draftFromEdit.current = item.fromEdit;
                  setInput(item.text, item.references);
                  setAnnotations(item.annotations);
                  setFiles?.(item.files);
                  updateQueue(queue.current.filter((entry) => entry.id !== id));
                }}
              />
              {hasAttachments ? (
                <AnnotationAttachments
                  files={files}
                  onFilesChange={setFiles}
                  readingFiles={readingFiles}
                  annotations={annotations}
                  layoutBasis={layoutContext?.basis}
                  onChange={setAnnotations}
                  onFocusInput={() => {
                    if (presentationActive) composerInput.current?.focus({ preventScroll: true });
                  }}
                  basis={currentBasis}
                />
              ) : undefined}
            </>
          }
          hasAttachments={hasAttachments}
          setEffort={setEffort}
          setDeepSeekReasoning={setDeepSeekReasoning}
          approvalMode={approvalMode}
          setApprovalMode={setApprovalMode}
          setModel={setModel}
          input={input}
          references={references}
          getReferencePages={getReferencePages}
          sheetDetails={sheetDetails}
          onNewSession={onNewSession}
          projectClosing={projectClosing}
          setInput={(value, refs) => {
            recalledDraft.current = null;
            setInput(value, refs);
          }}
          busy={busy}
          autoFocus={active && Boolean(input)}
          followUpAction={canSteerDraft() ? 'steer' : busy || queued.length ? 'queue' : undefined}
          submitting={submitting}
          readingFiles={readingFiles}
          onFiles={setFiles ? attachFiles : undefined}
          maxLength={maxDraftLength}
          onRecall={
            browsingHistory ||
            (canEditMessage &&
              messages.some(
                (message) =>
                  message.role === 'user' &&
                  (message.text || message.annotations?.length || message.files?.length),
              ))
              ? stepDraftHistory
              : undefined
          }
          onSubmit={() => submit()}
          onStop={stopGeneration}
        />
      </div>
    </aside>
  );
}
