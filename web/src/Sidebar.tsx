import { useEffect, useRef, useState, type ReactNode } from 'react';
import Modal from './Modal';
import { useMobileLayout } from './ResponsiveTable';
import useAutoHideBar from './useAutoHideBar';
export default function Sidebar({
  title,
  header,
  children,
  footer,
  trailing,
  phoneBar,
  phoneBarHasPage = false,
}: {
  title: string;
  header: ReactNode;
  children: ReactNode;
  footer: ReactNode;
  /** Shown at the right end of the phone title bar (the sync state). */
  trailing?: ReactNode;
  /** Phones: page buttons for the bar along the bottom; Menu is added after them. */
  phoneBar?: ReactNode;
  /** The page on screen is one of the bar's: otherwise Menu is the one lit. */
  phoneBarHasPage?: boolean;
}) {
  const mobile = useMobileLayout();
  const [open, setOpen] = useState(false);
  const [scrolling, setScrolling] = useState(false);
  const scrollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (scrollTimer.current) clearTimeout(scrollTimer.current);
    },
    [],
  );
  const showScrollbar = () => {
    setScrolling(true);
    if (scrollTimer.current) clearTimeout(scrollTimer.current);
    scrollTimer.current = setTimeout(() => setScrolling(false), 1200);
  };
  const { visible, barRef, reveal } = useAutoHideBar(mobile, open);
  // The phone keyboard is up when the visible part of the page is much shorter than the window: the
  // bottom bar steps aside then (and comes back with the keyboard's going), so it never covers a field.
  const [keyboard, setKeyboard] = useState(false);
  useEffect(() => {
    const view = window.visualViewport;
    if (!mobile || !view) return;
    const check = () => setKeyboard(window.innerHeight - view.height > 150);
    view.addEventListener('resize', check);
    return () => view.removeEventListener('resize', check);
  }, [mobile]);
  useEffect(() => {
    if (!mobile) setOpen(false);
  }, [mobile]);
  const content = (
    <>
      <div className="sidebar-header">{header}</div>
      <div className={`sidebar-menu${scrolling ? ' is-scrolling' : ''}`} onScroll={showScrollbar}>
        {children}
      </div>
      <div className="sidebar-bottom">{footer}</div>
    </>
  );
  if (!mobile)
    return (
      <aside className="app-sidebar" aria-label="Workspace navigation">
        {content}
      </aside>
    );
  return (
    <>
      <div className="mobile-app-bar-space" aria-hidden="true" />
      <div
        ref={barRef}
        className={`mobile-app-bar${visible ? '' : ' mobile-app-bar-hidden'}`}
        inert={!visible}
        aria-hidden={open || !visible || undefined}
        onFocusCapture={reveal}
        onBlurCapture={reveal}
      >
        <button
          className="secondary"
          aria-label="Menu"
          aria-expanded={open}
          aria-controls="mobile-navigation"
          onClick={() => setOpen(!open)}
        >
          <span aria-hidden="true">☰</span> Menu
        </button>
        <strong>{title}</strong>
        {trailing}
      </div>
      {open && (
        <Modal title="Navigation" closeLabel="Menu" className="sidebar-drawer" onClose={() => setOpen(false)}>
          <aside
            className="app-sidebar"
            aria-label="Workspace navigation"
            id="mobile-navigation"
            onClick={(event) => {
              // Opening a page closes the menu; folding a group open or shut does not.
              const button =
                event.target instanceof Element ? event.target.closest('button:not(:disabled)') : null;
              if (button && !button.classList.contains('nav-group-toggle')) setOpen(false);
            }}
          >
            {content}
          </aside>
        </Modal>
      )}
      {phoneBar && (
        <>
          <nav className="phone-bar" aria-label="Shortcuts" hidden={keyboard}>
            {phoneBar}
            <button
              type="button"
              className={phoneBarHasPage ? '' : 'active'}
              aria-label="Menu, all pages"
              aria-expanded={open}
              aria-controls="mobile-navigation"
              onClick={() => setOpen(true)}
            >
              <span className="phone-bar-icon" aria-hidden="true">
                ☰
              </span>
              <span>Menu</span>
            </button>
          </nav>
        </>
      )}
    </>
  );
}
