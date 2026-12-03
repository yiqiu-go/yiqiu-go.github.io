import '@fontsource-variable/noto-serif-sc';
import '@fontsource/hanken-grotesk/400.css';
import '@fontsource/hanken-grotesk/500.css';
import '@fontsource/hanken-grotesk/600.css';
import '@fontsource/dm-mono/400.css';
import '@fontsource/dm-mono/500.css';
import './style.css';
import { parseSgf, writeSgf, type SgfGame, type SgfMove, type SgfVariation } from '../core/sgf.ts';
import { Board, BLACK, WHITE, fromGtp, other, type Color } from '../core/board.ts';
import { extractMove, pvSteps, replay, type Facts, type Reason, type Replay } from '../core/facts.ts';
import { commentary, explain, formatSgfResult, summaryLines, GRADE_LABEL } from '../core/explain.ts';
import { summarize } from '../core/concepts.ts';
import { Board3D, type Tone, type View } from './board3d.ts';
import { invoke } from '@tauri-apps/api/core';
import { Engine, inTauri } from './engine.ts';
import { GameAnalysis, type Slot } from './analysis.ts';
import { Commentator } from './llm.ts';
import type { Gpu } from './model-memory.ts';
import { moveRow, modelMessages, type Row } from '../core/model-input.ts';
import { check } from '../core/verify.ts';
import { candidates, type Candidate } from '../core/candidates.ts';
import { decodeSgf, pickSgf, saveText } from './files.ts';
import { Ruler } from './ruler.ts';
import { WelcomeScene } from './scene.ts';
import { Music } from './music.ts';
import { StoneSound } from './stone-sound.ts';
import { watchForAppUpdate } from './app-update.ts';
import { ModelDownload, BAIDU_MODEL_URL, MODEL_BYTES, SOURCES, type Source } from './model.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const VISITS = 200;   // KataGo's search per position: one setting for everyone
const STEP_MS = 650;
const MIN_LIVE_VISITS = 80;

type State = {
  game: SgfGame | null;
  name: string;
  replay: Replay | null;
  last: number[];             // last-move index per position (-1 = none)
  ana: GameAnalysis | null;
  facts: (Facts | undefined)[];   // finished explanations, by move number
  at: number;                 // position shown: after `at` moves
  territory: boolean;
  showCands: boolean;         // the AI's choices for the next move, on the board and in the card
  varTimer: number;
  variation: boolean;
  free: boolean;              // free play: the user places the stones, the game grows as they go
  ai: Map<number, Written>;   // the commentary model's text, by move number
};

/** One commentary from the model: streaming until `done`; `ok` once it passed the hard checks. */
type Written = { text: string; done: boolean; ok: boolean; errs: string[]; row: Row };

const S: State = {
  game: null, name: '', replay: null, last: [], ana: null, facts: [],
  at: 0, territory: false, showCands: true, varTimer: 0, variation: false, free: false, ai: new Map(),
};

// ---------- preferences, remembered on this machine ----------

const pref = {
  get(k: string, d: string): string { try { return localStorage.getItem('echogo.' + k) ?? d; } catch { return d; } },
  set(k: string, v: string): void { try { localStorage.setItem('echogo.' + k, v); } catch { /* not remembered */ } },
};
const stoneSound = new StoneSound(pref.get('stones', 'on') === 'on');

// Motion: the system's wish, or the user's own. It starts on: many people turn Windows' animations off
// for speed, not because they want a still app.
const sysReduce = matchMedia('(prefers-reduced-motion: reduce)');
let motion = pref.get('motion', 'on');
let reduced = false;
function applyMotion(): void {
  reduced = motion === 'off' || (motion === 'system' && sysReduce.matches);
  document.documentElement.dataset.motion = reduced ? 'reduce' : 'full';
}
applyMotion();

const engine = new Engine();
let engineStarted = false;
const writer = new Commentator();
const download = new ModelDownload();
const view = new Board3D($<HTMLCanvasElement>('board'));
const ruler = new Ruler($('ruler'), document.getElementById('ruler-svg') as unknown as SVGSVGElement, $('lead'));
ruler.onPick = at => goto(at);
const welcome = new WelcomeScene($<HTMLCanvasElement>('scene'), document.getElementById('hills') as unknown as SVGSVGElement, $('welcome'));
welcome.setReduced(reduced);

// ---------- loading ----------

async function loadText(text: string, name: string): Promise<void> {
  let game: SgfGame;
  try {
    game = parseSgf(text);
  } catch (e) {
    toast('打不开这份棋谱：' + (e as Error).message, true);
    return;
  }
  await loadGame(game, name, false);
}

/** An empty 19×19 board to place stones on, analyzed and explained move by move. */
async function newGame(): Promise<void> {
  const d = new Date();
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const props: [string, string[]][] = [['GM', ['1']], ['FF', ['4']], ['CA', ['UTF-8']], ['SZ', ['19']], ['KM', ['7.5']], ['RU', ['Chinese']], ['DT', [day]]];
  await loadGame({ size: 19, komi: 7.5, rules: 'chinese', handicap: 0, setup: [], moves: [], rootProps: new Map(props) }, `摆棋 ${day}`, true);
}

async function loadGame(game: SgfGame, name: string, free: boolean): Promise<void> {
  let r: Replay;
  try {
    r = replay(game);
  } catch (e) {
    toast('打不开这份棋谱：' + (e as Error).message, true);
    return;
  }
  stopVariation();
  S.free = free;
  document.body.classList.toggle('free', free);
  S.game = game;
  S.name = name.replace(/\.sgf$/i, '');
  S.replay = r;
  S.ai = new Map();
  stopWriting();
  S.last = [-1, ...game.moves.map(m => (m.point ? m.point.y * game.size + m.point.x : -1))];
  S.at = 0;
  view.setSize(game.size);
  document.body.classList.add('has-game');
  welcome.hide();
  renderInfo();
  // Show the new game at once (the old game's analysis must not feed it), then start KataGo:
  // in free play the first stones may be placed while the engine is still starting.
  S.ana?.stop();
  S.ana = null;
  S.facts = [];
  goto(0);
  await startAnalysis();
}

async function openFile(file: File): Promise<void> {
  await loadText(decodeSgf(await file.arrayBuffer()), file.name);
}

