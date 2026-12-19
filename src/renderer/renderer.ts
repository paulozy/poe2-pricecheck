// Popup UI: shows the item's stat filters, runs the search, lists results and the history.
import { formatHotkey, hotkeyProblem, keyFromCode, keyFromMouse, type HotkeyAction } from '../shared/hotkey.ts';
import type { PcApi } from '../main/preload.ts';
import type { CurrencyInfo, HistoryEntry, Listing, ParsedItem, PopupPayload, QuickPrice, RadarStatus, SearchResult, SearchSpec } from '../shared/types.ts';

declare global { interface Window { pc: PcApi } }
const pc = window.pc;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

let spec: SearchSpec | null = null;
let item: ParsedItem | null = null;
let currency: CurrencyInfo = {};
let lastUrl: string | null = null;

pc.onPayload(p => void onPayload(p));
// Art looked up in the background after a search; only applies if it's for the item still on screen.
pc.onItemIcon(({ key, icon }) => {
  if (!item) return;
  const mine = item.rarity === 'Unique' ? 'u:' + item.name : 'b:' + item.baseType;
  if (key === mine) setIcon(icon);
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !capturing) pc.close(); });
$('close').onclick = () => pc.close();
$('tabCheck').onclick = () => setTab('check');
$('tabHistory').onclick = () => { setTab('history'); void renderHistory(); };
$('tabRadar').onclick = () => { setTab('radar'); void pc.radar.status().then(renderRadar); };
$('tabSettings').onclick = () => { setTab('settings'); void renderHotkeys(); };
for (const a of ['price', 'radar'] as const) {
  $(`change-${a}`).onclick = () => { if (capturing === a) stopCapture(); else startCapture(a); };
}
$('hotkeyReset').onclick = () => void resetHotkeys();
$('radarStart').onclick = () => radarBusy('Iniciando… confirme a permissão do Windows.', pc.radar.start());
$('radarStop').onclick = () => radarBusy('Parando…', pc.radar.stop());
$('radarPanel').onclick = () => void pc.radar.panel();
$('radarPick').onclick = () => void pc.radar.pickExe().then(renderRadar);
$('radarAuto').onchange = () => void pc.radar.setAuto($<HTMLInputElement>('radarAuto').checked).then(renderRadar);
pc.radar.onStatus(s => { if (!$('viewRadar').classList.contains('hidden')) renderRadar(s); });
$('search').onclick = () => void runSearch();
$('openTrade').onclick = () => { if (lastUrl) void pc.openUrl(lastUrl); };
$('clearHistory').onclick = async () => { await pc.clearHistory(); void renderHistory(); };
$('league').onchange = () => {
  const l = $<HTMLSelectElement>('league').value;
  if (spec) spec.league = l;
  void pc.setLeague(l);
};
$('useType').onchange = () => { if (spec) spec.useType = $<HTMLInputElement>('useType').checked; };
$('ilvl').oninput = () => { if (spec) spec.itemLevelMin = numOrNull($<HTMLInputElement>('ilvl').value); };
$('corrupted').onchange = () => {
  const v = $<HTMLSelectElement>('corrupted').value;
  if (spec) spec.corrupted = v === '' ? null : v === 'true';
};

async function onPayload(p: PopupPayload): Promise<void> {
  if (p.kind === 'history' || p.kind === 'radar' || p.kind === 'settings') {
    if (!item) { header('PoE2 Price Check', '', ''); setIcon(undefined); }
    setTab(p.kind);
    if (p.kind === 'settings') return renderHotkeys();
    return p.kind === 'history' ? renderHistory() : renderRadar(await pc.radar.status());
  }
  setTab('check');
  resetResults();
  if (p.kind === 'error') {
    header('Price Check', '', '');
    setIcon(undefined);
    $('stats').innerHTML = '';
    $('quick').classList.add('hidden');
    return status(p.message, true);
  }
  spec = p.spec;
  item = p.item;
  currency = p.currency ?? {};
  setIcon(p.icon);
  renderItem(p.item, p.spec, p.leagues);
  renderQuick(p.quick);
  // Auto-search everything except currency that already has a poe.ninja price (saves trade requests).
  if (!p.quick) await runSearch();
}

