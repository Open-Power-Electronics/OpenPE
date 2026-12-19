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
import { designTargets } from '@/context/agent-reference-context';
import {
  editReferences,
  extendsReference,
  maxAgentReferences,
  type DesignReference,
  type DraftReference,
} from '@/lib/agent-references';
import { scrollMovesAnchor } from '@/lib/popup-scroll';
import type { SheetPage } from '@/lib/schematic-hierarchy';

export type CompletionProps = {
  references?: readonly DraftReference[];
  getReferencePages?: () => readonly SheetPage[];
  sheetDetails?: ReadonlyMap<string, string>;
  onNewSession?: () => boolean;
  projectClosing?: boolean;
  setInput: (value: string, references?: readonly DraftReference[]) => void;
};

type Option = {
  label: string;
  detail: string;
  icon: LucideIcon;
  ref?: DesignReference;
  run?: () => boolean | void;
  disabled?: string;
};

const icons = { component: CircuitBoard, net: Waypoints, sheet: FileText };
const order = new Intl.Collator(undefined, { numeric: true });
const maxOptions = 64;

function referenceOptions(pages: readonly SheetPage[], sheetDetails?: ReadonlyMap<string, string>) {
  const { targets, netError } = designTargets(pages);
  const options = targets
    .map(({ reference }): Option => {
      const { kind, sheetId, id, label, sheetName } = reference;
      const sheet = sheetDetails?.get(sheetId) ?? (kind === 'sheet' ? '' : sheetName);
      const type = kind === 'sheet' ? 'Sheet' : kind === 'net' ? 'Net' : 'Component';
      const detail = sheet ? type + ' · ' + sheet : type;
      return { label, detail, icon: icons[kind], ref: { kind, sheetId, id, label } };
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
  const [index, setIndex] = useState(0);
  const pending = useRef<{ text: string; caret: number } | null>(null);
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
  const selected = limit ? -1 : Math.min(index, choices.length - 1);
  function close() {
    setTrigger(null);
  }
  function change(value: string, caret: number, ime: boolean) {
    if (!getReferencePages && !onNewSession) return setInput(value);
    const refs = editReferences(references, input, value, caret);
    setInput(value, refs);
    if (!active || ime || document.activeElement !== field.current) return close();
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
    setIndex(0);
  }

  useLayoutEffect(() => {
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
    if (!menu || !row) return;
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
    const refs = [...editReferences(references, input, text, caret)];
    if (option.ref) refs.push({ ...option.ref, start });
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
      if (!event.repeat && choices[selected]) choose(choices[selected]);
    } else if (choices.length)
      setIndex((selected + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length);
    return true;
  }
  return {
    change,
    close,
    keyDown,
    attributes: open
      ? {
          'aria-controls': id,
          'aria-autocomplete': 'list' as const,
          'aria-activedescendant': selected >= 0 ? id + '-' + selected : undefined,
          onSelect: () => {
            if (
              field.current?.selectionStart !== trigger.end ||
              field.current.selectionEnd !== trigger.end
            )
              close();
          },
          onBlur: close,
        }
      : {},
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
                key={i}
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
          <div role="status">Showing {maxOptions} matches. Type more to narrow the list.</div>
        )}
      </div>
    ),
  };
}