// ---------- analysis (resident KataGo, current move first) ----------

/** (Re)start the analysis; `seed` = finished positions to keep (after an edit in free play). */
async function startAnalysis(seed?: (Slot | undefined)[]): Promise<void> {
  S.ana?.stop();
  S.ana = null;
  if (!seed) S.facts = [];
  renderPanels();
  if (!S.game) return;
  if (!engineStarted || engine.state === 'dead') {
    engineStarted = true;
    try { await engine.start(); } catch (e) { toast('无法启动 KataGo：' + String(e), true); return; }
  }
  S.ana = new GameAnalysis(engine, S.game, VISITS, onTurn, seed);
  S.ana.focus(S.at);
  renderStatus();
}

let cardTimer = 0, panelTimer = 0;
function onTurn(turn: number, final: boolean): void {
  if (turn === S.at && !S.variation) showCandidateMarks();
  if ((turn === S.at || turn === S.at - 1) && !cardTimer) {
    cardTimer = window.setTimeout(() => { cardTimer = 0; if (!S.variation) renderCard(); }, final ? 0 : 200);
  }
  if (final && !panelTimer) {
    panelTimer = window.setTimeout(() => { panelTimer = 0; renderPanels(); }, 400);
  }
  if (turn === S.at && S.territory) view.setTerritory(S.ana?.turns[turn]?.result.ownership ?? null);
}

/** Explanation of move `at`; `live` while its positions are still being searched. */
function factsAt(at: number): { f: Facts; live: boolean } | null {
  if (!S.ana || !S.game || at < 1) return null;
  const a = S.ana.turns[at - 1], b = S.ana.turns[at];
  if (!a || !b || !a.result.ownership || !b.result.ownership) return null;
  const live = !(a.final && b.final);
  // Very early partial results flip-flop; wait for a minimum search before showing a verdict.
  if (live && Math.min(a.result.rootInfo.visits, b.result.rootInfo.visits) < MIN_LIVE_VISITS) return null;
  if (!live && S.facts[at]) return { f: S.facts[at]!, live };
  const f = extractMove(S.game, S.replay!, at, a.result, b.result);
  if (!live) S.facts[at] = f;
  return { f, live };
}

/** Every move whose explanation is finished, in order. */
function finishedFacts(): Facts[] {
  if (!S.game) return [];
  const out: Facts[] = [];
  for (let k = 1; k <= S.game.moves.length; k++) {
    const x = factsAt(k);
    if (x && !x.live) out.push(x.f);
  }
  return out;
}

// ---------- navigation ----------

let focusTimer = 0;
function goto(at: number, sound = true): void {
  if (!S.game) return;
  const from = S.at;
  S.at = Math.max(0, Math.min(S.game.moves.length, at));
  stopVariation();
  view.setHover(null, 0);
  // stepping one move forward sets the stone down; jumping just shows the position
  view.setPosition(S.replay!.boards[S.at].cells, S.last[S.at], !reduced && S.at === from + 1);
  if (sound && S.at === from + 1 && S.last[S.at] >= 0) stoneSound.play();
  view.setTerritory(S.territory ? S.ana?.turns[S.at]?.result.ownership ?? null : null);
  $('move-no').textContent = String(S.at);
  ruler.setCursor(S.at);
  renderCard();
  // Ask KataGo for this move first (debounced, so stepping fast does not flood it).
  clearTimeout(focusTimer);
  focusTimer = window.setTimeout(() => S.ana?.focus(S.at), 120);
}

// ---------- free play ----------

/** Whose turn it is in the position being shown. */
function toPlay(): Color {
  return S.at === 0 ? 'B' : other(S.game!.moves[S.at - 1].color);
}

/** Play at point i in the position shown; later moves (if the user stepped back) are replaced. */
function place(i: number): void {
  const g = S.game!;
  const p = { x: i % g.size, y: Math.floor(i / g.size) };
  const color = toPlay();
  if (S.replay!.boards[S.at].clone().play(p, color) === null) { toast('这里不能下（禁着点，或者劫要先找劫材）'); return; }
  const cut = g.moves.length - S.at;
  g.moves = g.moves.slice(0, S.at).concat({ color, point: p });
  if (cut > 0) toast(`从第 ${S.at + 1} 手改下，原来后面的 ${cut} 手去掉了`);
  edited(S.at);
  goto(g.moves.length);
}

function undo(): void {
  const g = S.game;
  if (!S.free || !g || !g.moves.length) return;
  g.moves = g.moves.slice(0, -1);
  edited(g.moves.length);
  goto(g.moves.length, false);
}

/** Moves after position `keep` changed: new boards; keep the analysis and texts of positions up to it. */
function edited(keep: number): void {
  const g = S.game!;
  stopVariation();
  S.replay = replay(g);
  S.last = [-1, ...g.moves.map(m => (m.point ? m.point.y * g.size + m.point.x : -1))];
  S.facts = S.facts.slice(0, keep + 1);
  for (const k of [...S.ai.keys()]) if (k > keep) S.ai.delete(k);
  stopWriting();
  renderInfo();
  startAnalysis(S.ana?.turns.slice(0, keep + 1) ?? []);
}

function nextMistake(dir: 1 | -1): void {
  const list = finishedFacts().filter(isMistake).map(f => f.moveNumber);
  const t = dir > 0 ? list.find(k => k > S.at) : [...list].reverse().find(k => k < S.at);
  if (t !== undefined) goto(t);
}

const isMistake = (f: Facts) => f.loss.grade === 'mistake' || f.loss.grade === 'blunder' || f.loss.grade === 'losing';
const C = { B: '黑', W: '白' };

// ---------- the explanation card ----------

function renderCard(): void {
  renderMoveCard();
  if (S.showCands && S.game) $('card').append(candidateSection());
  showCandidateMarks();
}

