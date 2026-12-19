import { contextBridge, ipcRenderer } from 'electron';
import type { HotkeyAction, Hotkeys } from '../shared/hotkey.ts';
import type { HistoryEntry, Listing, PopupPayload, RadarStatus, SearchResult, SearchSpec } from '../shared/types.ts';

const api = {
  onPayload: (cb: (p: PopupPayload) => void) => ipcRenderer.on('payload', (_e, p: PopupPayload) => cb(p)),
  search: (spec: SearchSpec): Promise<{ ok: true; result: SearchResult & { hashes: string[] }; divine: number; cachedAt?: number }
    | { ok: false; error: string }> => ipcRenderer.invoke('search', spec),
  more: (queryId: string, offset: number): Promise<{ ok: true; listings: Listing[]; hasMore: boolean } | { ok: false; error: string }> =>
    ipcRenderer.invoke('search:more', queryId, offset),
  history: (): Promise<HistoryEntry[]> => ipcRenderer.invoke('history:list'),
  clearHistory: (): Promise<void> => ipcRenderer.invoke('history:clear'),
  setLeague: (league: string): Promise<void> => ipcRenderer.invoke('league:set', league),
  getHotkeys: (): Promise<Hotkeys> => ipcRenderer.invoke('hotkey:get'),
  /** Returns why the hotkey was refused, or null when saved. */
  setHotkey: (action: HotkeyAction, s: string): Promise<string | null> => ipcRenderer.invoke('hotkey:set', action, s),
  resetHotkeys: (): Promise<void> => ipcRenderer.invoke('hotkey:reset'),
  openUrl: (url: string): Promise<void> => ipcRenderer.invoke('open-url', url),
  close: (): void => ipcRenderer.send('close'),
  onItemIcon: (cb: (p: { key: string; icon: string }) => void) => ipcRenderer.on('item-icon', (_e, p) => cb(p)),
  radar: {
    status: (): Promise<RadarStatus> => ipcRenderer.invoke('radar:status'),
    start: (): Promise<RadarStatus> => ipcRenderer.invoke('radar:start'),
    stop: (): Promise<RadarStatus> => ipcRenderer.invoke('radar:stop'),
    panel: (): Promise<void> => ipcRenderer.invoke('radar:panel'),
    setAuto: (on: boolean): Promise<RadarStatus> => ipcRenderer.invoke('radar:auto', on),
    pickExe: (): Promise<RadarStatus> => ipcRenderer.invoke('radar:pick-exe'),
    onStatus: (cb: (s: RadarStatus) => void) => ipcRenderer.on('radar-status', (_e, s: RadarStatus) => cb(s)),
  },
};

contextBridge.exposeInMainWorld('pc', api);
export type PcApi = typeof api;
