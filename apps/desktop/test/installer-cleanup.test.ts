import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

it('removes only the installer pairing handoff and protocol handler on a real uninstall', () => {
  const source = readFileSync(
    path.join(import.meta.dirname, '..', 'resources', 'installer.nsh'),
    'utf8',
  );
  const macro = source.match(
    /!macro customUnInstall\s+([\s\S]*?)!macroend/,
  )?.[1];
  expect(macro).toBeDefined();
  const instructions = macro!
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith(';'));
  expect(instructions).toEqual([
    '${ifNot} ${isUpdated}',
    'DeleteRegKey SHCTX "Software\\Classes\\beaconsecureview"',
    'Delete "$APPDATA\\Beacon\\pending-camera-setup.txt"',
    '${endIf}',
  ]);
});
