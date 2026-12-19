// Controls the POE2Radar overlay (a separate, elevated program): start via UAC, status and stop via its local API.
import { app } from 'electron';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { config, saveConfig } from './store.ts';
import type { RadarStatus } from '../shared/types.ts';

export const RADAR_PORT = 7777;
const BASE = `http://localhost:${RADAR_PORT}`;


/** The configured exe, else the sibling POE2Radar checkout's publish/ or Debug build. */
export function radarExe(): string | null {
  if (config.radarExe && existsSync(config.radarExe)) return config.radarExe;
  const sibling = resolve(app.getAppPath(), '..', 'POE2Radar');
  const candidates = [
    join(sibling, 'publish', 'POE2Radar.Overlay.exe'),
    join(sibling, 'src', 'POE2Radar.Overlay', 'bin', 'Release', 'net10.0-windows', 'win-x64', 'POE2Radar.Overlay.exe'),
    join(sibling, 'src', 'POE2Radar.Overlay', 'bin', 'Debug', 'net10.0-windows', 'POE2Radar.Overlay.exe'),
  ];
  return candidates.find(existsSync) ?? null;
}

export function setRadarExe(path: string): void { config.radarExe = path; saveConfig(); }
export function setAutoStart(on: boolean): void { config.radarAutoStart = on; saveConfig(); }

async function health(): Promise<{ inGame: boolean } | null> {
  try {
    const res = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(800) });
    return res.ok ? await res.json() : null;
  } catch { return null; }
}

/** Whether a PoE2 client process is running (the radar exits right away without one). */
export function gameRunning(): Promise<boolean> {
  return new Promise(res => {
    execFile('tasklist', ['/FO', 'CSV', '/NH'], { windowsHide: true }, (err, out) => {
      res(!err && /"PathOfExile[^"]*\.exe"/i.test(out));
    });
  });
}

export async function radarStatus(): Promise<RadarStatus> {
  const [h, game] = await Promise.all([health(), gameRunning()]);
  return { running: !!h, inGame: !!h?.inGame, gameRunning: game, exe: radarExe(), autoStart: !!config.radarAutoStart };
}

/** Starts the radar elevated: Windows shows its UAC prompt. Resolves with an error message, or null on success. */
export async function startRadar(): Promise<string | null> {
  const exe = radarExe();
  if (!exe) return 'Não achei o POE2Radar.Overlay.exe. Escolha o executável na aba Radar.';
  if (!(await gameRunning())) return 'Abra o PoE2 primeiro: o radar fecha sozinho se o jogo não estiver rodando.';
  if (await health()) return null;
  const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
  const cmd = `Start-Process -FilePath ${q(exe)} -WorkingDirectory ${q(dirname(exe))} -Verb RunAs -WindowStyle Minimized`;
  const err = await new Promise<string | null>(res => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { windowsHide: true },
      e => res(e ? 'O radar não foi iniciado (permissão de administrador negada?).' : null));
  });
  if (err) return err;
  // Give it a few seconds to attach and open its API.
  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 500));
    if (await health()) return null;
  }
  return 'O radar abriu mas não respondeu. Veja a janela de console dele (minimizada) pra saber o motivo.';
}

export async function stopRadar(): Promise<string | null> {
  try {
    const res = await fetch(`${BASE}/api/shutdown`, {
      method: 'POST', headers: { 'X-POE2Radar-Client': 'poe2-pricecheck' }, signal: AbortSignal.timeout(2000),
    });
    if (res.status === 403) return 'Esse radar é de uma versão sem o comando de desligar: feche ele com F9 ou pela bandeja dele.';
    return res.ok ? null : `O radar respondeu ${res.status}.`;
  } catch {
    return (await health()) ? 'Não consegui falar com o radar.' : null;
  }
}

export const RADAR_PANEL_URL = BASE + '/';

let watching: NodeJS.Timeout | null = null;
let triedForThisGame = false;

/** Every 5 s: refresh status (for the tray) and, if enabled, start the radar once per game session. */
export function watchRadar(onStatus: (s: RadarStatus) => void): void {
  if (watching) return;
  const tick = async () => {
    const s = await radarStatus();
    if (!s.gameRunning) triedForThisGame = false;
    if (s.autoStart && s.gameRunning && !s.running && !triedForThisGame && s.exe) {
      triedForThisGame = true;   // one UAC prompt per game session, even if declined
      const err = await startRadar();
      onStatus({ ...(await radarStatus()), message: err ?? undefined });
      return;
    }
    onStatus(s);
  };
  void tick();
  watching = setInterval(() => void tick(), 5000);
}
