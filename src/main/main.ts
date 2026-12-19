// Entry point: tray app, hotkey (Alt+Mouse4 by default), popup window, POE2Radar control and IPC.
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, screen, shell, Tray } from 'electron';
import { join } from 'node:path';
import { parseItem } from '../shared/parser.ts';
import { StatIndex, buildSpec } from '../shared/spec.ts';
import type { PopupPayload, RadarStatus, SearchSpec } from '../shared/types.ts';
import { Ninja } from './ninja.ts';
import { DEFAULT_HOTKEYS, hotkeyProblem, isMouse, parseHotkey, type Hotkey, type HotkeyAction, type Hotkeys } from '../shared/hotkey.ts';
import { addHistory, clearHistory, config, defaultLeague, getHistory, getIcon, iconKey, loadConfig, loadHistory,
  currencyIsFresh, loadCurrency, loadTradeData, rememberIcons, saveConfig, type TradeData } from './store.ts';
import { uIOhook, UiohookKey } from 'uiohook-napi';
import { copyHoveredItem, foregroundTitle, isGameFocused } from './system.ts';
import { buildQuery } from '../shared/spec.ts';
import { fetchListings, hasHeadroom, lookupIcon, search } from './trade.ts';
import { RADAR_PANEL_URL, radarStatus, setAutoStart, setRadarExe, startRadar, stopRadar, watchRadar } from './radar.ts';

const POPUP_W = 440, POPUP_H = 600;

let popup: BrowserWindow | null = null;
let tray: Tray | null = null;
let data: TradeData | null = null;
let index: StatIndex | null = null;
const ninja = new Ninja();
let radar: RadarStatus | null = null;
let panel: BrowserWindow | null = null;

const league = () => config.league ?? defaultLeague(data?.leagues ?? []);

if (!app.requestSingleInstanceLock()) app.quit();
// Opened again while running: show the popup, since the app otherwise only lives in the tray.
app.on('second-instance', () => show({ kind: 'history' }));

app.whenReady().then(async () => {
  loadConfig();
  loadHistory();
  createPopup();
  createTray();
  startHotkeyHook();
  watchRadar(onRadarStatus);
  try {
    data = await loadTradeData();
    index = new StatIndex(data.stats);
    ninja.ensure(league()).catch(err => console.error('poe.ninja:', err.message));
    rebuildTrayMenu();
    void fillCurrencyIcons();
    console.log(`Pronto. Liga: ${league()} · ${data.stats.length} stats · ${config.hotkey} no item.`);
  } catch (err) {
    console.error('Falha ao carregar dados do trade:', (err as Error).message);
  }
});

/** Loads the currency icons in the background if missing or a day old, retrying every 10 minutes on failure. */
async function fillCurrencyIcons(): Promise<void> {
  if (!data || currencyIsFresh(data)) return;
  try {
    await loadCurrency(data);
    console.log(`[data] ${Object.keys(data.currency).length} ícones de moeda carregados`);
  } catch (err) {
    console.log('[data] ícones de moeda indisponíveis agora:', (err as Error).message);
    setTimeout(() => void fillCurrencyIcons(), 10 * 60 * 1000);
  }
}

app.on('will-quit', () => uIOhook.stop());
app.on('window-all-closed', () => { /* stay in the tray */ });

// Mouse buttons as libuiohook numbers them: 4 = side button "back" (Mouse4), 5 = "forward" (Mouse5).
const MOUSE_BUTTONS: Record<string, number> = { Mouse3: 3, Mouse4: 4, Mouse5: 5 };

/**
 * One passive hook for mouse and keyboard hotkeys: it only listens, so the key keeps working in every other
 * program (and still reaches the game). Reads the config on each event, so changes apply right away.
 */
function startHotkeyHook(): void {
  const held = new Set<number>();   // ignore keyboard auto-repeat
  const modsMatch = (h: Hotkey, e: { altKey: boolean; ctrlKey: boolean; shiftKey: boolean }) =>
    e.altKey === h.alt && e.ctrlKey === h.ctrl && e.shiftKey === h.shift;
  const fire = (e: { altKey: boolean; ctrlKey: boolean; shiftKey: boolean }, keyMatches: (key: string) => boolean) => {
    const pressed = (s: string) => { const h = parseHotkey(s); return !!h && keyMatches(h.key) && modsMatch(h, e); };
    if (pressed(config.hotkey)) void onHotkey();
    else if (pressed(config.radarHotkey)) void toggleRadar();
  };
  uIOhook.on('mousedown', e => fire(e, key => isMouse(key) && e.button === MOUSE_BUTTONS[key]));
  uIOhook.on('keydown', e => {
    if (held.has(e.keycode)) return;
    held.add(e.keycode);
    fire(e, key => !isMouse(key) && e.keycode === (UiohookKey as Record<string, number>)[key]);
  });
  uIOhook.on('keyup', e => held.delete(e.keycode));
  uIOhook.start();
}