function renderItem(item: ParsedItem, s: SearchSpec, leagues: string[]): void {
  header(item.name, item.baseType !== item.name ? item.baseType : '', item.rarity);
  const extra = [item.itemLevel ? `ilvl ${item.itemLevel}` : '', item.corrupted ? 'corrompido' : '',
    item.unidentified ? 'não identificado' : ''].filter(Boolean).join(' · ');
  if (extra) $('base').textContent += ($('base').textContent ? ' · ' : '') + extra;

  const sel = $<HTMLSelectElement>('league');
  sel.innerHTML = '';
  for (const l of leagues) sel.add(new Option(l, l, false, l === s.league));

  $('optType').classList.toggle('hidden', !s.category || item.rarity === 'Unique');
  $<HTMLInputElement>('useType').checked = s.useType;
  $('optIlvl').classList.toggle('hidden', !(item.itemLevel && s.category));
  $<HTMLInputElement>('ilvl').value = s.itemLevelMin?.toString() ?? '';
  $<HTMLSelectElement>('corrupted').value = s.corrupted === null ? '' : String(s.corrupted);

  const box = $('stats');
  box.innerHTML = '';
  s.stats.forEach(st => {
    const row = document.createElement('div');
    const matched = st.ids.length > 0;
    row.className = `stat ${st.kind === 'pseudo' || st.kind === 'property' ? 'pseudo' : ''} ${matched ? '' : 'nomatch'} ${st.enabled ? '' : 'off'}`;
    const cb = document.createElement('input');
    cb.type = 'checkbox'; cb.checked = st.enabled; cb.disabled = !matched;
    cb.onchange = () => { st.enabled = cb.checked; row.classList.toggle('off', !cb.checked); };
    const label = document.createElement('div');
    label.className = 'label';
    label.textContent = st.label;
    if (st.kind !== 'explicit' && st.kind !== 'property') {
      const k = document.createElement('span'); k.className = 'kind'; k.textContent = st.kind; label.append(k);
    }
    if (!matched) label.title = 'Esse atributo não existe como filtro no trade';
    const min = document.createElement('input');
    min.type = 'number'; min.className = 'num'; min.placeholder = 'mín';
    min.value = st.min?.toString() ?? ''; min.disabled = !matched;
    min.oninput = () => { st.min = numOrNull(min.value); };
    row.append(cb, label, min);
    box.append(row);
  });
}

function renderQuick(q: QuickPrice | null): void {
  const el = $('quick');
  if (!q) { el.classList.add('hidden'); return; }
  el.classList.remove('hidden');
  const stack = q.stack && q.stack > 1
    ? `<div class="sub">Pilha de ${q.stack}: ${money(q.exalted * q.stack, 'exalted')}${q.divine ? ` · ${money(q.divine * q.stack, 'divine')}` : ''}</div>` : '';
  el.innerHTML = `${q.icon ? `<img class="qicon" src="${esc(q.icon)}" alt="">` : ''}
    <div><div class="big">${money(q.exalted, 'exalted')}</div>
    <div class="sub">${q.divine ? money(q.divine, 'divine') + ' · ' : ''}${q.chaos ? money(q.chaos, 'chaos') + ' · ' : ''}poe.ninja</div>${stack}</div>`;
}

async function runSearch(): Promise<void> {
  if (!spec) return;
  resetResults();
  status('Buscando…');
  $<HTMLButtonElement>('search').disabled = true;
  const res = await pc.search(spec);
  $<HTMLButtonElement>('search').disabled = false;
  if (!res.ok) return status(res.error, true);
  status(res.cachedAt ? `Resultado de ${ago(new Date(res.cachedAt).toISOString())} atrás (sem gastar consulta). Mude um filtro pra buscar de novo.` : '');
  renderResults(res.result, res.divine);
}

let shown: { r: SearchResult & { hashes: string[] }; divine: number } | null = null;

