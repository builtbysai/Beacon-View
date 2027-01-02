import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import './Walkthrough.css';
import { isBusy } from './busy';

const stops = [
  ['dashboard', 'Home', 'Check camera status and find your favorites here.'],
  ['home', 'Home', 'Check the cameras you have access to here.'],
  [
    'setup',
    'Add device',
    'Start here to connect a spare phone. You can choose the device later.',
  ],
  ['menu', 'Navigation', 'This button opens the main menu. Let’s look inside.'],
  [
    'cameras',
    'Cameras',
    'Check which cameras are online. Choose one here when you’re ready to watch.',
  ],
  ['events', 'Activity', 'Review recent events from cameras you can access.'],
  [
    'settings',
    'Settings',
    'Manage your preferences or choose “Show me around” to replay this guide.',
  ],
] as const;

function visibleStops(active?: (typeof stops)[number]) {
  // Measure the real drawer in its expanded position before paint. Keep
  // it inert throughout so its own focus trap and actions stay inactive.
  const drawer = document.querySelector<HTMLElement>(
    '#primary-sidebar[data-state="closed"]',
  );
  drawer?.setAttribute('data-preview', '');

  const result: { stop: (typeof stops)[number]; rect: DOMRect }[] = [];
  for (const stop of stops) {
    const [id] = stop;
    const node = document.querySelector<HTMLElement>(`[data-walk="${id}"]`);
    if (
      !node ||
      (node.closest('[aria-hidden="true"],[hidden],[inert]') &&
        !drawer?.contains(node)) ||
      node.checkVisibility?.({
        visibilityProperty: true,
        opacityProperty: true,
      }) === false
    )
      continue;
    const rect = node.getBoundingClientRect();
    if (
      !rect.width ||
      !rect.height ||
      rect.right <= 0 ||
      rect.left >= innerWidth ||
      rect.bottom <= 0 ||
      rect.top >= innerHeight
    )
      continue;
    if (id === 'home' && result.length) continue;
    if (id === 'menu' && !drawer) continue;
    result.push({ stop, rect });
  }
  const step = active ?? result[0]?.stop;
  const anchor = document.querySelector('[data-walk="' + step?.[0] + '"]');
  if (!anchor || !drawer?.contains(anchor))
    drawer?.removeAttribute('data-preview');
  return result;
}

function firstVisit(account: string) {
  try {
    return (
      !!account &&
      !sessionStorage.getItem('beacon_pending_invite') &&
      !localStorage.getItem('beacon.homeGuide.v1.' + account) &&
      !localStorage.getItem('beacon.walk.v1.' + account)
    );
  } catch {
    return false;
  }
}

export function Walkthrough({
  account,
  home,
  fresh,
  replay,
  consume,
}: {
  account: string;
  home: boolean;
  fresh: boolean;
  replay: boolean;
  consume: () => void;
}) {
  const [open, setOpen] = useState(
    () => home && fresh && !isBusy() && firstVisit(account),
  );
  useLayoutEffect(() => {
    if (replay) {
      consume();
      setOpen(home && !isBusy());
    } else if (!home) setOpen(false);
  }, [home, replay, consume]);
  return home && open ? (
    <Spotlight account={account} dismiss={() => setOpen(false)} />
  ) : null;
}

function Spotlight({
  account,
  dismiss,
}: {
  account: string;
  dismiss: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [targets, setTargets] = useState<ReturnType<typeof visibleStops>>([]);
  const [current, select] = useState<(typeof stops)[number]>();
  const selected = useRef(current);
  const index = targets.findIndex((item) => item.stop === current);
  const target = targets[index];
  useLayoutEffect(() => {
    const modal = dialog.current;
    const initial = visibleStops();
    if (isBusy() || !modal || !initial.length || !modal.showModal) {
      dismiss();
      return;
    }
    selected.current = initial[0]?.stop;
    setTargets(initial);
    select(initial[0]?.stop);
    try {
      localStorage.setItem('beacon.walk.v1.' + account, '1');
    } catch {
      /* Explicit replay also works without storage. */
    }
    modal.showModal();
    function update() {
      setTargets(visibleStops(selected.current));
    }
    const observer = new MutationObserver((records) => {
      if (records.some((record) => !modal?.contains(record.target))) update();
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: [
        'class',
        'style',
        'hidden',
        'aria-hidden',
        'data-walk',
        'inert',
      ],
    });
    const resize = new ResizeObserver(update);
    for (const node of document.querySelectorAll('[data-walk]'))
      resize.observe(node);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      observer.disconnect();
      resize.disconnect();
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
      document
        .querySelector('#primary-sidebar')
        ?.removeAttribute('data-preview');
      modal.close();
    };
  }, [account]);

  // React can remove the dialog before Chrome restores native focus.
  useEffect(() => {
    return () => {
      if (document.activeElement === document.body)
        document
          .querySelector<HTMLElement>('#main-content')
          ?.focus({ preventScroll: true });
    };
  }, []);
  useLayoutEffect(() => {
    if (!current) return;
    if (selected.current !== current) {
      selected.current = current;
      setTargets(visibleStops(current));
      return;
    }
    if (!target || !panel.current) {
      dismiss();
      return;
    }
    const card = panel.current;
    const r = target.rect;
    const gap = 14;
    const clamp = (v: number, max: number) => Math.max(0, Math.min(v, max));
    const w = dialog.current!.clientWidth;
    const h = dialog.current!.clientHeight;
    const x = r.left - dialog.current!.getBoundingClientRect().left;
    const y = r.top - dialog.current!.getBoundingClientRect().top;
    const right = x + r.width + gap;
    const beside = right + card.offsetWidth <= w;
    const below = y + r.height + gap;
    card.style.left =
      (beside
        ? right
        : clamp(x + (r.width - card.offsetWidth) / 2, w - card.offsetWidth)) +
      'px';
    card.style.maxHeight = (beside ? h : Math.max(y - gap, h - below)) + 'px';
    card.style.top =
      (beside
        ? clamp(y, h - card.offsetHeight)
        : h - below >= y - gap
          ? below
          : y - gap - card.offsetHeight) + 'px';
  }, [target, dismiss]);
  useLayoutEffect(() => {
    panel.current?.focus({ preventScroll: true });
  }, [current]);

  const rect = target?.rect;
  const stop = target?.stop;
  const last = index === targets.length - 1;
  return (
    <dialog
      onKeyDown={(event) => event.stopPropagation()}
      className="walk"
      ref={dialog}
      aria-labelledby="walk-title"
      aria-describedby="walk-copy"
      onCancel={dismiss}
    >
      {rect && stop && (
        <>
          <div
            className="walk-frame"
            style={{
              left: rect.left - 3,
              top: rect.top - 3,
              width: rect.width + 6,
              height: rect.height + 6,
            }}
          />
          <div className="walk-panel" ref={panel} tabIndex={-1}>
            <div aria-live="polite" aria-atomic="true">
              <small>
                Step {index + 1} of {targets.length}
              </small>
              <h2 id="walk-title">{stop[1]}</h2>
              <p id="walk-copy">{stop[2]}</p>
            </div>
            <footer>
              <button onClick={dismiss}>Skip</button>
              {index > 0 && (
                <button onClick={() => select(targets[index - 1]!.stop)}>
                  Back
                </button>
              )}
              <button
                className="btn primary"
                onClick={() =>
                  last ? dismiss() : select(targets[index + 1]!.stop)
                }
              >
                {last ? 'Finish' : 'Next'}
              </button>
            </footer>
          </div>
        </>
      )}
    </dialog>
  );
}
