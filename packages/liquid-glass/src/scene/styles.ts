/** The CSS that glass and its controls need. */

import css from "./styles.css?raw";

/** Puts it before the page's own styles, so those win. */
export function addStyles(): void {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  document.adoptedStyleSheets = [sheet, ...document.adoptedStyleSheets];
}