async function loadMore(): Promise<void> {
  if (!shown) return;
  const btn = document.getElementById('more') as HTMLButtonElement | null;
  if (btn) { btn.disabled = true; btn.textContent = 'Carregando…'; }
  const res = await pc.more(shown.r.queryId, shown.r.listings.length);
  if (!res.ok) { status(res.error, true); if (btn) { btn.disabled = false; btn.textContent = 'Ver mais 10'; } return; }
  shown.r.listings.push(...res.listings);
  renderResults(shown.r, shown.divine);
}

function renderResults(r: SearchResult & { hashes: string[] }, divine: number): void {
  shown = { r, divine };
  lastUrl = r.tradeUrl;
  $('openTrade').classList.remove('hidden');
  const box = $('results');
  if (!$('itemIcon').getAttribute('src') && item) {
    const same = r.listings.find(l => item!.rarity === 'Unique' ? l.name === item!.name : l.baseType === item!.baseType);
    if (same) setIcon(same.icon);
  }
  if (r.listings.length === 0) { box.innerHTML = '<div class="empty">Nada à venda com esses filtros.<br>Desmarque alguns atributos e busque de novo.</div>'; return; }

  const ex = r.listings.map(l => l.exalted).filter((v): v is number => v !== null).sort((a, b) => a - b);
  const median = ex.length ? ex[Math.floor(ex.length / 2)] : null;
  const inDiv = (v: number) => divine > 0 && v >= divine * 0.5 ? `<div class="sc-sub">${money(v / divine, 'divine')}</div>` : '';
  const tile = (label: string, v: number) => `<div class="sc"><div class="sc-label">${label}</div><div class="sc-val">${money(v, 'exalted')}</div>${inDiv(v)}</div>`;
  const summary = `<div class="summary">${ex.length ? tile('Mais barato', ex[0]) + tile('Mediana', median!) : ''}
    <div class="sc"><div class="sc-label">À venda</div><div class="sc-val">${r.total.toLocaleString('pt-BR')}</div><div class="sc-sub">mostrando ${r.listings.length}</div></div></div>`;

  // Stat ids the user searched on: the matching lines get highlighted in each listing.
  const searched = new Set((spec?.stats ?? []).filter(st => st.enabled).flatMap(st => st.ids));
  const cards = r.listings.map((l, i) => {
    const sub = [l.baseType && l.baseType !== l.name ? esc(l.baseType) : '', l.ilvl ? `ilvl ${l.ilvl}` : '',
      l.corrupted ? '<span class="corr">corrompido</span>' : ''].filter(Boolean).join(' · ');
    const approx = l.exalted !== null && l.currency !== 'exalted' ? `<div class="pex">≈ ${money(l.exalted, 'exalted')}</div>` : '';
    return `<div class="card" data-i="${i}">
      <div class="card-row">
        <div class="thumb">${l.icon ? `<img src="${esc(l.icon)}" alt="" loading="lazy">` : ''}</div>
        <div class="cmain">
          <div class="lname ${esc(l.rarity)}">${esc(l.name)}</div>
          <div class="lsub">${sub}</div>
          <div class="lsub seller">${esc(l.account)} · ${ago(l.indexed)}</div>
        </div>
        <div class="cprice"><div class="pamt">${money(l.amount, l.currency)}</div>${approx}</div>
      </div>
      <div class="cdetail hidden">${listingDetail(l, searched)}</div>
    </div>`;
  }).join('');
  const more = r.hashes.length > r.listings.length && r.listings.length < 100
    ? '<div class="actions more"><button id="more">Ver mais 10</button></div>' : '';
  box.innerHTML = summary + '<div class="hint">Clique num item pra ver os atributos dele.</div>' + `<div class="cards">${cards}</div>` + more;
  document.getElementById('more')?.addEventListener('click', () => void loadMore());
  box.querySelectorAll<HTMLElement>('.card').forEach(card => {
    card.onclick = () => {
      const open = card.querySelector('.cdetail')!.classList.toggle('hidden') === false;
      card.classList.toggle('open', open);
    };
  });
}

