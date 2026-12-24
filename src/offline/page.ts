// What the page does so that it works without internet and can be installed like an app.

interface InstallEvent extends Event {
  prompt(): Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/** Tells when the browser can install the page, and when it cannot any more. The browser says so early, so call this first. */
export function onInstallable(tell: (install: (() => void) | undefined) => void): void {
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    const event = e as InstallEvent;
    tell(() => void event.prompt().then(({ outcome }) => outcome === 'accepted' && tell(undefined)));
  });
  addEventListener('appinstalled', () => tell(undefined));
}

/** Keeps the page on the computer. With a new version it calls onUpdate. Nothing changes before use() or a later visit. */
export async function startOffline(needsDesktopEditor: boolean, onUpdate: (use: () => void) => void): Promise<void> {
  // While somebody works on the playground itself, an old file must never come out of a cache.
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const { serviceWorker } = navigator;
  let isAsked = false;
  serviceWorker.addEventListener('controllerchange', () => isAsked && location.reload());
  const registration = await serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { updateViaCache: 'none' });
  const tell = (worker: ServiceWorker): void =>
    onUpdate(() => {
      isAsked = true;
      worker.postMessage('use');
    });
  if (registration.waiting && serviceWorker.controller) tell(registration.waiting);
  registration.addEventListener('updatefound', () => {
    const worker = registration.installing;
    // The first one of all is no update.
    if (!worker || !registration.active) return;
    worker.addEventListener('statechange', () => worker.state === 'installed' && tell(worker));
  });
  if (needsDesktopEditor) (await serviceWorker.ready).active?.postMessage('desktop');
}
