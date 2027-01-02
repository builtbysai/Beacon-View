import { useEffect, useRef, useState } from 'react';
import { request } from './api';
import { SettingsRow } from './SettingsUI';

const OPTIONS = [
  { days: 1, label: '1 day' },
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
] as const;

async function readDuration() {
  const result = await request<{ days: number }>('/api/motion-retention');
  if (!OPTIONS.some((option) => option.days === result.days))
    throw new Error('Unknown duration');
  return result.days;
}

export function MotionRetentionSettings() {
  const [days, setDays] = useState<number | null>(null);
  const [error, setError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [attempt, setAttempt] = useState(0);
  const revision = useRef(0);
  const writing = useRef(false);

  useEffect(() => {
    const current = ++revision.current;
    setError(false);
    void readDuration()
      .then((value) => {
        if (current === revision.current) setDays(value);
      })
      .catch(() => {
        if (current === revision.current) setError(true);
      });
    return () => {
      revision.current++;
    };
  }, [attempt]);

  // Retention may cause pruning. Never send a second write from a generic
  // autosave Retry after a lost response; reconcile the selected duration first.
  async function choose(nextDays: number) {
    if (
      writing.current ||
      days === null ||
      nextDays === days ||
      !OPTIONS.some((option) => option.days === nextDays)
    )
      return;
    const current = revision.current;
    writing.current = true;
    setSaving(true);
    setMessage('');
    try {
      const result = await request<{ days: number }>('/api/motion-retention', {
        body: JSON.stringify({ days: nextDays }),
        method: 'PUT',
      });
      if (result.days !== nextDays) throw new Error('Unknown save result');
      if (current === revision.current) {
        setDays(result.days);
        setMessage('Duration saved.');
      }
    } catch {
      if (current !== revision.current) return;
      try {
        const actual = await readDuration();
        if (current !== revision.current) return;
        setDays(actual);
        setMessage(
          actual === nextDays
            ? 'Duration confirmed.'
            : 'Change not confirmed. Current duration shown.',
        );
      } catch {
        if (current !== revision.current) return;
        setDays(null);
        setError(true);
        setMessage('Change could not be confirmed.');
      }
    } finally {
      writing.current = false;
      if (current === revision.current) setSaving(false);
    }
  }

  return (
    <SettingsRow
      title="Motion history"
      description="Keep motion event metadata for this long. Shortening the period can remove older events. Recorded clips are unaffected."
    >
      {days === null ? (
        error ? (
          <span role="alert">
            {message && `${message} `}Could not load motion history duration.{' '}
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setMessage('');
                setAttempt((value) => value + 1);
              }}
            >
              Retry
            </button>
          </span>
        ) : (
          <span role="status">Loading duration…</span>
        )
      ) : (
        <div className="history-control">
          <select
            className="history-duration"
            aria-label="Keep motion history for"
            disabled={saving}
            value={days}
            onChange={(event) => void choose(Number(event.target.value))}
          >
            {OPTIONS.map((option) => (
              <option key={option.days} value={option.days}>
                {option.label}
              </option>
            ))}
          </select>
          {(saving || message) && (
            <span role="status">{saving ? 'Saving…' : message}</span>
          )}
        </div>
      )}
    </SettingsRow>
  );
}