function listingDetail(l: Listing, searched: Set<string>): string {
  const props = l.properties.length ? `<div class="lprops">${l.properties.map(esc).join(' · ')}</div>` : '';
  const mods = l.mods.map(m => {
    // The pseudo "total elemental resistance" filter has no stat id on the lines that feed it.
    const eleRes = searched.has('pseudo.pseudo_total_elemental_resistance')
      && /(Fire|Cold|Lightning|all Elemental) Resistances?$/.test(m.text);
    const hit = eleRes || m.statIds.some(id => searched.has(id));
    const extra = [m.tier, m.range ? `(${m.range})` : ''].filter(Boolean).join(' ');
    const kind = m.kind !== 'explicit' ? `<span class="kind">${esc(m.kind)}</span>` : '';
    return `<div class="lmod ${hit ? 'hit' : ''} ${esc(m.kind)}"><span>${esc(m.text)}${kind}</span>${extra ? `<span class="tier">${esc(extra)}</span>` : ''}</div>`;
  }).join('');
  return props + (mods || '<div class="lsub">sem atributos</div>');
}

/** "12 <exalted icon>"; falls back to the currency id as text when there is no icon. */
function money(amount: number, currencyId: string): string {
  const c = currency[currencyId];
  const label = c ? c.name : currencyId;
  return c?.image
    ? `<span class="money">${fmt(amount)}<img class="cur" src="${esc(c.image)}" alt="${esc(label)}" title="${esc(label)}"></span>`
    : `<span class="money">${fmt(amount)} ${esc(label)}</span>`;
}

function setIcon(src: string | undefined): void {
  const img = $<HTMLImageElement>('itemIcon');
  if (src) { img.src = src; img.classList.remove('hidden'); }
  else { img.removeAttribute('src'); img.classList.add('hidden'); }
}

async function renderHistory(): Promise<void> {
  const list = await pc.history();
  const box = $('historyList');
  if (list.length === 0) { box.innerHTML = '<div class="empty">Nenhuma busca ainda.</div>'; return; }
  box.innerHTML = '';
  for (const h of list) box.append(historyRow(h));
}

function historyRow(h: HistoryEntry): HTMLElement {
  const div = document.createElement('div');
  div.className = 'hentry';
  div.innerHTML = `<div class="thumb small">${h.icon ? `<img src="${esc(h.icon)}" alt="">` : ''}</div>
    <div class="hmain"><span class="when">${ago(h.at)}</span><div>${esc(h.itemName)}</div><div class="sum">${esc(h.summary)}</div></div>`;
  div.title = h.tradeUrl ? 'Clique para abrir essa busca no site do trade' : '';
  div.onclick = () => { if (h.tradeUrl) void pc.openUrl(h.tradeUrl); };
  return div;
}

function header(name: string, base: string, rarity: string): void {
  $('name').textContent = name;
  $('name').className = `name ${rarity}`;
  $('base').textContent = base;
}

// ── hotkey capture ──
let capturing: HotkeyAction | null = null;

async function renderHotkeys(): Promise<void> {
  const keys = await pc.getHotkeys();
  for (const a of ['price', 'radar'] as const) if (capturing !== a) $(`hotkey-${a}`).textContent = keys[a];
}

function hotkeyMsg(msg: string, error = false): void {
  $('hotkeyMsg').textContent = msg;
  $('hotkeyMsg').classList.toggle('error', error);
}

function startCapture(action: HotkeyAction): void {
  stopCapture();
  capturing = action;
  $(`hotkey-${action}`).textContent = 'Aperte o atalho…';
  $(`hotkey-${action}`).classList.add('capturing');
  $(`change-${action}`).textContent = 'Cancelar';
  $(`change-${action}`).blur();
  hotkeyMsg('Segure Ctrl, Alt ou Shift se quiser e aperte a tecla ou o botão do mouse. Esc cancela.');
}

function stopCapture(): void {
  if (!capturing) return;
  $(`hotkey-${capturing}`).classList.remove('capturing');
  $(`change-${capturing}`).textContent = 'Trocar';
  capturing = null;
  hotkeyMsg('');
  void renderHotkeys();
}

