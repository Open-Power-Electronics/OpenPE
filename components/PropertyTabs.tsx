import { cloneElement, useId, useState, type ReactElement, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

type TabProps = {
  label: string;
  icon: LucideIcon;
  selected?: boolean;
  children: ReactNode | ((selected: boolean) => ReactNode);
};

export function PropertyTab({ children, selected = true }: TabProps) {
  return <>{typeof children === 'function' ? children(selected) : children}</>;
}

type Tab = ReactElement<TabProps>;

export function PropertyActionRow({
  children,
  action,
}: {
  children?: ReactNode;
  action?: ReactNode;
}) {
  if (!children && !action) return null;
  return (
    <div className="property-tabs-row">
      {children}
      {action && <div className="property-tabs-action">{action}</div>}
    </div>
  );
}

function PropertyTabPanel({
  tab,
  selected,
  locked,
  id,
}: {
  tab: Tab;
  selected: boolean;
  locked: boolean;
  id: string;
}) {
  const [visited, setVisited] = useState(selected);
  if (selected && !visited) setVisited(true);
  return (
    <div
      role="tabpanel"
      id={`${id}-panel`}
      aria-labelledby={`${id}-tab`}
      hidden={!selected}
      inert={!selected}
    >
      {(selected || visited) && (
        <fieldset className="property-tab-fields" disabled={locked}>
          {cloneElement(tab, { selected })}
        </fieldset>
      )}
    </div>
  );
}

export function PropertyTabs({
  children,
  locked = false,
  action,
  control,
}: {
  children: Tab | (Tab | false | null | undefined)[];
  locked?: boolean;
  action?: ReactNode;
  /** Editors with a staged local operand can reject a switch and keep its fields in view. */
  control?: { value: string; select: (label: string) => boolean };
}) {
  const id = useId();
  const [local, setLocal] = useState('General');
  const selection = control?.value ?? local;
  const tabs = Array.isArray(children)
    ? children.filter((tab): tab is Tab => Boolean(tab))
    : [children];
  const current = tabs.some((tab) => tab.props.label === selection)
    ? selection
    : tabs[0].props.label;
  if (!control && current !== local) setLocal(current);
  function select(label: string) {
    if (control) return control.select(label);
    setLocal(label);
    return true;
  }
  return (
    <>
      <PropertyActionRow action={action}>
        <div
          className="editor-dock-tabs property-tabs"
          role="tablist"
          aria-label="Property sections"
        >
          {tabs.map(({ props: { label, icon: Icon } }, index) => (
            <button
              key={label}
              type="button"
              className="editor-dock-tab reveal-button"
              role="tab"
              id={`${id}-${index}-tab`}
              aria-controls={`${id}-${index}-panel`}
              aria-label={label}
              aria-selected={current === label}
              tabIndex={current === label ? 0 : -1}
              title={label}
              data-edit-action
              onClick={() => select(label)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                let next: number;
                if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
                else if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
                else if (event.key === 'Home') next = 0;
                else if (event.key === 'End') next = tabs.length - 1;
                else return;
                event.preventDefault();
                if (!select(tabs[next].props.label)) return;
                event.currentTarget.parentElement
                  ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
                  [next]?.focus();
              }}
            >
              <Icon size={16} aria-hidden />
              <span className="reveal-button-label" aria-hidden>
                <span>{label}</span>
              </span>
            </button>
          ))}
        </div>
      </PropertyActionRow>
      {tabs.map((tab, index) => (
        <PropertyTabPanel
          key={tab.props.label}
          id={`${id}-${index}`}
          tab={tab}
          selected={current === tab.props.label}
          locked={locked}
        />
      ))}
    </>
  );
}