function renderMoveCard(): void {
  const card = $('card');
  card.replaceChildren();
  const g = S.game!;
  if (S.at === 0) {
    renderSummary(card);
    clearBoardMarks();
    return;
  }
  const m = g.moves[S.at - 1];
  const x = factsAt(S.at);
  if (!x) {
    card.append(el('h1', '', `${C[m.color]} 第 ${S.at} 手`), el('p', 'hint quiet', waitingText()));
    if (m.comment) card.append(el('p', 'sgf-comment', '棋谱原注：' + m.comment));
    clearBoardMarks();
    return;
  }
  const { f, live } = x;
  const c = commentary(f, S.replay!.boards[S.at - 1], S.replay!.boards[S.at]);

  const head = el('h1', '', c.title);
  const chip = el('span', 'chip', GRADE_LABEL[f.loss.grade]);
  chip.style.setProperty('--grade', `var(--color-grade-${f.loss.grade})`);
  head.append(chip);
  if (live) head.append(el('span', 'live', '分析中'));
  card.append(head, lossLine(f));

  // One commentary, never two. With the model running: its text, once the move's analysis is final (a
  // placeholder until then). The rule-based text where the model is off or still loading, and in place of
  // a model text that failed the checks or broke off. It is never labelled: readers need not know which.
  const modelOn = writer.state === 'ready';
  const w = modelOn && !live ? modelText(f) : null;
  const list = el('ol', 'reasons');
  c.paras.forEach((p, k) => {
    const li = el('li', p.kind, p.text);
    li.onclick = () => {
      for (const e of list.children) e.classList.remove('on');
      li.classList.add('on');
      applyFocus(f, p.kind === 'should' ? null : p.reason, 0.55);
    };
    list.append(li);
    if (k === 0 && isMistake(f)) li.classList.add('on');
  });
  if (w && !(w.done && !w.ok)) card.append(aiBlock(f, w));
  else if (modelOn && live) {
    const box = el('section', 'prose');
    const sk = el('div', 'skel');
    sk.append(el('i'), el('i'), el('i'));
    box.append(sk);
    card.append(box);
  } else card.append(list);

  // The reference diagrams, each a row that plays it out on the board.
  const refs = el('ul', 'rows refs');
  const opp = C[other(f.color)];
  if (!f.best.same && f.best.pv.length) refs.append(refRow('A', `AI 首选${f.verbs.best ?? '点'}`, () => playVariation('best')));
  if (f.reply?.pv.length) refs.append(refRow('B', `${opp}棋可在 B 位${f.verbs.reply ?? '应一手'}`, () => playVariation('reply')));
  if (refs.children.length) card.append(refs);
  if (m.comment) card.append(el('p', 'sgf-comment', '棋谱原注：' + m.comment));

  showReferenceMarks(f);
  if (isMistake(f)) applyFocus(f, f.reasons[0] ?? null, 0.4);
  else { view.setRings([]); view.setFocus(null); }
}

/** 「亏 1.0 目，胜率 −2.1%」: the points in the loss colour, the win rate quieter. */
function lossLine(f: Facts): HTMLElement {
  const p = el('p', 'loss');
  // a good move's small difference is the search's noise as much as a loss: say it is close, not 「亏」
  if (f.loss.grade === 'good') {
    p.append(el('span', 'good', f.best.same ? '与 AI 首选一致' : '与 AI 首选相差无几'));
    return p;
  }
  const pts = el('span', 'pts');
  pts.append('亏 ', el('span', 'num', f.loss.points.toFixed(1)), ' 目');
  p.append(pts);
  if (f.loss.winrate >= 0.1) {   // the points can be lost while the win rate rises: then no 「胜率 −」
    const wr = el('span', 'wr');
    wr.append('胜率 ', el('span', 'num', `−${f.loss.winrate.toFixed(1)}%`));
    p.append(wr);
  }
  return p;
}

function refRow(mark: 'A' | 'B', what: string, play: () => void): HTMLElement {
  const li = el('li');
  const row = el('button', 'row') as HTMLButtonElement;
  row.type = 'button';
  row.append(el('span', `mk ${mark.toLowerCase()}`, mark), el('span', 'what', what), el('span', 'go', '摆出参考图'));
  row.onclick = play;
  li.append(row);
  return li;
}

// ---------- the commentary model ----------

let writing: { at: number; ctl: AbortController } | null = null;

function stopWriting(): void {
  writing?.ctl.abort();
  writing = null;
}

/** The model's text for this (final) move, starting it if needed; null when the model is not ready. */
function modelText(f: Facts): Written | null {
  if (writer.state !== 'ready') return null;
  const k = f.moveNumber;
  const have = S.ai.get(k);
  if (have && (have.done || writing?.at === k)) return have;
  stopWriting();
  const t = S.ana!.turns;
  const row = moveRow(f, S.replay!.boards[k - 1], S.replay!.boards[k],
    t[k - 1]!.result.rootInfo.scoreLead, t[k]!.result.rootInfo.scoreLead, S.facts.slice(1), k);
  const w: Written = { text: '', done: false, ok: false, errs: [], row };
  S.ai.set(k, w);
  const ctl = new AbortController();
  writing = { at: k, ctl };
  writer.write(modelMessages(row), text => { w.text = text; if (S.at === k) updateAi(f, w); }, ctl.signal)
    .then(text => {
      w.text = text;
      w.done = true;
      w.errs = check(text, row.input);
      w.ok = w.errs.length === 0;
      if (!w.ok) console.warn(`move ${k}: the model's text failed the checks, showing the rule-based one`, w.errs, text);
      if (writer.speed && writer.speed < SLOW_TPS) void slowHint(writer.speed);
    })
    .catch(e => {
      if (ctl.signal.aborted) { S.ai.delete(k); return; }
      w.done = true; w.ok = false; w.errs = ['broke: ' + String(e)];
      console.warn(`move ${k}: the model's text broke off, showing the rule-based one`, e);
      void writer.lost(e).then(msg => { if (msg) toast(msg, true); });
    })
    .finally(() => {
      if (writing?.ctl === ctl) writing = null;
      if (S.at === k && !S.variation && !ctl.signal.aborted) renderCard();
    });
  return w;
}

/** Far below normal (60+ tokens/s on a mid-range card): the card is busy or short of memory. Said now and then. */
const SLOW_TPS = 8;
let slowSaid = 0;
async function slowHint(tps: number): Promise<void> {
  if (Date.now() - slowSaid < 10 * 60_000) return;
  slowSaid = Date.now();
  const gpu = inTauri ? await invoke<Gpu | null>('gpu_memory').catch(() => null) : null;
  const full = gpu && gpu.free_mib !== null && gpu.free_mib < 400;
  toast(`讲解写得很慢（每秒约 ${Math.max(1, Math.round(tps))} 字）：`
    + (full ? `显存已经满了（${gpu!.name} 只剩 ${gpu!.free_mib} MB）。` : '显卡可能太忙，或者显存不够。')
    + '关掉占用显卡的程序（比如游戏）会快很多，也可以在菜单里停止推理。', true);
}