async function captured(key: string, e: KeyboardEvent | MouseEvent): Promise<void> {
  const action = capturing!;
  const s = formatHotkey({ key, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey });
  const problem = hotkeyProblem(s) ?? await pc.setHotkey(action, s);
  if (problem) return hotkeyMsg(problem, true);   // keep listening for another one
  stopCapture();
  hotkeyMsg(action === 'price' ? `Salvo. Agora é ${s} com o mouse em cima do item.` : `Salvo. Agora ${s} liga e desliga o radar.`);
}

async function resetHotkeys(): Promise<void> {
  stopCapture();
  await pc.resetHotkeys();
  await renderHotkeys();
  hotkeyMsg('Atalhos padrão de volta.');
}

// Capture phase, so the key being chosen never reaches the rest of the popup.
document.addEventListener('keydown', e => {
  if (!capturing) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (e.key === 'Escape') return stopCapture();
  if (e.repeat || /^(Control|Alt|Shift|Meta|OS)/.test(e.code)) return;
  void captured(keyFromCode(e.code), e);
}, true);
document.addEventListener('mousedown', e => {
  const key = keyFromMouse(e.button);
  if (!capturing || !key) return;
  e.preventDefault();
  void captured(key, e);
}, true);
// Side buttons mean back/forward to the browser engine.
document.addEventListener('mouseup', e => { if (e.button === 3 || e.button === 4) e.preventDefault(); }, true);
window.addEventListener('blur', stopCapture);

function setTab(t: 'check' | 'history' | 'radar' | 'settings'): void {
  stopCapture();
  hotkeyMsg('');
  for (const [view, tab, name] of [['viewCheck', 'tabCheck', 'check'], ['viewHistory', 'tabHistory', 'history'],
    ['viewRadar', 'tabRadar', 'radar'], ['viewSettings', 'tabSettings', 'settings']] as const) {
    $(view).classList.toggle('hidden', t !== name);
    $(tab).classList.toggle('active', t === name);
  }
}

function renderRadar(s: RadarStatus): void {
  const state = s.running ? (s.inGame ? 'Rodando' : 'Rodando · esperando você entrar numa área') : 'Parado';
  $('radarState').textContent = state;
  $('radarDot').className = `dot ${s.running ? 'on' : 'off'}`;
  $('radarSub').textContent = s.gameRunning ? 'PoE2 aberto' : 'PoE2 fechado: o radar só inicia com o jogo aberto';
  $('radarStart').classList.toggle('hidden', s.running);
  $<HTMLButtonElement>('radarStart').disabled = !s.gameRunning || !s.exe;
  $('radarStop').classList.toggle('hidden', !s.running);
  $<HTMLButtonElement>('radarPanel').disabled = !s.running;
  $<HTMLInputElement>('radarAuto').checked = s.autoStart;
  $('radarExe').textContent = s.exe ?? 'não encontrado: clique em Trocar… e escolha o POE2Radar.Overlay.exe';
  $('radarExe').title = s.exe ?? '';
  const msg = $('radarMsg');
  msg.textContent = s.message ?? '';
  msg.classList.toggle('error', !!s.message);
}

async function radarBusy(text: string, action: Promise<RadarStatus>): Promise<void> {
  $('radarMsg').textContent = text;
  $('radarMsg').classList.remove('error');
  $<HTMLButtonElement>('radarStart').disabled = true;
  $<HTMLButtonElement>('radarStop').disabled = true;
  const s = await action;
  $<HTMLButtonElement>('radarStop').disabled = false;
  renderRadar(s);
}

function resetResults(): void {
  shown = null;
  $('results').innerHTML = '';
  $('openTrade').classList.add('hidden');
  lastUrl = null;
  status('');
}

function status(msg: string, error = false): void {
  $('status').textContent = msg;
  $('status').classList.toggle('error', error);
}

function numOrNull(v: string): number | null {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : null;
}

function fmt(n: number): string {
  return String(n >= 100 ? Math.round(n) : n >= 10 ? Number(n.toFixed(1)) : Number(n.toFixed(2)));
}

function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'agora';
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  return `${Math.floor(s / 86400)} d`;
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}