function setHotkey(action: HotkeyAction, s: string): string | null {
  const other = action === 'price' ? config.radarHotkey : config.hotkey;
  const problem = hotkeyProblem(s) ?? (s === other ? `${s} já é o atalho ${action === 'price' ? 'do radar' : 'do price check'}.` : null);
  if (problem) return problem;
  if (action === 'price') config.hotkey = s; else config.radarHotkey = s;
  saveConfig();
  tray?.setToolTip(`PoE2 Price Check (${config.hotkey})`);
  rebuildTrayMenu();
  console.log(`[config] atalho (${action}): ${s}`);
  return null;
}

let radarToggling = false;
/** Radar hotkey: stops it if running, else starts it. Only in the game, like the price check. */
async function toggleRadar(): Promise<void> {
  if (radarToggling || !isGameFocused()) return;
  radarToggling = true;   // starting waits on the Windows permission prompt
  try {
    const { running } = await radarStatus();
    console.log(`[${config.radarHotkey}] ${running ? 'parando' : 'iniciando'} o radar`);
    const s = await radarAction(running ? stopRadar : startRadar);
    if (s.message) tray?.displayBalloon({ title: 'Radar', content: s.message, iconType: 'warning' });
  } finally { radarToggling = false; }
}

let busy = false;
async function onHotkey(): Promise<void> {
  if (busy) return;
  busy = true;
  try { await priceCheck(); } finally { busy = false; }
}

async function priceCheck(): Promise<void> {
  const title = foregroundTitle();
  console.log(`[${config.hotkey}] janela em foco: "${title}"`);
  if (title !== 'Path of Exile 2') return;
  const text = await copyHoveredItem(parseHotkey(config.hotkey)?.shift);
  console.log(text ? `[copy] item copiado:\n${text}` : '[copy] nada de item na área de transferência');
  if (!text) return;   // cursor wasn't over an item
  if (!data || !index) return show({ kind: 'error', message: 'Ainda carregando os dados do trade, tenta de novo em alguns segundos.' });

  const item = parseItem(text);
  if (!item) return;
  const spec = buildSpec(item, index, league(), data.types);

  let quick = null;
  if (item.rarity !== 'Rare' && item.rarity !== 'Magic' && item.rarity !== 'Unique') {
    try { await ninja.ensure(league()); } catch { /* fall back to trade only */ }
    quick = ninja.quick(item.baseType || item.name, league(), item.stackSize);
    if (quick) quick.icon = Object.values(data.currency).find(c => c.name === quick!.name)?.image;
    if (quick) {
      const each = quick.exalted;
      addHistory({ at: new Date().toISOString(), itemName: quick.name, icon: quick.icon, rarity: item.rarity,
        summary: `poe.ninja: ${fmt(each)} ex cada` + (item.stackSize ? ` · pilha ${fmt(each * item.stackSize)} ex` : '') });
    }
  }
  const icon = quick?.icon ?? getIcon(iconKey(item.rarity, item.name, item.baseType));
  show({ kind: 'item', item, spec, quick, leagues: data.leagues, currency: data.currency, icon });
}

function show(payload: PopupPayload): void {
  if (!popup) return;
  const cursor = screen.getCursorScreenPoint();
  const area = screen.getDisplayNearestPoint(cursor).workArea;
  // Open beside the cursor (right side if it fits, else left), clamped to the screen.
  let x = cursor.x + 24;
  if (x + POPUP_W > area.x + area.width) x = cursor.x - POPUP_W - 24;
  const y = Math.min(Math.max(area.y, cursor.y - 120), area.y + area.height - POPUP_H);
  popup.setBounds({ x: Math.max(area.x, x), y, width: POPUP_W, height: POPUP_H });
  popup.webContents.send('payload', payload);
  popup.show();
  popup.focus();
}

function createPopup(): void {
  popup = new BrowserWindow({
    width: POPUP_W, height: POPUP_H, show: false, frame: false, transparent: true, resizable: false,
    skipTaskbar: true, alwaysOnTop: true, fullscreenable: false,
    webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true },
  });
  popup.setAlwaysOnTop(true, 'screen-saver');
  popup.loadFile(join(__dirname, 'index.html'));
  popup.on('blur', () => popup?.hide());
  // Surface popup errors in this process's log (the popup has no visible console).
  popup.webContents.on('console-message', e => {
    if (e.level === 'error' || e.level === 'warning') console.log(`[popup ${e.level}] ${e.message} (${e.sourceId}:${e.lineNumber})`);
  });
}

