// Hotkey strings like "Alt+Mouse4", "Ctrl+D" or "F5": validation and labels, shared by main and the popup.

export interface Mods { ctrl: boolean; alt: boolean; shift: boolean }
/** The two things a hotkey can do: price check the hovered item, or start/stop the radar. */
export type HotkeyAction = 'price' | 'radar';
export type Hotkeys = Record<HotkeyAction, string>;
export const DEFAULT_HOTKEYS: Hotkeys = { price: 'Alt+Mouse4', radar: 'Alt+Mouse5' };

export interface Hotkey extends Mods { key: string }

const KEY = /^(Mouse[345]|F([1-9]|1\d|2[0-4])|[A-Z]|\d|Numpad\d|Insert|Delete|Home|End|PageUp|PageDown)$/;

export const isMouse = (key: string) => key.startsWith('Mouse');

/** Parses a hotkey string; null when it's malformed or uses a key we don't support. */
export function parseHotkey(s: string): Hotkey | null {
  const parts = s.split('+');
  const key = parts.pop()!;
  if (!KEY.test(key) || parts.some(p => !['Ctrl', 'Alt', 'Shift'].includes(p))) return null;
  return { key, ctrl: parts.includes('Ctrl'), alt: parts.includes('Alt'), shift: parts.includes('Shift') };
}

export function formatHotkey(h: Hotkey): string {
  return [h.ctrl && 'Ctrl', h.alt && 'Alt', h.shift && 'Shift', h.key].filter(Boolean).join('+');
}

/** DOM KeyboardEvent.code → our key name ("KeyD" → "D", "Digit1" → "1"). */
export const keyFromCode = (code: string) => code.replace(/^(Key|Digit)/, '');

/** DOM MouseEvent.button → our key name; null for left/right click. */
export const keyFromMouse = (button: number) => ({ 1: 'Mouse3', 3: 'Mouse4', 4: 'Mouse5' } as Record<number, string>)[button] ?? null;

/** Why this hotkey can't be used (shown to the user), or null if it's fine. */
export function hotkeyProblem(s: string): string | null {
  const h = parseHotkey(s);
  if (!h) return 'Essa tecla não dá pra usar. Tente uma letra com Ctrl ou Alt, F1 a F12 ou um botão do mouse.';
  if (/^([A-Z]|\d|Numpad\d)$/.test(h.key) && !h.ctrl && !h.alt) return 'Letras e números precisam de Ctrl ou Alt junto, senão disparam enquanto você joga ou digita.';
  if (h.key === 'C' && h.ctrl) return 'O app já usa Ctrl+C pra copiar o item. Escolha outra combinação.';
  if (h.key === 'F4' && h.alt) return 'Alt+F4 fecha o jogo. Escolha outra combinação.';
  return null;
}