function aiBlock(f: Facts, w: Written): HTMLElement {
  const box = el('section', 'prose');
  box.id = 'ai-text';
  box.append(el('div', 'ai-body'));
  fillAi(box, f, w);
  return box;
}

function updateAi(f: Facts, w: Written): void {
  const box = document.getElementById('ai-text');
  if (box && !S.variation) {
    fillAi(box, f, w);
  }
}

/** The text with its citations as small tags; clicking one lights up that fact on the board. */
function fillAi(box: HTMLElement, f: Facts, w: Written): void {
  const body = box.querySelector('.ai-body')!;
  body.replaceChildren();
  box.classList.toggle('writing', !w.done);
  if (!w.text) {
    const sk = el('div', 'skel');
    sk.append(el('i'), el('i'), el('i'));
    body.append(sk);
    return;
  }
  const p = el('p', 'ai-para');
  let last = 0;
  for (const m of w.text.matchAll(/\[([a-z0-9]+)\]/g)) {
    p.append(document.createTextNode(w.text.slice(last, m.index)));
    const ref = m[1];
    const tag = el('button', 'cite' + (ref === 'b' ? ' a' : ref === 'r' ? ' b' : ''), citeLabel(ref, w.row)) as HTMLButtonElement;
    tag.type = 'button';
    const diagram = ref === 'b' && !f.best.same && f.best.pv.length ? 'best' : ref === 'r' && f.reply?.pv.length ? 'reply' : null;
    tag.title = diagram ? `在棋盘上摆出参考图 ${tag.textContent}` : '在棋盘上看依据';
    if (diagram) tag.textContent = `参考图 ${tag.textContent}`;
    tag.onclick = () => {
      for (const c of box.querySelectorAll('.cite')) c.classList.remove('on');
      tag.classList.add('on');
      if (diagram) playVariation(diagram);
      else if (!S.variation) focusRef(f, ref);
    };
    p.append(tag);
    last = m.index! + m[0].length;
  }
  p.append(document.createTextNode(w.text.slice(last)));
  body.append(p);
}

function citeLabel(ref: string, row: Row): string {
  if (ref === 'b') return 'A';
  if (ref === 'r') return 'B';
  if (ref === 'eval') return '形势';
  if (ref === 'ctx') return '前后';
  if (ref.startsWith('g')) return '棋块';
  if (ref.startsWith('a')) return '实地';
  return row.input.terms.find(t => t.id === ref)?.term ?? ref;
}

/** Light up the fact a citation points at. Term ids follow moveInput's numbering (phase skipped). */
function focusRef(f: Facts, ref: string): void {
  const n = S.game!.size;
  const played = S.last[f.moveNumber];
  const pts = (moves: string[]) => moves.map(s => gtpIdx(s, n)).filter((i): i is number => i !== null);
  const here = played >= 0 ? [played] : [];
  let focus: number[] | null = null, rings: number[] = [];
  if (ref === 'b' || ref === 'r') focus = here;
  else if (ref.startsWith('g')) {
    const g = f.groups.find(x => x.id === ref);
    if (g) { focus = g.points.concat(here); rings = g.points; }
  } else if (ref.startsWith('a')) {
    const a = f.areas.find(x => x.id === ref);
    if (a) focus = a.cells.concat(here);
  } else if (ref.startsWith('t')) {
    const t = f.terms.filter(x => x.code !== 'phase')[Number(ref.slice(1)) - 1];
    focus = here.concat(pts([t && 'move' in t ? String(t.move) : '']));
  }
  view.setRings(rings, 'warn');
  view.setFocus(focus, 0.55);
}

// ---------- the AI's choices for the next move ----------

function showReferenceMarks(f: Facts): void {
  const n = S.game!.size;
  view.setMarkers(f.best.same ? null : gtpIdx(f.best.move, n),
    f.reply?.pv.length ? gtpIdx(f.reply.move, n) : null);
}

/** Blue discs on the board: the current search's top three (live while it runs), each with its win rate. */
function showCandidateMarks(): void {
  // The candidates search when it is done (the list below uses the same one), else the move's own.
  const t = S.ana?.cands[S.at] ?? S.ana?.turns[S.at]?.result;
  if (!S.showCands || !t || S.variation) { view.setCandidates([]); return; }
  const n = S.game!.size, black = t.rootInfo.currentPlayer === 'B';
  const top = t.moveInfos.slice().sort((a, b) => a.order - b.order).slice(0, 3);
  view.setCandidates(top.flatMap(m => {
    const point = gtpIdx(m.move, n);
    return point === null ? [] : [{ point, label: winText(black ? m.winrate : 1 - m.winrate) }];
  }));
}

/** Win rate as a bare percentage, as Lizzie and KaTrain show it: 0.5623 → 「56.2」. */
function winText(w: number): string {
  return w >= 0.9995 ? '100' : (w * 100).toFixed(1);
}

/** The AI's top three for the next move: each with why it is played; click = play its line. */
function candidateSection(): HTMLElement {
  const box = el('ul', 'rows cands');
  const who = toPlay() === 'B' ? '黑' : '白';
  box.setAttribute('aria-label', `下一手${who}棋的 AI 选点`);
  const root = S.ana?.candidates(S.at);
  if (!root) { box.append(el('li', 'pending', '正在分析下一手的选点…')); return box; }
  for (const c of candidates(S.game!, S.replay!, S.at, root)) box.append(candidateRow(c));
  return box;
}