function createTray(): void {
  tray = new Tray(trayIcon());
  tray.setToolTip(`PoE2 Price Check (${config.hotkey})`);
  tray.on('click', () => show({ kind: 'history' }));
  rebuildTrayMenu();
}

function rebuildTrayMenu(): void {
  if (!tray) return;
  const leagues = data?.leagues ?? [];
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Histórico', click: () => show({ kind: 'history' }) },
    { type: 'separator' },
    { label: radar?.running ? 'Radar: rodando' : 'Radar: parado', enabled: false },
    radar?.running
      ? { label: 'Parar radar', click: () => void radarAction(stopRadar) }
      : { label: 'Iniciar radar', click: () => void radarAction(startRadar), enabled: !!radar?.gameRunning },
    { label: 'Painel do radar', click: openRadarPanel, enabled: !!radar?.running },
    { label: 'Iniciar radar junto com o PoE2', type: 'checkbox', checked: config.radarAutoStart,
      click: item => { setAutoStart(item.checked); void refreshRadar(); } },
    { label: `Atalhos: ${config.hotkey} · radar ${config.radarHotkey}…`, click: () => show({ kind: 'settings' }) },
    { label: 'Configurar radar…', click: () => show({ kind: 'radar' }) },
    { type: 'separator' },
    { label: `Liga: ${league()}`, submenu: leagues.map(l => ({
      label: l, type: 'radio' as const, checked: l === league(), click: () => setLeague(l) })) },
    { type: 'separator' },
    { label: 'Sair', click: () => app.quit() },
  ]));
}

function setLeague(l: string): void {
  config.league = l;
  saveConfig();
  rebuildTrayMenu();
  ninja.ensure(l).catch(() => {});
}

// Same query within a few minutes → reuse the answer instead of spending trade requests.
const RESULT_TTL_MS = 5 * 60 * 1000;
const resultCache = new Map<string, { at: number; result: Awaited<ReturnType<typeof search>> }>();

ipcMain.handle('search', async (_e, spec: SearchSpec) => {
  try {
    await ninja.ensure(spec.league).catch(() => {});
    const key = spec.league + '|' + JSON.stringify(buildQuery(spec));
    const hit = resultCache.get(key);
    if (hit && Date.now() - hit.at < RESULT_TTL_MS) {
      console.log(`[search] cache: ${spec.name ?? spec.type ?? spec.itemClass}`);
      return { ok: true, result: hit.result, divine: ninja.divineInExalted, cachedAt: hit.at };
    }
    const result = await search(spec, ninja.toExalted);
    resultCache.set(key, { at: Date.now(), result });
    console.log(`[search] ${spec.name ?? spec.type ?? spec.itemClass}: ${result.total} à venda, ${result.listings.length} trazidos`);
    rememberIcons(result.listings.map(l => [iconKey(l.rarity, l.name, l.baseType), l.icon]));
    void fillItemIcon(spec);
    const prices = result.listings.map(l => l.exalted).filter((v): v is number => v !== null).sort((a, b) => a - b);
    const summary = prices.length
      ? `min ${fmt(prices[0])} ex · mediana ${fmt(prices[Math.floor(prices.length / 2)])} ex · ${result.total} resultados`
      : `${result.total} resultados`;
    addHistory({ at: new Date().toISOString(), itemName: spec.name ?? spec.type ?? spec.itemClass,
      icon: result.listings[0]?.icon, rarity: spec.rarity ?? '', summary, tradeUrl: result.tradeUrl, spec });
    return { ok: true, result, divine: ninja.divineInExalted };
  } catch (err) {
    console.log(`[search] erro: ${(err as Error).message}`);
    return { ok: false, error: (err as Error).message };
  }
});

