/** A finger, pen or mouse on an element, in the element's own pixels. */

import { mouseShare } from "./flex";
import type { Point } from "./flex";

export const byMouse = (event: PointerEvent): boolean => event.pointerType === "mouse";

/** How much of iOS's give a pull gets. */
export const pullOf = (event: PointerEvent): number => (byMouse(event) ? mouseShare : 1);

export interface DragHandlers {
  /** Return false to leave it to the page. */
  down(at: Point, event: PointerEvent): boolean | void;
  move?(at: Point, event: PointerEvent): void;
  up(at: Point, cancelled: boolean): void;
}

/** Whether an element reads from right to left. */
export const readsLeft = (element: Element): boolean =>
  getComputedStyle(element).direction === "rtl";

/** Milliseconds a finger rests on a control before the page can no longer scroll with it, as on iOS. */
const rest = 150;

export function onDrag(element: HTMLElement, handlers: DragHandlers): () => void {
  let pointer: number | undefined;
  let toLocal: (event: PointerEvent) => Point;
  let since = 0;
  const { signal, abort } = controller();
  element.addEventListener(
    "pointerdown",
    (event) => {
      if (pointer !== undefined || event.button !== 0) return;
      // Measured once: the element gives under the finger, the finger's path shouldn't.
      const rect = element.getBoundingClientRect();
      const scale = rect.width / element.offsetWidth || 1;
      toLocal = ({ clientX, clientY }) => ({
        x: (clientX - rect.x) / scale,
        y: (clientY - rect.y) / scale,
      });
      if (handlers.down(toLocal(event), event) === false) return;
      pointer = event.pointerId;
      since = event.timeStamp;
      if (event.pointerType === "touch") holdText(true);
    },
    { signal },
  );
  element.addEventListener(
    "touchmove",
    (event) => {
      if (pointer === undefined || !event.cancelable) return;
      // It is the control's for as long as it stays down.
      if (event.timeStamp - since > rest) event.preventDefault();
    },
    { signal, passive: false },
  );
  // On the window, so the drag goes on outside the element and no click is taken from it.
  window.addEventListener(
    "pointermove",
    (event) => {
      if (event.pointerId === pointer) handlers.move?.(toLocal(event), event);
    },
    { signal, passive: true },
  );
  for (const type of ["pointerup", "pointercancel"] as const)
    window.addEventListener(
      type,
      (event) => {
        if (event.pointerId !== pointer) return;
        pointer = undefined;
        holdText(false);
        handlers.up(toLocal(event), type === "pointercancel");
      },
      { signal },
    );
  return () => {
    abort();
    if (pointer !== undefined) holdText(false);
  };
}

let freeing: ReturnType<typeof setTimeout> | undefined;

/**
 * Safari selects text near a finger that rests on something that has none to select, up to a
 * moment after it has left.
 */
function holdText(held: boolean): void {
  const root = document.documentElement;
  clearTimeout(freeing);
  if (held) root.setAttribute("data-lg-held", "");
  else if (root.hasAttribute("data-lg-held"))
    freeing = setTimeout(() => root.removeAttribute("data-lg-held"), 300);
}

function controller() {
  const it = new AbortController();
  return { signal: it.signal, abort: () => it.abort() };
}