function candidateRow(c: Candidate): HTMLElement {
  const li = el('li');
  const row = el('button', 'row') as HTMLButtonElement;
  row.type = 'button';
  row.title = c.line;
  const dot = el('span', 'dot');
  dot.style.setProperty('--dot', `var(--color-cand-${Math.min(c.rank, 3)})`);
  const mid = el('span');
  mid.append(el('span', 'name', c.name), el('span', 'why', c.why.join('；') + '。'));
  const side = el('span', 'side');
  if (c.rank === 1) side.append('首选');
  else if (c.gap < 0.3) side.append('与首选相当');
  else side.append('差 ', el('span', 'num', c.gap.toFixed(1)), ' 目');
  side.append(el('br'), '胜率 ', el('span', 'num', winText(c.winrate) + '%'));
  row.append(dot, mid, side);
  row.onclick = () => playLine(S.at, variationMoves(S.at, c.pv, c.color, 10));
  li.append(row);
  return li;
}

/** Move 0 shows the whole-game review once every position is analyzed. */
function renderSummary(card: HTMLElement): void {
  const g = S.game!;
  if (S.free && !g.moves.length) {
    card.append(el('h1', '', '摆棋'));
    card.append(el('p', 'hint', '点棋盘落子，黑先，黑白轮流。每下一手，弈秋马上分析并讲解这一手。退回前面某一手再落子，就从那里改下。'));
    card.append(el('p', 'hint quiet', '悔棋：Backspace'));
    return;
  }
  card.append(el('h1', '', '整盘总评'));
  if (!S.free) {
    const result = el('section', 'sum');
    result.append(el('h2', '', '棋谱赛果'), el('p', '', formatSgfResult(g.rootProps.get('RE')?.[0])));
    card.append(result);
  }
  const total = g.moves.length + 1;
  if (!S.ana || S.ana.finals < total) {
    card.append(el('p', 'hint', '全盘分析完成后，这里会给出整盘总评：各阶段形势、转折点、双方的准确度和棋风。'));
    card.append(el('p', 'hint quiet', `已分析 ${S.ana?.finals ?? 0} / ${total} 个局面。用 → 键或点时间轴逐手看讲解，翻到哪一手就先分析哪一手。`));
    return;
  }
  const turns = S.ana.turns.map(t => t!.result);
  const sum = summarize(finishedFacts(), turns, g.moves.map(m => m.point), g.size);
  const p = (k: string) => (g.rootProps.get(k) || [])[0] || '';
  const names = { B: p('PB') || '黑方', W: p('PW') || '白方' };
  for (const sec of summaryLines(sum, names, finishedFacts())) {
    const box = el('section', 'sum');
    box.append(el('h2', '', sec.title), el('p', '', sec.text));
    card.append(box);
  }
  card.append(el('p', 'hint quiet', '点时间轴上的小方块，或按 ↓ 跳到下一个失误。'));
}

function waitingText(): string {
  if (engine.state === 'tuning') return '首次运行：KataGo 正在为你的显卡调优（只需一次，约 2–3 分钟），完成后自动开始。';
  if (engine.state === 'starting') return 'KataGo 启动中…';
  if (engine.state === 'dead') return engine.error;
  return '正在分析这一手…';
}

function clearBoardMarks(): void {
  view.setMarkers(null, null);
  view.setRings([]);
  view.setFocus(null);
}

/** Light up the part of the board a line of the explanation is about. */
function applyFocus(f: Facts, r: Reason | null, strength: number): void {
  const n = S.game!.size;
  const played = S.last[f.moveNumber];
  const pts = (moves: string[]) => moves.map(s => gtpIdx(s, n)).filter((i): i is number => i !== null);
  let focus: number[] = played >= 0 ? [played] : [];
  let rings: number[] = [];
  let t: Tone = 'danger';
  switch (r?.code) {
    case 'group_danger':
    case 'let_live': {
      const g = f.groups.find(x => x.id === r.ref)!;
      focus = g.points.concat(focus);
      rings = g.points;
      t = r.code === 'group_danger' ? 'danger' : 'warn';
      break;
    }
    case 'area_lost':
      focus = f.areas.find(a => a.id === r.ref)!.cells.concat(focus);
      break;
    case 'refuted':
      focus = focus.concat(pts(f.reply?.pv.slice(0, 5) ?? []));
      break;
    case 'bigger_elsewhere':
    case 'slack':
      focus = focus.concat(pts([r.code === 'slack' ? f.reply?.move ?? '' : f.best.move]));
      break;
    case 'best':
    case 'near_best':
      strength = 0;
      break;
    case undefined:
      focus = focus.concat(pts(f.best.pv.slice(0, 5)));
      break;
  }
  view.setRings(rings, t);
  view.setFocus(strength ? focus : null, strength);
}

// ---------- variations ----------

function playVariation(kind: 'best' | 'reply'): void {
  const f = factsAt(S.at)?.f;
  if (!f) return;
  const line = referenceVariation(f, kind);
  if (line) playLine(line.after, line.moves);
}

function referenceVariation(f: Facts, kind: 'best' | 'reply'): SgfVariation | null {
  const best = kind === 'best';
  const pv = best ? (f.best.same ? [] : f.best.pv) : f.reply?.pv ?? [];
  if (!pv.length) return null;
  const after = best ? f.moveNumber - 1 : f.moveNumber;
  const moves = variationMoves(after, pv, best ? f.color : other(f.color), 8);
  if (!moves.length) return null;
  return { after, label: `第 ${f.moveNumber} 手 · 参考图 ${best ? 'A（AI 首选）' : 'B（实战后的应对）'}`, moves };
}

function variationMoves(at: number, pv: string[], color: Color, max: number): SgfMove[] {
  const board = S.replay!.boards[at];
  return pvSteps(board, pv, color, max).map(step => ({ color: step.color, point: fromGtp(step.move, board.size) }));
}

/** Play a line out on the board from position `startAt`. */
function playLine(startAt: number, moves: SgfMove[]): void {
  if (!moves.length) return;
  stopVariation();
  const b: Board = S.replay!.boards[startAt].clone();
  const ghosts: { idx: number; color: number; num: number }[] = [];
  view.setMarkers(null, null);
  view.setCandidates([]);
  view.setRings([]);
  view.setHover(null, 0);
  view.setFocus(moves.flatMap(({ point }) => point ? [b.idx(point.x, point.y)] : []), 0.35);
  view.setTerritory(null);
  S.variation = true;
  const card = $('card');
  card.classList.add('playing');
  const back = el('button', 'btn-outline variation-back', '返回实战') as HTMLButtonElement;
  back.type = 'button';
  back.onclick = () => goto(S.at);
  card.prepend(back);
  let k = 0;
  const step = () => {
    const { point: p, color } = moves[k];
    b.play(p, color);
    if (p) {
      ghosts.push({ idx: b.idx(p.x, p.y), color: b.cells[b.idx(p.x, p.y)], num: k + 1 });
      stoneSound.play();
    }
    view.showVariation(b.cells, ghosts.filter(gh => b.cells[gh.idx] === gh.color), !reduced);
    k++;
    S.varTimer = k < moves.length ? window.setTimeout(step, STEP_MS) : 0;
  };
  step();
}

