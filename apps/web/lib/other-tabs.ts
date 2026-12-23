// One for the whole page: a channel does not hear itself, but a second one here would
let channel: BroadcastChannel | undefined;
const pulseTabs = () => (channel ??= new BroadcastChannel('pulse-person-changed'));

/**
 * Tells Pulse's other open tabs that someone signed in or out in this one. They share its cookies,
 * so without this they would keep showing the last person, but act as the new one.
 */
export function tellOtherTabs(): void {
  pulseTabs().postMessage(null);
}

/** Calls `run` when someone signs in or out in another tab. Returns how to stop listening. */
export function onPersonChanged(run: () => void): () => void {
  const tabs = pulseTabs();
  tabs.addEventListener('message', run);
  return () => tabs.removeEventListener('message', run);
}
