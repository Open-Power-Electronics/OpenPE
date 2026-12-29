import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import {
  CircuitBoard,
  FileText,
  FoldVertical,
  MessageSquarePlus,
  Square,
  Waypoints,
  type LucideIcon,
} from 'lucide-react';
import { designTargets, matchesDesignReference } from '@/context/agent-reference-context';
import {
  editReferences,
  extendsReference,
  maxAgentReferences,
  type DesignReference,
  type DraftReference,
} from '@/lib/agent/references';
import { scrollMovesAnchor } from '@/lib/popup-scroll';
import type { SheetPage } from '@/lib/schematic/hierarchy';

export type CompletionProps = {
  references?: readonly DraftReference[];
  getReferencePages?: () => readonly SheetPage[];
  sheetDetails?: (ref: DesignReference) => string | undefined;
  onNewSession?: () => boolean;
  projectClosing?: boolean;
  setInput: (value: string, references?: readonly DraftReference[]) => void;
};

type Option = {
  label: string;
  detail: string;
  icon: LucideIcon;
  ref?: DesignReference;
  memberIds?: readonly string[];
  run?: () => boolean | void;
  disabled?: string;
};

const icons = { component: CircuitBoard, net: Waypoints, sheet: FileText };
const order = new Intl.Collator(undefined, { numeric: true });
const maxOptions = 64;

function referenceOptions(
  pages: readonly SheetPage[],
  sheetDetails: CompletionProps['sheetDetails'],
) {
  const { targets, netError } = designTargets(pages);
  const options = targets
    .map(({ reference, memberIds }): Option => {
      const { kind, sheetId, id, label } = reference;
      const sheet = sheetDetails?.(reference);
      const type = kind === 'sheet' ? 'Sheet' : kind === 'net' ? 'Net' : 'Component';
      const detail = sheet ? type + ' · ' + sheet : type;
      return { label, detail, icon: icons[kind], ref: { kind, sheetId, id, label }, memberIds };
    })
    .sort((a, b) => order.compare(a.label, b.label));
  return { options, netError };
}