function pts(pv: string[], n: number): number[] {
  return pv.map(s => gtpIdx(s, n)).filter((i): i is number => i !== null);
}

function stopVariation(): void {
  if (S.varTimer) clearTimeout(S.varTimer);
  S.varTimer = 0;
  S.variation = false;
  const card = $('card');
  card.classList.remove('playing');
  card.querySelector('.variation-back')?.remove();
  view.clearVariation();
}

// ---------- the timeline ----------

function renderStatus(): void {
  if (!S.game) return;
  const total = S.game.moves.length + 1;
  const done = S.ana?.finals ?? 0;
  ruler.setStatus(
    engine.state === 'dead' ? 'KataGo 已停止' :
    engine.state === 'tuning' ? '首次运行：为显卡调优中' :
    engine.state === 'starting' ? 'KataGo 启动中…' :
    done < total && S.ana?.turns[S.at]?.final !== true ? `分析 ${done} / ${total}` : '');
}

function renderPanels(): void {
  if (!S.game) return;
  const leads = S.ana ? S.ana.turns.map(s => (s?.final ? s.result.rootInfo.scoreLead : null)) : [];
  ruler.set(S.game.moves.length, leads, finishedFacts());
  renderStatus();
  if (S.at === 0 && !S.variation) renderCard();
}

function renderInfo(): void {
  $('title').textContent = S.name;
}

async function saveExplained(): Promise<void> {
  if (!S.game) return;
  const facts = finishedFacts();
  if (!facts.length) { toast('还没有分析完的手，稍等再保存'); return; }
  const b = S.replay!.boards;
  const comments = new Map<number, string>();
  const variations: SgfVariation[] = [];
  for (const f of facts) {
    const k = f.moveNumber;
    const a = referenceVariation(f, 'best'), reply = referenceVariation(f, 'reply');
    if (a) variations.push(a);
    if (reply) variations.push(reply);
    const w = S.ai.get(k);
    const text = w?.ok ? w.text.replace(/\s*\[([a-z0-9]+)\]/g, (_, ref) =>
      ref === 'b' && a ? '（参考图 A）' : ref === 'r' && reply ? '（参考图 B）' : '')
      : explain(f, b[k - 1], b[k]);
    comments.set(k, text);
  }
  const path = await saveText(`${S.name}.弈秋.sgf`, writeSgf(S.game, comments, variations));
  if (!path) return;
  const missing = S.game.moves.length - facts.length;
  toast('已保存：' + path + (missing > 0 ? `\n（还有 ${missing} 手没有生成讲解和参考变化）` : ''));
}

// ---------- small helpers ----------

function gtpIdx(s: string, n: number): number | null {
  if (!s || s.toLowerCase() === 'pass') return null;
  const p = fromGtp(s, n);
  return p ? p.y * n + p.x : null;
}

function el(tag: string, cls = '', text?: string): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

let toastTimer = 0;
function toast(text: string, error = false): void {
  const t = $('toast');
  t.textContent = text;
  t.classList.toggle('error', error);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t.classList.remove('show'), error ? 9000 : 3500);
}

if (inTauri) watchForAppUpdate($('app-update'), $('update-status'), $<HTMLButtonElement>('open-app-update'));

// An ensō: pressed at the start, tapering to a dry tail.
function enso(r: number, wmax: number, from: number, sweep: number, n = 72): string {
  const L: [number, number][] = [], R: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, a = (from + sweep * t) * Math.PI / 180;
    const rr = r * (1 + 0.035 * Math.sin(t * Math.PI * 3));
    const w = wmax * (t < 0.08 ? 0.55 + 0.45 * t / 0.08 : 1 - 0.85 * Math.pow((t - 0.08) / 0.92, 2.2));
    L.push([(rr + w / 2) * Math.cos(a), (rr + w / 2) * Math.sin(a)]);
    R.push([(rr - w / 2) * Math.cos(a), (rr - w / 2) * Math.sin(a)]);
  }
  return 'M' + L.concat(R.reverse()).map(p => p[0].toFixed(2) + ' ' + p[1].toFixed(2)).join('L') + 'Z';
}
for (const p of document.querySelectorAll('.enso')) p.setAttribute('d', enso(7.4, 3.1, -75, 352));

// ---------- wiring ----------

engine.onState = s => {
  renderStatus();
  if (S.game && !S.variation) renderCard();
  if (s === 'dead') toast(engine.error, true);
};

// the board is centred above the timeline that floats at the bottom of the stage
new ResizeObserver(() => view.setInsets($('scale').offsetHeight + 16)).observe($('scale'));

// ---------- the panel's width: drag the line between board and panel; double-click resets ----------

const PANEL_KEY = 'echogo.panel';
function setPanelWidth(w: number | null): void {
  const root = document.documentElement.style;
  if (w === null) root.removeProperty('--panel-w');
  else root.setProperty('--panel-w', Math.round(Math.max(320, Math.min(w, window.innerWidth - 420))) + 'px');
}
{
  const split = $('split'), panel = $('panel');
  try { const v = Number(localStorage.getItem(PANEL_KEY)); if (v) setPanelWidth(v); } catch { /* default width */ }
  split.onpointerdown = e => {
    e.preventDefault();
    split.setPointerCapture(e.pointerId);
    const grab = window.innerWidth - e.clientX - panel.getBoundingClientRect().width;
    document.body.classList.add('resizing');
    split.onpointermove = m => setPanelWidth(window.innerWidth - m.clientX - grab);
    split.onpointerup = () => {
      split.onpointermove = split.onpointerup = null;
      document.body.classList.remove('resizing');
      try { localStorage.setItem(PANEL_KEY, String(Math.round(panel.getBoundingClientRect().width))); } catch { /* not remembered */ }
    };
  };
  split.ondblclick = () => {
    setPanelWidth(null);
    try { localStorage.removeItem(PANEL_KEY); } catch { /* nothing saved */ }
  };
}

