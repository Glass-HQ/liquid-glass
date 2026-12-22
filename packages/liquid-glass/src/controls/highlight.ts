/** The pill under the row that is pointed at. It slides from row to row, and fades in and out. */

export class Highlight {
  readonly #pill: HTMLElement;
  #target: HTMLElement | null = null;
  #at = "";
  /** The row may move or change size while it is lit. */
  readonly #sizes = new ResizeObserver(() => this.#place(false));

  constructor(pill: HTMLElement) {
    this.#pill = pill;
  }

  /** Goes under a row, or away. Both are positioned in the same element. */
  to(target: HTMLElement | null): void {
    if (target === this.#target) return;
    const slides = this.#target !== null;
    this.#target = target;
    this.#sizes.disconnect();
    this.#pill.style.opacity = target ? "1" : "0";
    if (!target) return;
    this.#place(slides);
    const list = this.#pill.parentElement!;
    for (const element of [target, list, ...list.children])
      if (element !== this.#pill) this.#sizes.observe(element, { box: "border-box" });
  }

  #place(slides: boolean): void {
    const target = this.#target;
    if (!target) return;
    let [x, y] = [0, 0];
    for (
      let element: HTMLElement | null = target;
      element && element !== this.#pill.offsetParent;
      element = element.offsetParent as HTMLElement | null
    ) {
      x += element.offsetLeft;
      y += element.offsetTop;
    }
    const at = [x, y, target.offsetWidth, target.offsetHeight].join();
    if (at === this.#at && !slides) return;
    this.#at = at;
    const { style } = this.#pill;
    style.transitionProperty = slides ? "" : "opacity";
    style.width = `${target.offsetWidth}px`;
    style.height = `${target.offsetHeight}px`;
    style.transform = `translate(${x}px, ${y}px)`;
  }
}