/** Only input edits open the picker. Restoring a draft or moving the caret never runs a choice. */
export default function useAgentCompletions({
  field,
  composing,
  active,
  input,
  setInput,
  references = [],
  getReferencePages,
  sheetDetails,
  maxLength,
  onNewSession,
  projectClosing,
  stop,
}: CompletionProps & {
  field: RefObject<HTMLTextAreaElement | null>;
  composing: RefObject<boolean>;
  active: boolean;
  input: string;
  maxLength?: number;
  stop?: () => void;
}) {
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const [trigger, setTrigger] = useState<{ text: string; start: number; end: number } | null>(null);
  const [highlight, setHighlight] = useState<DesignReference | string | null>();
  const pending = useRef<{ text: string; caret: number } | null>(null);
  const pendingHyphen = useRef<{ text: string; caret: number; ref: DraftReference } | null>(null);
  const open = active && trigger?.text === input;
  const slash = open && input[trigger.start] === '/';
  const pages = open && !slash && getReferencePages?.();
  const catalog = useMemo(
    () => (pages ? referenceOptions(pages, sheetDetails) : { options: [], netError: undefined }),
    [pages, sheetDetails],
  );
  const query = open ? input.slice(trigger.start + 1, trigger.end).toLowerCase() : '';
  const commands: Option[] = [
    {
      label: '/new',
      detail: 'New session',
      icon: MessageSquarePlus,
      run: onNewSession,
      disabled: projectClosing ? 'Wait for the project to finish closing' : undefined,
    },
    {
      label: '/stop',
      detail: 'Stop generation',
      icon: Square,
      run: stop,
      disabled: stop ? undefined : 'No generation is running',
    },
    {
      label: '/compact',
      detail: 'Compact context',
      icon: FoldVertical,
      disabled: 'Manual compaction is unavailable in OpenPE',
    },
  ];
  const matches = useMemo(() => {
    if (!query) return catalog.options;
    const rank = (label: string) => (label === query ? 0 : label.startsWith(query) ? 1 : 2);
    return catalog.options
      .filter((option) => option.label.toLowerCase().includes(query))
      .sort((a, b) => rank(a.label.toLowerCase()) - rank(b.label.toLowerCase()));
  }, [catalog, query]);
  const choices = slash
    ? commands.filter((item) => item.label.startsWith('/' + query))
    : matches.slice(0, maxOptions);
  const limit = !slash && references.length >= maxAgentReferences;
  const selected = limit
    ? -1
    : choices.findIndex(({ label, ref, memberIds }) => {
        if (highlight === undefined) return true;
        if (typeof highlight === 'string') return label === highlight;
        return highlight && ref && matchesDesignReference(highlight, ref, memberIds);
      });
  const current = choices[selected];
  // Pin even the initial highlight. After a refresh, a missing choice stays
  // unselected until the user navigates, clicks a row or edits the query.
  useLayoutEffect(() => {
    if (!open || limit) return;
    if (current && highlight === undefined) setHighlight(current.ref ?? current.label);
    if (!current && highlight) setHighlight(null);
  }, [open, limit, current, highlight]);
  function close() {
    setTrigger(null);
  }
  function cancelPendingHyphen() {
    pendingHyphen.current = null;
  }
  function change(
    value: string,
    caret: number,
    ime: boolean,
    range?: { start: number; end: number },
    typedHyphen = false,
  ) {
    const previousHyphen = pendingHyphen.current;
    cancelPendingHyphen();
    if (!getReferencePages && !onNewSession) return setInput(value);
    const focused = active && !ime && document.activeElement === field.current;
    let source = references;
    if (focused && typedHyphen && !range) {
      if (value[caret - 1] === '-') {
        const ref = references.find((ref) => ref.start + 1 + ref.label.length === caret - 1);
        if (ref) pendingHyphen.current = { text: value, caret, ref };
      } else if (
        value[caret - 1] === '—' &&
        previousHyphen?.text === input &&
        previousHyphen.caret === caret
      ) {
        source = [...references, previousHyphen.ref].sort((a, b) => a.start - b.start);
      }
    }
    const refs = editReferences(source, input, value, caret, range);
    setInput(value, refs);
    if (!focused) return close();
    const before = value.slice(0, caret);
    const command = onNewSession && /(?:^|\n)[ \t]*\/([a-z]*)$/.exec(before);
    const match =
      command || (getReferencePages && /(?:^|[^a-zA-Z0-9_])@([^@\n]{0,256})$/.exec(before));
    if (!match) return close();
    if (
      !command &&
      /\s/.test(match[1]) &&
      !catalog.options.some((item) => item.label.toLowerCase().includes(match[1].toLowerCase()))
    )
      return close();
    const start = caret - match[1].length - 1;
    if (refs.some((ref) => ref.start <= start && start <= ref.start + ref.label.length))
      return close();
    setTrigger({ text: value, start, end: caret });
    setHighlight(undefined);
  }

  useLayoutEffect(() => {
    if (!active || pendingHyphen.current?.text !== input) cancelPendingHyphen();
    const request = pending.current;
    pending.current = null;
    const element = field.current;
    if (trigger && !open) close();
    if (
      active &&
      request &&
      element &&
      document.activeElement === element &&
      !composing.current &&
      element.value === request.text
    )
      element.setSelectionRange(request.caret, request.caret);
  }, [active, input, field, composing, trigger]);

  useLayoutEffect(() => {
    const menu = list.current;
    const anchor = field.current?.closest('.composer');
    if (!open || !menu || !anchor) return;
    const position = () => {
      const box = anchor.getBoundingClientRect();
      menu.style.left = box.left + 'px';
      menu.style.width = box.width + 'px';
      menu.style.bottom = window.innerHeight - box.top + 6 + 'px';
      menu.style.maxHeight = Math.max(0, Math.min(252, box.top - 14)) + 'px';
    };
    position();
    menu.showPopover();
    const observer = new ResizeObserver(position);
    observer.observe(anchor);
    const scroll = (event: Event) => {
      if (scrollMovesAnchor(event, anchor)) close();
    };
    const outside = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !menu.contains(event.target) &&
        event.target !== field.current
      )
        close();
    };
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', scroll, true);
    return () => {
      observer.disconnect();
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', scroll, true);
      menu.hidePopover();
    };
  }, [open, field]);
  useLayoutEffect(() => {
    const menu = list.current;
    const row = menu?.querySelector<HTMLElement>('[aria-selected=true]');
    if (!menu) return;
    if (!row) {
      menu.scrollTop = 0;
      return;
    }
    if (row.offsetTop < menu.scrollTop) menu.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > menu.scrollTop + menu.clientHeight)
      menu.scrollTop = row.offsetTop + row.offsetHeight - menu.clientHeight;
  }, [selected, trigger]);

  function disabledReason(option: Option) {
    if (!open || !option.ref) return option.disabled;
    const separator = extendsReference(input, trigger.end) ? 1 : 0;
    const length =
      input.length - (trigger.end - trigger.start) + option.label.length + 1 + separator;
    return maxLength && length > maxLength ? 'Not enough space in the draft' : undefined;
  }
  function choose(option: Option) {
    const element = field.current;
    if (
      !open ||
      !element ||
      element.value !== input ||
      composing.current ||
      document.activeElement !== element ||
      element.selectionStart !== trigger.end ||
      element.selectionEnd !== trigger.end ||
      limit ||
      disabledReason(option)
    )
      return;
    // The workspace rechecks its live close gate before consuming a command.
    if (option.run?.() === false) return;
    const { start, end } = trigger;
    const tail = input.slice(end);
    let replacement = option.ref ? '@' + option.label : '';
    if (
      option.ref &&
      !/^\s/.test(tail) &&
      (!maxLength || start + replacement.length + tail.length < maxLength)
    )
      replacement += ' ';
    const text = input.slice(0, start) + replacement + tail;
    const caret = start + replacement.length;
    const refs = [...editReferences(references, input, text, caret, trigger)];
    if (option.ref) {
      // A net may now list a different member first. Keep the highlighted member.
      const ref =
        option === current && highlight && typeof highlight !== 'string' ? highlight : option.ref;
      refs.push({ ...ref, start });
    }
    pending.current = { text, caret };
    setInput(
      text,
      refs.sort((a, b) => a.start - b.start),
    );
    close();
  }
  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      !open ||
      event.shiftKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      !['Escape', 'ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)
    )
      return false;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') close();
    else if (event.key === 'Enter') {
      if (!event.repeat && current) choose(current);
    } else if (choices.length && !limit) {
      const down = event.key === 'ArrowDown';
      const next = down ? selected + 1 : (selected < 0 ? 0 : selected) - 1;
      const option = choices[(next + choices.length) % choices.length];
      setHighlight(option.ref ?? option.label);
    }
    return true;
  }
  return {
    change,
    close,
    cancelPendingHyphen,
    keyDown,
    attributes: {
      ...(open && {
        'aria-controls': id,
        'aria-autocomplete': 'list' as const,
        'aria-activedescendant': selected >= 0 ? id + '-' + selected : undefined,
      }),
      onSelect: () => {
        const element = field.current;
        if (!element) return;
        const caret =
          element.selectionStart === element.selectionEnd ? element.selectionStart : undefined;
        if (caret !== pendingHyphen.current?.caret) cancelPendingHyphen();
        if (open && caret !== trigger.end) close();
      },
      onBlur: () => {
        cancelPendingHyphen();
        if (open) close();
      },
    },
    popup: open && (
      <div
        ref={list}
        id={id}
        className="composer-completions"
        popover="manual"
        role="listbox"
        aria-label={slash ? 'Conversation commands' : 'Design references'}
        onMouseDown={(event) => event.preventDefault()}
      >
        {catalog.netError && !limit && <div role="status">{catalog.netError}</div>}
        {!limit && selected < 0 && choices.length > 0 && (
          <div role="status">The selected match is no longer listed. Choose again.</div>
        )}
        {limit ? (
          <div role="status">A message can reference up to {maxAgentReferences} objects.</div>
        ) : !choices.length ? (
          <div role="status">{slash ? 'No matching commands' : 'No matching design objects'}</div>
        ) : (
          choices.map((option, i) => {
            const Icon = option.icon;
            const reason = disabledReason(option);
            return (
              <div
                key={option.ref ? JSON.stringify(option.ref) : option.label}
                id={id + '-' + i}
                role="option"
                aria-selected={i === selected}
                aria-disabled={Boolean(reason)}
                onClick={() => choose(option)}
              >
                <Icon size={16} aria-hidden />
                <span title={option.label}>{option.label}</span>
                <small>{reason ?? option.detail}</small>
              </div>
            );
          })
        )}
        {!limit && matches.length > maxOptions && (
          <div role="status">
            Showing {maxOptions} of {matches.length} matches.
          </div>
        )}
      </div>
    ),
  };
}