// ---------- menu (the ensō in the top bar): unrolls like a scroll, rolls back up faster ----------

const menu = $('menu'), menuBtn = $('menu-btn');
function setMenu(open: boolean): void {
  if (open === !menu.hidden && !menu.classList.contains('closing')) return;
  menuBtn.setAttribute('aria-expanded', String(open));
  menu.classList.remove('open', 'closing');
  if (open) {
    $<HTMLButtonElement>('save').disabled = !S.game;
    menu.hidden = false;
    void menu.offsetWidth;
    menu.classList.add('open');
    return;
  }
  if (reduced || menu.hidden) { menu.hidden = true; return; }
  menu.classList.add('closing');
  menu.addEventListener('animationend', () => { if (menu.classList.contains('closing')) { menu.hidden = true; menu.classList.remove('closing'); } }, { once: true });
}
menuBtn.onclick = () => setMenu(menu.hidden || menu.classList.contains('closing'));
document.addEventListener('click', e => { const path = e.composedPath(); if (!menu.hidden && !path.includes(menu) && !path.includes(menuBtn)) setMenu(false); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !menu.hidden) { e.stopImmediatePropagation(); setMenu(false); menuBtn.focus(); } }, true);
// Actions close the menu; switches and settings keep it open.
for (const id of ['new', 'open', 'save']) $(id).addEventListener('click', () => setMenu(false));

function onSwitch(id: string, fn: (on: boolean) => void): void {
  const sw = $(id);
  sw.onclick = () => {
    const on = sw.getAttribute('aria-checked') !== 'true';
    sw.setAttribute('aria-checked', String(on));
    fn(on);
  };
}
function onSeg(id: string, value: string, fn: (v: string) => void): void {
  const box = $(id);
  const press = (v: string) => { for (const b of box.querySelectorAll<HTMLElement>('button')) b.setAttribute('aria-pressed', String(b.dataset.v === v)); };
  press(value);
  for (const b of box.querySelectorAll<HTMLElement>('button')) b.onclick = () => { press(b.dataset.v!); fn(b.dataset.v!); };
}
onSwitch('sw-cands', on => { S.showCands = on; if (S.game) goto(S.at); });
onSwitch('sw-territory', on => { S.territory = on; if (S.game) goto(S.at); });
{
  const coords = pref.get('coords', 'off') === 'on';
  $('sw-coords').setAttribute('aria-checked', String(coords));
  if (coords) void view.setCoordinates(true);
  onSwitch('sw-coords', on => { pref.set('coords', on ? 'on' : 'off'); void view.setCoordinates(on); });
}
{
  const v = pref.get('view', 'top') as View;
  view.setView(v);
  onSeg('menu-view', v, x => { pref.set('view', x); view.setView(x as View); });
}
onSeg('menu-motion', motion, v => {
  motion = v;
  pref.set('motion', v);
  applyMotion();
  welcome.setReduced(reduced);
});
sysReduce.addEventListener('change', () => { applyMotion(); welcome.setReduced(reduced); });
{
  // the music plays from launch; the switch mutes it, remembered on this machine
  const on = pref.get('music', 'on') === 'on';
  $('sw-music').setAttribute('aria-checked', String(on));
  const music = new Music(on);
  onSwitch('sw-music', v => { pref.set('music', v ? 'on' : 'off'); music.set(v); });
}
$('sw-stones').setAttribute('aria-checked', String(stoneSound.enabled));
onSwitch('sw-stones', on => {
  pref.set('stones', on ? 'on' : 'off');
  stoneSound.set(on);
});

// ---------- the commentary model: downloaded once, or a file of one's own ----------

