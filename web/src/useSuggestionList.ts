import { useLayoutEffect, useRef } from 'react';

/** Fit the list between the input and the nearer edge of the keyboard or scrolling panel.
 * Scroll just the options. scrollIntoView also moves the form and can hide the input. */
export function useSuggestionList(open: boolean, active: number, filter: string) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const list = ref.current;
    const root = list?.parentElement;
    const input = root?.querySelector('input[role="combobox"]');
    if (!open || !list || !root || !input) return;
    const viewport = window.visualViewport;
    const clips: Element[] = [];
    for (let p: HTMLElement | null = root.parentElement; p; p = p.parentElement) {
      if (/auto|scroll|hidden|clip/.test(getComputedStyle(p).overflowY)) clips.push(p);
    }
    const place = () => {
      let top = viewport?.offsetTop ?? 0;
      let bottom = top + (viewport?.height ?? innerHeight);
      for (const clip of clips) {
        const r = clip.getBoundingClientRect();
        top = Math.max(top, r.top);
        bottom = Math.min(bottom, r.bottom);
      }
      const box = input.getBoundingClientRect();
      const above = box.top - top - 10;
      const below = bottom - box.bottom - 10;
      const up = below < 160 && above > below;
      const parent = root.getBoundingClientRect();
      list.style.top = up ? 'auto' : box.bottom - parent.top + 5 + 'px';
      list.style.bottom = up ? parent.bottom - box.top + 5 + 'px' : 'auto';
      list.style.maxHeight = Math.max(0, Math.min(320, up ? above : below)) + 'px';
    };
    const reveal = () => {
      place();
      const option = list.querySelector('[aria-selected="true"]');
      if (!option) return;
      const bounds = list.getBoundingClientRect();
      const item = option.getBoundingClientRect();
      if (item.top < bounds.top) list.scrollTop += item.top - bounds.top;
      else if (item.bottom > bounds.bottom) list.scrollTop += item.bottom - bounds.bottom;
    };
    reveal();
    const reposition = (event: Event) => {
      if (event.target !== list) place();
    };
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reveal);
    viewport?.addEventListener('resize', reveal);
    viewport?.addEventListener('scroll', place);
    return () => {
      window.removeEventListener('scroll', reposition, true);
      window.removeEventListener('resize', reveal);
      viewport?.removeEventListener('resize', reveal);
      viewport?.removeEventListener('scroll', place);
    };
  }, [open, active, filter]);
  return ref;
}
