/**
 * A ref for the heading of a view that does not start with a field. Otherwise the focus is lost with
 * the last view's button, and a screen reader says nothing. Outside the components, so that it runs
 * once and not on every render.
 */
export function focusHeading(heading: HTMLElement | null): void {
  heading?.focus();
}