function renderModel(): void {
  for (const box of document.querySelectorAll<HTMLElement>('[data-model]')) {
    box.replaceChildren(el('h2', '', '讲解模型'));
    const row = el('div', 'dl-row');
    const act = (label: string, cls: string, fn: () => void) => {
      const b = el('button', cls, label) as HTMLButtonElement;
      b.type = 'button';
      b.onclick = e => { e.stopPropagation(); fn(); };
      row.append(b);
    };
    const name = writer.model.split(/[\\/]/).pop() ?? '';
    const ds = download.state;
    const stopped = writer.saved() === 'off', last = writer.last();
    const pickLocal = async () => {
      const model = await writer.pick(download.dir);
      if (!model) return;
      if (download.state === 'down') await download.pause();
      await writer.start(model);
    };
    if (writer.state === 'ready') {
      const p = el('p');
      p.append(el('span', 'ready-seal', '已就绪'), `${name.replace(/\.gguf$/i, '')} 在本机离线讲解。`);
      box.append(p);
      act('停止推理，释放内存', 'link', () => void writer.stop());
    } else if (writer.state === 'loading') {
      box.append(el('p', '', '正在检查设备余量并准备中文讲解…'));
    } else if (ds === 'checking') {
      box.append(el('p', '', '下载完成，正在校验文件…'));
    } else if (ds === 'down' || ds === 'paused' || (ds === 'error' && download.bytes > 0)) {
      const line = el('p', 'dl-num');
      const got = el('span');
      got.append(el('span', 'num', (download.bytes / 1e9).toFixed(2)), ` / ${(MODEL_BYTES / 1e9).toFixed(2)} GB`);
      line.append(got, el('span', '', ds === 'down' ? `${SOURCES[download.source].name}中` : ds === 'paused' ? '已暂停' : '下载中断'));
      const bar = el('div', 'progress' + (ds === 'down' ? ' live' : ''));
      bar.setAttribute('role', 'progressbar');
      bar.setAttribute('aria-label', '下载进度');
      bar.setAttribute('aria-valuemin', '0');
      bar.setAttribute('aria-valuemax', '100');
      bar.setAttribute('aria-valuenow', String(Math.round(download.bytes / MODEL_BYTES * 100)));
      const fill = el('i');
      fill.style.setProperty('--p', Math.min(1, download.bytes / MODEL_BYTES).toFixed(4));
      bar.append(fill);
      box.append(line, bar);
      if (ds === 'error') box.append(el('p', 'err', download.error));
      if (ds === 'down') act('暂停', 'btn-outline quiet', () => void download.pause());
      else act('继续', 'btn-outline', () => void download.start());
      act('取消', 'link', () => void download.cancel());
    } else {
      // the model to start: the one started last (downloaded or a file of one's own), else the downloaded one
      const selected = writer.model || last;
      const target = !!selected || ds === 'done';
      const error = writer.state === 'error' ? writer.error : ds === 'error' ? download.error : '';
      box.append(el('p', error ? 'err' : '', error
        || (stopped ? '中文讲解已关闭，可以继续基础复盘。'
        : ds === 'done' ? `讲解模型已下载。开始前会检查设备内存。`
        : `下载一次（约 2.9 GB），之后可在本机离线讲解。`)));
      const begin = (acceptUnknown = false) => void (selected ? Promise.resolve(selected) : download.path()).then(p => writer.start(p, acceptUnknown));
      if (target) {
        if (writer.blocked) {
          act('仅用 KataGo 复盘', 'btn', () => void writer.stop());
          act('重新检测', 'btn-outline', () => begin());
          if (writer.canTry) act('仅本次尝试加载', 'link', () => begin(true));
        } else act('开始推理', 'btn-outline', () => begin());
      }
      if (ds !== 'done' && download.available && (!target || (writer.state === 'error' && !writer.blocked))) {
        // where it will go, and a way to put it elsewhere (another disk, a folder of one's models)
        const where = el('p', 'dl-dir');
        const change = el('button', 'link', '更改位置') as HTMLButtonElement;
        change.type = 'button';
        change.onclick = e => { e.stopPropagation(); void download.chooseDir(); };
        where.append('保存到 ', el('span', 'path', download.dir), change);
        if (download.dir) box.append(where);
        row.classList.add('dl-sources');
        act('国内下载', 'btn-outline', () => void download.start('cn' as Source));
        act('Hugging Face', 'btn-outline quiet', () => void download.start('hf' as Source));
      }
    }
    if (writer.state !== 'ready' && writer.state !== 'loading' && ds !== 'checking') {
      if (ds !== 'done') {
        const link = el('a', 'btn-outline quiet', '百度网盘') as HTMLAnchorElement;
        link.href = BAIDU_MODEL_URL.href;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        if (inTauri) link.onclick = e => {
          e.preventDefault();
          e.stopPropagation();
          void invoke('open_baidu_model_share', { url: link.href }).catch(error => toast(String(error), true));
        };
        row.append(link);
      }
      act('选本地文件', 'link', pickLocal);
    }
    box.append(row);
  }
}

writer.onState = s => {
  renderModel();
  if (s !== 'ready') stopWriting();
  if (S.game && !S.variation) renderCard();
};
let downloadWas = download.state;
download.onChange = () => {
  const was = downloadWas;
  downloadWas = download.state;
  renderModel();
  // Start the model once its download finishes, or when it is found beside the app and none was chosen before.
  if (download.state === 'done' && writer.state === 'off' && (was === 'down' || !writer.saved())) {
    void download.path().then(p => writer.start(p));
  }
};
renderModel();
// The model started last time, unless the user turned it off; failing that, the downloaded one (above).
const lastModel = writer.saved();
if (lastModel && lastModel !== 'off') void writer.start(lastModel);
void download.check().catch(() => {});

// ---------- welcome ----------

function heroIntro(): void {
  if (reduced) return;
  for (const id of ['h-wm', 'h-quote']) { const n = $(id); n.classList.remove('write'); void n.offsetWidth; n.classList.add('write'); }
  $('h-quote').style.animationDelay = '120ms';
  for (const [id, delay] of [['h-tag', 300], ['h-act', 360], ['h-model', 420]] as const) {
    $(id).animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 400, delay, fill: 'both', easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)' });
  }
}
void welcome.show();
heroIntro();

const openClick = async () => { const f = await pickSgf(); if (f) await openFile(f); };
$('open').onclick = openClick;
$('open-2').onclick = openClick;
$('save').onclick = saveExplained;
$('new').onclick = newGame;
$('new-2').onclick = newGame;
$('undo').onclick = undo;

const canvas = $<HTMLCanvasElement>('board');
canvas.addEventListener('click', e => {
  if (!S.free || !S.game) return;
  if (S.variation) { goto(S.at); return; }
  const i = view.pointAt(e.clientX, e.clientY);
  if (i !== null) place(i);
});
canvas.addEventListener('mousemove', e => {
  if (!S.free || !S.game || S.variation) return;
  view.setHover(view.pointAt(e.clientX, e.clientY), toPlay() === 'B' ? BLACK : WHITE);
});
canvas.addEventListener('mouseleave', () => view.setHover(null, 0));
$('first').onclick = () => goto(0);
$('prev').onclick = () => goto(S.at - 1);
$('next').onclick = () => goto(S.at + 1);
$('last').onclick = () => goto(S.game ? S.game.moves.length : 0);

window.addEventListener('keydown', e => {
  if (!S.game || (e.target as HTMLElement).tagName === 'SELECT') return;
  if (e.key === ' ' && (e.target as HTMLElement).closest('button, a')) return;
  const k: Record<string, () => void> = {
    ArrowRight: () => goto(S.at + 1),
    ArrowLeft: () => goto(S.at - 1),
    Home: () => goto(0),
    End: () => goto(S.game!.moves.length),
    ArrowDown: () => nextMistake(1),
    ArrowUp: () => nextMistake(-1),
    Backspace: () => undo(),
    ' ': () => (S.variation ? goto(S.at) : playVariation(factsAt(S.at)?.f.best.same ? 'reply' : 'best')),
    Escape: () => goto(S.at),
  };
  if (k[e.key]) { e.preventDefault(); k[e.key](); }
});

window.addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('drag'); });
window.addEventListener('dragleave', () => document.body.classList.remove('drag'));
window.addEventListener('drop', e => {
  e.preventDefault();
  document.body.classList.remove('drag');
  const f = e.dataTransfer?.files?.[0];
  if (f) openFile(f);
});

view.setPosition(new Int8Array(361), -1);
