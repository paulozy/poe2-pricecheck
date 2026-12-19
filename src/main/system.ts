// Windows bits: which window is in front, and copying the hovered item from the game.
import { clipboard } from 'electron';
import koffi from 'koffi';
import { uIOhook, UiohookKey } from 'uiohook-napi';
import { isItemText } from '../shared/parser.ts';

const user32 = koffi.load('user32.dll');
const GetForegroundWindow = user32.func('void* __stdcall GetForegroundWindow()');
const GetWindowTextW = user32.func('int __stdcall GetWindowTextW(void* hWnd, _Out_ uint16_t* lpString, int nMaxCount)');

export function foregroundTitle(): string {
  const hwnd = GetForegroundWindow();
  if (!hwnd) return '';
  const buf = Buffer.alloc(512);
  const n = GetWindowTextW(hwnd, buf, 256) as number;
  return buf.toString('utf16le', 0, n * 2);
}

export function isGameFocused(): boolean {
  return foregroundTitle() === 'Path of Exile 2';
}

/**
 * Presses Ctrl+Alt+C once (the game's own "copy advanced item text") and reads the clipboard; if nothing
 * arrives, tries plain Ctrl+C once. The user's previous clipboard text is restored afterwards.
 * Returns null if nothing item-like arrived.
 */
export async function copyHoveredItem(shiftHeld = false, timeoutMs = 800): Promise<string | null> {
  const previous = await clipboard.readText();
  try {
    // A Shift still held from the hotkey would turn the copy into Ctrl+Alt+Shift+C.
    if (shiftHeld) uIOhook.keyToggle(UiohookKey.Shift, 'up');
    let text = await tapAndRead([UiohookKey.Ctrl, UiohookKey.Alt], timeoutMs);
    if (!text) {
      console.log('[copy] Ctrl+Alt+C não trouxe nada, tentando Ctrl+C');
      text = await tapAndRead([UiohookKey.Ctrl], timeoutMs);
    }
    if (text && !isItemText(text)) console.log(`[copy] veio texto que não é item: ${JSON.stringify(text.slice(0, 120))}`);
    return isItemText(text) ? text : null;
  } finally {
    await clipboard.writeText(previous);
  }
}

async function tapAndRead(modifiers: number[], timeoutMs: number): Promise<string> {
  await clipboard.writeText('');
  try {
    uIOhook.keyTap(UiohookKey.C, modifiers);
  } catch (err) {
    console.error('[copy] falha ao enviar tecla:', (err as Error).message);
    return '';
  }
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    await new Promise(r => setTimeout(r, 25));
    const text = await clipboard.readText();
    if (text) return text;
  }
  return '';
}
