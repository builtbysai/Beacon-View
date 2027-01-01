import { readFileSync } from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(
  path.join(process.cwd(), 'public/theme.js'),
  'utf8',
);

function boot(initial: string | null, denied = false) {
  const dataset: { theme?: string } = {};
  const getItem = vi.fn().mockReturnValue(initial);
  if (denied)
    getItem.mockImplementation(() => {
      throw new Error('blocked');
    });
  const removeAttribute = vi.fn(() => {
    delete dataset.theme;
  });
  const setItem = vi.fn();
  const listeners = new Map<string, (event: unknown) => void>();
  runInNewContext(source, {
    document: { documentElement: { dataset, removeAttribute } },
    localStorage: { getItem, setItem },
    window: {
      addEventListener: (type: string, listener: (event: unknown) => void) =>
        listeners.set(type, listener),
    },
  });
  return { dataset, getItem, setItem, listeners };
}

describe('shared theme bootstrap', () => {
  it.each(['light', 'dark'])(
    'applies %s before app mount, without writing',
    (value) => {
      const { dataset, setItem } = boot(value);
      expect(dataset.theme).toBe(value);
      expect(setItem).not.toHaveBeenCalled();
    },
  );

  it.each(['system', 'invalid', null])(
    'falls back to system for %s',
    (value) => {
      expect(boot(value).dataset.theme).toBeUndefined();
    },
  );

  it('does not throw with blocked storage', () => {
    expect(boot(null, true).dataset.theme).toBeUndefined();
  });

  it('follows other tabs and storage clearing, but ignores unrelated keys', () => {
    const { dataset, getItem, listeners } = boot('light');
    getItem.mockReturnValue('dark');
    listeners.get('storage')?.({ key: 'other' });
    expect(dataset.theme).toBe('light');
    listeners.get('storage')?.({ key: 'beacon.theme' });
    expect(dataset.theme).toBe('dark');
    getItem.mockReturnValue(null);
    listeners.get('storage')?.({ key: null });
    expect(dataset.theme).toBeUndefined();
  });

  it('refreshes restored history documents', () => {
    const { dataset, getItem, listeners } = boot('light');
    getItem.mockReturnValue('dark');
    listeners.get('pageshow')?.({ persisted: false });
    expect(dataset.theme).toBe('light');
    listeners.get('pageshow')?.({ persisted: true });
    expect(dataset.theme).toBe('dark');
  });
});
