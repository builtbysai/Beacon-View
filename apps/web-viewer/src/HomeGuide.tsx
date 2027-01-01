import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import './HomeGuide.css';

export function HomeGuide({
  account,
  manager,
  empty,
  pending,
  initial,
  setup,
  children,
}: {
  account: string;
  manager: boolean;
  empty: boolean;
  pending: boolean;
  initial: boolean;
  setup: (here: boolean) => void;
  children: (replay: ReactNode) => ReactNode;
}) {
  const key = 'beacon.homeGuide.v1.' + account;
  const [step, setStep] = useState(() => {
    try {
      return initial &&
        empty &&
        !pending &&
        !sessionStorage.getItem('beacon_pending_invite') &&
        !localStorage.getItem(key)
        ? 1
        : 0;
    } catch {
      return 0;
    }
  });
  const heading = useRef<HTMLHeadingElement>(null);
  const replay = useRef<HTMLButtonElement>(null);
  const started = useRef(false);
  useLayoutEffect(() => {
    if (step) {
      if (!started.current) {
        started.current = true;
        // Leaving Home also dismisses the automatic introduction.
        try {
          localStorage.setItem(key, 'seen');
        } catch {
          /* Keep navigation usable in private browsing. */
        }
      }
      heading.current?.focus();
    } else if (started.current) replay.current?.focus();
  }, [step, key]);
  if (!step)
    return children(
      <button ref={replay} className="btn secondary" onClick={() => setStep(1)}>
        Quick tour
      </button>,
    );
  const add = manager && empty && !pending;
  const steps: [string, string][] = [];
  if (add) {
    steps.push([
      'How will you use this device?',
      'Watch here using a second device as the camera, or set up this device to capture video.',
    ]);
  } else if (manager && pending) {
    steps.push([
      'Finish connecting your device',
      'Open Cameras to review pending devices. Finish setup on the camera device.',
    ]);
  } else if (empty) {
    steps.push([
      'Get camera access',
      'Ask the owner or an admin to share a camera with you. It will appear in Cameras.',
    ]);
  }
  if (add)
    steps.push([
      'Connect another device',
      'Choose Add a device, then Another device. Show the pairing code here and enter it on the camera device.',
    ]);
  steps.push(
    [
      'Watch live',
      'When a camera is online, open Cameras and select it to watch live.',
    ],
    [
      'Find clips and settings',
      'Open Activity and choose Clips to review available recordings. Open Settings to adjust viewing preferences.',
    ],
  );
  const [title, body] = steps[Math.min(step, steps.length) - 1]!;
  const currentStep = Math.min(step, steps.length);
  const last = currentStep === steps.length;
  return (
    <section className="home-tour" aria-label="Quick tour">
      <div className="home-tour-progress">
        <div>
          <span>
            Step {currentStep} of {steps.length}
          </span>
          <progress
            aria-label="Tour progress"
            value={currentStep}
            max={steps.length}
          />
        </div>
        <button className="btn secondary" onClick={() => setStep(0)}>
          Skip
        </button>
      </div>
      <h2 ref={heading} tabIndex={-1}>
        {title}
      </h2>
      <p>{body}</p>
      <div
        className={
          add && currentStep <= 2
            ? 'home-tour-actions with-setup'
            : 'home-tour-actions'
        }
      >
        {currentStep > 1 && (
          <button
            className="btn secondary"
            onClick={() => setStep(currentStep - 1)}
          >
            Back
          </button>
        )}
        {add && currentStep <= 2 && (
          <button
            className="btn secondary"
            onClick={() => setup(currentStep === 1)}
          >
            {currentStep === 1 ? 'Use this device as a camera' : 'Add a device'}
          </button>
        )}
        <button
          className="btn primary"
          onClick={() => setStep(last ? 0 : currentStep + 1)}
        >
          {last ? 'Done' : add && currentStep === 1 ? 'Watch here' : 'Next'}
        </button>
      </div>
    </section>
  );
}
