/**
 * Opens a page with a full load, for when the signed-in person changes: nothing cached for the last
 * one survives. It replaces the current page, so Back does not return to it.
 */
export function loadPage(path: string): void {
  window.location.replace(path);
}
