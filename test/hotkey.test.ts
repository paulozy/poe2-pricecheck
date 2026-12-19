import test from 'node:test';
import assert from 'node:assert/strict';
import { formatHotkey, hotkeyProblem, keyFromCode, keyFromMouse, parseHotkey } from '../src/shared/hotkey.ts';

test('hotkey strings round-trip', () => {
  for (const s of ['Alt+Mouse4', 'Ctrl+Alt+Shift+D', 'F5', 'Mouse5', 'Ctrl+1']) {
    assert.equal(formatHotkey(parseHotkey(s)!), s);
    assert.equal(hotkeyProblem(s), null);
  }
});

test('unusable hotkeys are refused', () => {
  for (const s of ['', 'D', 'Shift+D', '1', 'Ctrl+C', 'Ctrl+Alt+C', 'Alt+F4', 'Space', 'Mouse1', 'Foo+D', 'F25']) {
    assert.ok(hotkeyProblem(s), s);
  }
});

test('browser events map to key names', () => {
  assert.equal(keyFromCode('KeyD'), 'D');
  assert.equal(keyFromCode('Digit1'), '1');
  assert.equal(keyFromCode('F5'), 'F5');
  assert.equal(keyFromMouse(3), 'Mouse4');
  assert.equal(keyFromMouse(0), null);
});
