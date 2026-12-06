'use client';

import { useEffect, useRef } from 'react';

const FOCUSABLE = 'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** Open dialogs, newest last. Only the top one reacts to Escape / Tab, so a confirm box on top of a detail box closes alone. */
const stack: symbol[] = [];

/**
 * Keyboard + focus behaviour every dialog needs:
 *  - Escape closes the top-most dialog;
 *  - Tab / Shift+Tab stay inside it;
 *  - focus moves into the dialog on open (the element marked data-autofocus, else the first control, else the panel itself)
 *    and returns to what had focus before when it closes.
 * Attach the returned ref to the dialog panel (give the panel tabIndex={-1}).
 */
export function useDialog<T extends HTMLElement = HTMLDivElement>(onClose: () => void) {
  const ref = useRef<T>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const id = Symbol('dialog');
    stack.push(id);
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const node = ref.current;
    const target = node?.querySelector<HTMLElement>('[data-autofocus]') ?? node?.querySelector<HTMLElement>(FOCUSABLE) ?? node;
    // After the enter animation has started, so focus() does not scroll the page while the panel is still offset.
    const frame = requestAnimationFrame(() => target?.focus({ preventScroll: true }));

    const onKey = (event: KeyboardEvent) => {
      if (stack[stack.length - 1] !== id) return;
      if (event.key === 'Escape') {
        event.stopPropagation();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab' || !node) return;
      const items = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
      if (!items.length) {
        event.preventDefault();
        node.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === node)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('keydown', onKey, true);
      const at = stack.indexOf(id);
      if (at >= 0) stack.splice(at, 1);
      previous?.focus?.({ preventScroll: true });
    };
  }, []);

  return ref;
}
