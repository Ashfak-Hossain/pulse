/**
 * Shown in the frame while a page asks the API for its data. Every signed-in page needs its own
 * loading.tsx with this: without one, a click on a link does nothing until the answer is in.
 */
export function Loading() {
  return (
    <p role="status" className="px-5 py-10 text-muted-foreground lg:px-12">
      Loading…
    </p>
  );
}
