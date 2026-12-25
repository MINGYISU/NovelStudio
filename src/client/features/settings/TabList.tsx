import { useRef, type KeyboardEvent, type ReactNode } from 'react';

export const tabId = (prefix: string, value: string) => `${prefix}-tab-${value}`;
export const panelId = (prefix: string, value: string) => `${prefix}-panel-${value}`;

/** Attributes of the panel a tab shows; it stays mounted while hidden, so it keeps its state. */
export function panelProps(prefix: string, value: string, selected: string) {
  return {
    role: 'tabpanel',
    id: panelId(prefix, value),
    'aria-labelledby': tabId(prefix, value),
    hidden: selected !== value,
  };
}

/** A list of tabs, moved through with the arrow keys, Home and End. */
export function TabList<T extends string>({
  prefix,
  label,
  items,
  selected,
  onSelect,
  orientation,
  className,
  itemClassName,
}: {
  prefix: string;
  label: string;
  items: { value: T; label: string; icon?: ReactNode }[];
  selected: T;
  onSelect: (value: T) => void;
  orientation: 'horizontal' | 'vertical';
  className: string | undefined;
  itemClassName: string | undefined;
}) {
  const tabs = useRef(new Map<T, HTMLButtonElement>());
  const [previous, following] =
    orientation === 'vertical' ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight'];

  const onKeyDown = (event: KeyboardEvent) => {
    const count = items.length;
    // From the focused tab: the selection may not have caught up with a quick second key.
    const index = items.findIndex((item) => tabs.current.get(item.value) === event.target);
    if (index < 0) return;
    const target = {
      [previous]: (index + count - 1) % count,
      [following]: (index + 1) % count,
      Home: 0,
      End: count - 1,
    }[event.key];
    const next = target === undefined ? undefined : items[target];
    if (!next) return;
    event.preventDefault();
    onSelect(next.value);
    tabs.current.get(next.value)?.focus();
  };

  return (
    <div
      className={className}
      role="tablist"
      aria-orientation={orientation}
      aria-label={label}
      onKeyDown={onKeyDown}
    >
      {items.map((item) => (
        <button
          key={item.value}
          ref={(element) => {
            if (element) tabs.current.set(item.value, element);
            else tabs.current.delete(item.value);
          }}
          type="button"
          role="tab"
          id={tabId(prefix, item.value)}
          aria-controls={panelId(prefix, item.value)}
          aria-selected={selected === item.value}
          tabIndex={selected === item.value ? 0 : -1}
          className={itemClassName}
          onClick={() => onSelect(item.value)}
        >
          {item.icon}
          {item.label}
        </button>
      ))}
    </div>
  );
}
