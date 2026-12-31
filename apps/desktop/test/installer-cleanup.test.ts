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

it('does not recreate or overwrite the setup handoff during an automatic update', () => {
  const source = readFileSync(
    path.join(import.meta.dirname, '..', 'resources', 'installer.nsh'),
    'utf8',
  );
  const macro = source.match(/!macro customInstall\s+([\s\S]*?)!macroend/)?.[1];
  expect(macro).toBeDefined();
  const instructions = macro!
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith(';'));
  const handoff = instructions.findIndex((line) =>
    line.startsWith('CreateDirectory'),
  );
  expect(instructions.slice(handoff - 1, handoff + 5)).toEqual([
    '${ifNot} ${isUpdated}',
    'CreateDirectory "$APPDATA\\Beacon"',
    'FileOpen $0 "$APPDATA\\Beacon\\pending-camera-setup.txt" w',
    'FileWrite $0 "$EXEFILE"',
    'FileClose $0',
    '${endIf}',
  ]);
  expect(
    instructions.filter((line) => line.includes('pending-camera-setup.txt')),
  ).toHaveLength(1);
});
