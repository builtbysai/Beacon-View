import { useCallback, useEffect, useRef, useState } from 'react';

import { request } from './api';

/** Home and Away modes (ADR 0094). */
export type HouseholdModeName = 'home' | 'away';

export interface ScheduleWindow {
  /** 0 is Sunday. */
  days: number[];
  start: string;
  end: string;
  timeZone: string;
}

export interface ModeSettings {
  muteMotionWhenHome: boolean;
  pauseCamerasWhenHome: boolean;
  resumeCamerasWhenAway: boolean;
  schedule: { windows: ScheduleWindow[] } | null;
}

export interface HouseholdModeState {
  mode: HouseholdModeName;
  source: 'manual' | 'schedule';
  changedAt: string;
  settings: ModeSettings;
  canChange: boolean;
}

const MODE_EVENT = 'beacon:household-mode';
export const MAX_SCHEDULE_WINDOWS = 8;
export const DAY_LABELS = [
  { label: 'Sun', name: 'Sunday' },
  { label: 'Mon', name: 'Monday' },
  { label: 'Tue', name: 'Tuesday' },
  { label: 'Wed', name: 'Wednesday' },
  { label: 'Thu', name: 'Thursday' },
  { label: 'Fri', name: 'Friday' },
  { label: 'Sat', name: 'Saturday' },
] as const;

/** A new window: weekday evenings in this device's time zone. */
export function defaultWindow(): ScheduleWindow {
  let timeZone = 'UTC';
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    // Keep UTC.
  }
  return { days: [1, 2, 3, 4, 5], start: '18:00', end: '23:00', timeZone };
}

function clockLabel(value: string) {
  const [hour, minute] = value.split(':').map(Number);
  return new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'UTC',
  }).format(Date.UTC(2000, 0, 1, hour, minute));
}

/** Format wall-clock values without shifting them into the viewer's zone. */
export function describeWindow(window: ScheduleWindow): string {
  const days = [...window.days].sort((a, b) => a - b);
  const consecutive = days.every(
    (day, index) => index === 0 || day === days[index - 1]! + 1,
  );
  const names = days.map((day) => DAY_LABELS[day]!.label);
  const text =
    days.length === 7
      ? 'Every day'
      : consecutive && days.length > 2
        ? `${names[0]} to ${names[names.length - 1]}`
        : names.join(', ');
  return `${text}, ${clockLabel(window.start)} to ${clockLabel(window.end)}${window.end < window.start ? ' the next day' : ''}`;
}

function isModeState(value: unknown): value is HouseholdModeState {
  const candidate = value as Partial<HouseholdModeState> | null;
  return (
    !!candidate &&
    (candidate.mode === 'home' || candidate.mode === 'away') &&
    typeof candidate.changedAt === 'string' &&
    !!candidate.settings
  );
}

/** Tells every mounted mode control that the mode changed. */
export function announceModeChange(): void {
  window.dispatchEvent(new Event(MODE_EVENT));
}

/**
 * The household's mode, kept fresh: reloaded on the household event the
 * server sends when anyone (or the schedule) changes it.
 */
export function useHouseholdMode(): {
  state: HouseholdModeState | null;
  failed: boolean;
  refresh: () => Promise<void>;
  setMode: (mode: HouseholdModeName) => Promise<void>;
  saveSettings: (settings: ModeSettings) => Promise<void>;
} {
  const [state, setState] = useState<HouseholdModeState | null>(null);
  const [failed, setFailed] = useState(false);
  const refreshRevision = useRef(0);

  const load = useCallback(async () => {
    const revision = ++refreshRevision.current;
    try {
      const next = await request<HouseholdModeState>('/api/household/mode');
      if (!isModeState(next)) throw new Error('Unexpected mode response');
      if (revision !== refreshRevision.current) return;
      setState(next);
      setFailed(false);
    } catch {
      if (revision === refreshRevision.current) setFailed(true);
    }
  }, []);

  useEffect(() => {
    const reload = () => void load();
    reload();
    window.addEventListener(MODE_EVENT, reload);
    return () => {
      ++refreshRevision.current;
      window.removeEventListener(MODE_EVENT, reload);
    };
  }, [load]);

  const setMode = useCallback(async (mode: HouseholdModeName) => {
    const next = await request<HouseholdModeState>('/api/household/mode', {
      body: JSON.stringify({ mode }),
      method: 'PUT',
    });
    ++refreshRevision.current;
    setState(next);
    setFailed(false);
  }, []);

  const saveSettings = useCallback(async (settings: ModeSettings) => {
    const next = await request<HouseholdModeState>(
      '/api/household/mode-settings',
      { body: JSON.stringify(settings), method: 'PUT' },
    );
    ++refreshRevision.current;
    setState(next);
    setFailed(false);
  }, []);

  return { failed, refresh: load, saveSettings, setMode, state };
}
