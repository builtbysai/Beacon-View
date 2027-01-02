import { type ComponentType, lazy, Suspense, useState } from 'react';
import { isBusy } from './busy';

function SectionUnavailable() {
  const [working, setWorking] = useState(false);
  return (
    <section role="alert">
      <p>This section couldn’t load. Reload Beacon to try again.</p>
      {working && <p>Finish active viewing or recording before reloading.</p>}
      <button
        className="btn primary"
        type="button"
        onClick={() => {
          if (isBusy()) {
            setWorking(true);
            return;
          }
          window.location.reload();
        }}
      >
        Reload Beacon
      </button>
    </section>
  );
}

/** Loads a rarely used screen on first use so the main bundle stays small (F9). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyPage<Page extends ComponentType<any>>(
  load: () => Promise<{ default: Page }>,
): Page {
  // A missing chunk after an update is a section-level failure, not a
  // render failure that should tear down the whole app. Never auto-reload
  // while a camera or recording may be active.
  const Loaded = lazy(() =>
    load().catch(() => ({ default: SectionUnavailable as unknown as Page })),
  );
  function LazyPage(props: React.ComponentProps<Page>) {
    return (
      <Suspense fallback={<p role="status">Loadingâ€¦</p>}>
        <Loaded {...props} />
      </Suspense>
    );
  }
  return LazyPage as unknown as Page;
}