/** Next 10 listings of a search already made (one fetch request). */
ipcMain.handle('search:more', async (_e, queryId: string, offset: number) => {
  const entry = [...resultCache.values()].find(c => c.result.queryId === queryId);
  if (!entry) return { ok: false, error: 'Essa busca expirou, busque de novo.' };
  try {
    const more = await fetchListings(queryId, entry.result.hashes.slice(offset, offset + 10), ninja.toExalted);
    entry.result.listings.push(...more.filter(l => !entry.result.listings.includes(l)));
    rememberIcons(more.map(l => [iconKey(l.rarity, l.name, l.baseType), l.icon]));
    return { ok: true, listings: more, hasMore: entry.result.hashes.length > offset + 10 };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
});

/** If we still have no art for the searched item, look it up once (only when the rate limit has room). */
async function fillItemIcon(spec: SearchSpec): Promise<void> {
  if (!spec.type) return;
  const key = iconKey(spec.rarity === 'unique' ? 'Unique' : '', spec.name ?? '', spec.type);
  if (getIcon(key)) return popup?.webContents.send('item-icon', { key, icon: getIcon(key) });
  if (!hasHeadroom()) return;
  try {
    const icon = await lookupIcon(spec.league, spec.type, spec.name);
    if (!icon) return;
    rememberIcons([[key, icon]]);
    popup?.webContents.send('item-icon', { key, icon });
  } catch (err) {
    console.log(`[icon] ${(err as Error).message}`);
  }
}
ipcMain.handle('history:list', () => getHistory());
ipcMain.handle('history:clear', () => clearHistory());
ipcMain.handle('league:set', (_e, l: string) => setLeague(l));
ipcMain.handle('hotkey:get', (): Hotkeys => ({ price: config.hotkey, radar: config.radarHotkey }));
ipcMain.handle('hotkey:set', (_e, action: HotkeyAction, s: string) => setHotkey(action, s));
ipcMain.handle('hotkey:reset', () => {
  config.radarHotkey = DEFAULT_HOTKEYS.radar;
  setHotkey('price', DEFAULT_HOTKEYS.price);
});
ipcMain.handle('open-url', (_e, url: string) => {
  if (/^https:\/\/(www\.pathofexile\.com|poe\.ninja)\//.test(url)) return shell.openExternal(url);
});
ipcMain.on('close', () => popup?.hide());

ipcMain.handle('radar:status', () => refreshRadar());
ipcMain.handle('radar:start', () => radarAction(startRadar));
ipcMain.handle('radar:stop', () => radarAction(stopRadar));
ipcMain.handle('radar:panel', () => openRadarPanel());
ipcMain.handle('radar:auto', (_e, on: boolean) => { setAutoStart(on); return refreshRadar(); });
ipcMain.handle('radar:pick-exe', async () => {
  const r = await dialog.showOpenDialog({ title: 'Escolha o POE2Radar.Overlay.exe', properties: ['openFile'],
    filters: [{ name: 'POE2Radar', extensions: ['exe'] }] });
  if (!r.canceled && r.filePaths[0]) setRadarExe(r.filePaths[0]);
  return refreshRadar();
});

function onRadarStatus(s: RadarStatus): void {
  const changed = !radar || radar.running !== s.running || radar.gameRunning !== s.gameRunning;
  radar = s;
  if (changed) rebuildTrayMenu();
  if (s.message) console.log('[radar]', s.message);
  popup?.webContents.send('radar-status', s);
}

async function refreshRadar(): Promise<RadarStatus> {
  const s = await radarStatus();
  onRadarStatus(s);
  return s;
}

/** Runs start/stop and returns the fresh status, with the error (if any) as its message. */
async function radarAction(fn: () => Promise<string | null>): Promise<RadarStatus> {
  const err = await fn();
  if (!err) await new Promise(r => setTimeout(r, 600));   // let a stopping radar close its port
  const s = { ...(await radarStatus()), message: err ?? undefined };
  onRadarStatus(s);
  return s;
}

/** The radar's own dashboard (same page as its F12), in a normal window. */
function openRadarPanel(): void {
  if (panel && !panel.isDestroyed()) { panel.show(); panel.focus(); return; }
  panel = new BrowserWindow({ width: 1200, height: 850, title: 'POE2Radar', autoHideMenuBar: true,
    backgroundColor: '#12100c', webPreferences: { contextIsolation: true, sandbox: true } });
  panel.loadURL(RADAR_PANEL_URL);
  panel.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
}

function fmt(n: number): string {
  return String(n >= 100 ? Math.round(n) : n >= 10 ? Number(n.toFixed(1)) : Number(n.toFixed(2)));
}

/** 16x16 gold square with a dark border, so the tray has an icon without shipping an image file. */
function trayIcon(): Electron.NativeImage {
  const size = 16, buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const edge = x === 0 || y === 0 || x === size - 1 || y === size - 1;
    const i = (y * size + x) * 4;
    buf[i] = edge ? 20 : 60; buf[i + 1] = edge ? 20 : 170; buf[i + 2] = edge ? 20 : 230; buf[i + 3] = 255; // BGRA
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size });
}
