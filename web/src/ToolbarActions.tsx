import {
  Children,
  Fragment,
  isValidElement,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import Icon from './Icon';

/**
 * Less-used actions behind one "More" button. The items are ordinary buttons (toggles keep
 * aria-pressed); choosing one closes the menu. Escape or a click outside also closes it.
 */
export function MoreMenu({
  children,
  label = 'More',
  active = false,
}: {
  children: ReactNode;
  label?: string;
  /** Something inside is switched on (a view): a dot on the button says so while the menu is shut. */
  active?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => {
      if (box.current && !box.current.contains(event.target as Node)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        toggle.current?.focus();
      }
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  useLayoutEffect(() => {
    const anchor = toggle.current;
    const menu = panel.current;
    if (!open || !anchor || !menu) return;
    const viewport = window.visualViewport;
    const scrollBody = anchor.closest('.modal-body');

    const fit = () => {
      const bounds = scrollBody?.getBoundingClientRect();
      const left = Math.max(viewport?.offsetLeft ?? 0, bounds?.left ?? 0) + 8;
      const right =
        Math.min(
          (viewport?.offsetLeft ?? 0) + (viewport?.width ?? document.documentElement.clientWidth),
          bounds?.right ?? Infinity,
        ) - 8;
      const top = Math.max(viewport?.offsetTop ?? 0, bounds?.top ?? 0) + 8;
      const bottom =
        Math.min((viewport?.offsetTop ?? 0) + (viewport?.height ?? innerHeight), bounds?.bottom ?? Infinity) -
        8;
      const button = anchor.getBoundingClientRect();

      menu.style.setProperty('--menu-max-width', `${Math.max(0, right - left)}px`);
      menu.style.removeProperty('--menu-left');
      menu.style.removeProperty('--menu-right');
      const rect = menu.getBoundingClientRect();
      const shift = Math.max(left, Math.min(rect.left, right - rect.width)) - rect.left;
      menu.style.setProperty('--menu-left', `${menu.offsetLeft + shift}px`);
      menu.style.setProperty('--menu-right', 'auto');

      const below = bottom - button.bottom - 6;
      const above = button.top - top - 6;
      const opensUp = below < menu.scrollHeight + 2 && above > below;
      menu.toggleAttribute('data-opens-up', opensUp);
      menu.style.maxHeight = `${Math.max(0, opensUp ? above : below)}px`;
    };

    const onScroll = (event: Event) => {
      if (event.target !== menu) fit();
    };
    fit();
    window.addEventListener('resize', fit);
    window.addEventListener('scroll', onScroll, true);
    viewport?.addEventListener('resize', fit);
    viewport?.addEventListener('scroll', fit);
    return () => {
      window.removeEventListener('resize', fit);
      window.removeEventListener('scroll', onScroll, true);
      viewport?.removeEventListener('resize', fit);
      viewport?.removeEventListener('scroll', fit);
    };
  }, [open]);
  if (!Children.toArray(children).length) return null;
  return (
    <div className="more-menu" ref={box}>
      <button
        ref={toggle}
        type="button"
        className="secondary"
        aria-expanded={open}
        aria-controls={id}
        aria-label={`${label} options`}
        onClick={() => setOpen((value) => !value)}
      >
        {label}
        {active && <span className="menu-active-dot" aria-hidden="true" />} <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div
          id={id}
          ref={panel}
          className="more-menu-panel"
          role="group"
          aria-label={`${label} actions`}
          onClick={(event) => {
            if (event.target instanceof Element && event.target.closest('button:not(:disabled)'))
              setOpen(false);
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}

/**
 * The right-hand side of a list page's toolbar: the View menu, pinned view buttons, More menu, then
 * secondary actions, then the one main (filled) action last. Search and filters stay on the left as
 * the toolbar's other children.
 *
 * View switches (MenuToggle) are words, not bare icons: two or more go in one labelled "View" menu
 * with a tick on each one that is on; a single one is a button with its label. A toggle marked
 * `pinned` stays an icon button beside the menu (Select).
 */
export default function ToolbarActions({ more, children }: { more?: ReactNode; children?: ReactNode }) {
  const items = flatten(more);
  const toggle = (item: ReactNode) => isValidElement(item) && item.type === MenuToggle;
  const isPinned = (item: ReactNode) =>
    toggle(item) && !!(item as { props: { pinned?: boolean } }).props.pinned;
  const views = items.filter((item) => toggle(item) && !isPinned(item));
  const pinned = items.filter(isPinned);
  const other = items.filter((item) => !toggle(item));
  const viewsOn = views.filter(
    (item) => isValidElement(item) && (item.props as { pressed?: boolean }).pressed,
  ).length;
  return (
    <div className="toolbar-actions">
      {views.length > 1 ? (
        <MoreMenu label="View" active={viewsOn > 0}>
          {views}
        </MoreMenu>
      ) : (
        views
      )}
      {pinned.length > 0 && (
        <div className="toolbar-view-controls" role="group" aria-label="List view">
          {pinned}
        </div>
      )}
      {/* A menu with a single item is just an extra click: show that item as a button instead. */}
      {other.length > 1 ? <MoreMenu>{other}</MoreMenu> : other}
      {children}
    </div>
  );
}

/** Menu items, with fragments and arrays opened up so each button counts once. */
function flatten(node: ReactNode): ReactNode[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement(child) && child.type === Fragment
      ? flatten((child.props as { children?: ReactNode }).children)
      : [child],
  );
}

/** A menu item that switches a view on and off. */
export function MenuToggle({
  pressed,
  icon,
  children,
  onClick,
}: {
  pressed: boolean;
  icon?: Parameters<typeof Icon>[0]['name'];
  children: ReactNode;
  onClick: () => void;
  /** Stays an icon button beside the View menu instead of going in it (ToolbarActions reads it). */
  pinned?: boolean;
}) {
  return (
    <button
      type="button"
      className={`secondary${icon ? ' view-toggle' : ''}`}
      aria-label={typeof children === 'string' ? children : undefined}
      title={typeof children === 'string' ? children : undefined}
      aria-pressed={pressed}
      onClick={onClick}
    >
      {icon && <Icon name={icon} />} <span className="view-toggle-label">{children}</span>
      {pressed && (
        <span className="menu-check" aria-hidden="true">
          ✓
        </span>
      )}
    </button>
  );
}
