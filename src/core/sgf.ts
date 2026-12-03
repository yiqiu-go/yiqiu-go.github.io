// SGF: read the main line of a game and write it back with commentary and reference variations.
import type { Color, Point } from './board.ts';

export type SgfMove = { color: Color; point: Point | null; comment?: string };
export type SgfVariation = { after: number; label: string; moves: SgfMove[] };

export type SgfGame = {
  size: number;
  komi: number;
  rules: string;          // KataGo rules string
  handicap: number;
  setup: { color: Color; point: Point }[];
  moves: SgfMove[];
  rootProps: Map<string, string[]>;
};

type Node = Map<string, string[]>;

/** Parse the first game tree into a list of main-line nodes. */
function mainLine(text: string): Node[] {
  const s = text;
  let i = 0;
  const nodes: Node[] = [];
  let depth = 0;          // depth inside the main line
  let skipDepth = 0;      // > 0 while skipping a non-main variation
  const firstChildTaken: boolean[] = [];

  const readValue = (): string => {
    let v = '';
    i++; // '['
    while (i < s.length && s[i] !== ']') {
      if (s[i] === '\\') {
        i++;
        if (s[i] === '\r' && s[i + 1] === '\n') i++; // soft line break
        else if (s[i] !== '\n' && s[i] !== '\r') v += s[i];
        i++;
        continue;
      }
      v += s[i++];
    }
    i++; // ']'
    return v;
  };

  while (i < s.length) {
    const c = s[i];
    if (skipDepth > 0) {
      if (c === '[') { readValue(); continue; }
      if (c === '(') skipDepth++;
      else if (c === ')') skipDepth--;
      i++;
      continue;
    }
    if (c === '(') {
      if (depth > 0 && firstChildTaken[depth]) { skipDepth = 1; i++; continue; }
      if (depth > 0) firstChildTaken[depth] = true;
      depth++;
      firstChildTaken[depth] = false;
      i++;
      continue;
    }
    if (c === ')') {
      depth--;
      i++;
      if (depth === 0) break; // end of the first game tree
      continue;
    }
    if (c === ';') {
      i++;
      const node: Node = new Map();
      for (;;) {
        while (i < s.length && /\s/.test(s[i])) i++;
        let id = '';
        while (i < s.length && /[A-Za-z]/.test(s[i])) {
          if (s[i] >= 'A' && s[i] <= 'Z') id += s[i]; // FF[3] allows lowercase noise in IDs
          i++;
        }
        if (!id) break;
        const vals: string[] = [];
        for (;;) {
          while (i < s.length && /\s/.test(s[i])) i++;
          if (s[i] !== '[') break;
          vals.push(readValue());
        }
        node.set(id, (node.get(id) || []).concat(vals));
      }
      nodes.push(node);
      continue;
    }
    i++;
  }
  return nodes;
}

function sgfPoint(v: string, size: number): Point | null {
  if (v === '' || (v === 'tt' && size <= 19)) return null;
  const x = v.charCodeAt(0) - 97;
  const y = v.charCodeAt(1) - 97;
  if (!(x >= 0 && x < size && y >= 0 && y < size)) throw new Error('bad SGF point: ' + v);
  return { x, y };
}

/** Expand "aa" and compressed "aa:cc" point lists. */
function sgfPoints(vals: string[], size: number): Point[] {
  const out: Point[] = [];
  for (const v of vals) {
    const [a, b] = v.split(':');
    const p = sgfPoint(a, size);
    if (!p) continue;
    const q = b ? sgfPoint(b, size) : p;
    if (!q) continue;
    for (let x = Math.min(p.x, q.x); x <= Math.max(p.x, q.x); x++)
      for (let y = Math.min(p.y, q.y); y <= Math.max(p.y, q.y); y++) out.push({ x, y });
  }
  return out;
}

const RULES: Record<string, string> = {
  chinese: 'chinese', cn: 'chinese',
  japanese: 'japanese', jp: 'japanese',
  korean: 'korean', kr: 'korean',
  aga: 'aga',
  nz: 'new-zealand', 'new zealand': 'new-zealand', 'new-zealand': 'new-zealand',
  'tromp-taylor': 'tromp-taylor', tt: 'tromp-taylor',
};

export function parseSgf(text: string): SgfGame {
  const nodes = mainLine(text);
  if (!nodes.length) throw new Error('no game tree found');
  const root = nodes[0];
  const first = (n: Node, id: string) => (n.get(id) || [])[0];
  // Game info can appear farther down the main line. Keep the result with the other exported metadata.
  const result = nodes.find(n => first(n, 'RE')?.trim())?.get('RE');
  if (result) root.set('RE', result);

  const size = Number((first(root, 'SZ') || '19').split(':')[0]);
  const handicap = Number(first(root, 'HA') || 0);
  const km = first(root, 'KM');
  const komi = km !== undefined && km.trim() !== '' && !isNaN(Number(km)) ? Number(km) : (handicap > 1 ? 0.5 : 7.5);
  const rules = RULES[(first(root, 'RU') || '').trim().toLowerCase()] || 'chinese';

  const setup: SgfGame['setup'] = [];
  const moves: SgfMove[] = [];
  nodes.forEach((n, k) => {
    for (const p of sgfPoints(n.get('AB') || [], size)) setup.push({ color: 'B', point: p });
    for (const p of sgfPoints(n.get('AW') || [], size)) setup.push({ color: 'W', point: p });
    if ((n.has('AB') || n.has('AW')) && k > 0 && moves.length) {
      throw new Error('setup stones after moves are not supported');
    }
    for (const color of ['B', 'W'] as const) {
      const v = n.get(color);
      if (v) moves.push({ color, point: sgfPoint(v[0], size), comment: first(n, 'C') });
    }
  });

  return { size, komi, rules, handicap, setup, moves, rootProps: root };
}

function escapeValue(v: string): string {
  return v.replace(/\\/g, '\\\\').replace(/]/g, '\\]');
}

function writePoint(p: Point | null): string {
  return p ? String.fromCharCode(97 + p.x) + String.fromCharCode(97 + p.y) : '';
}

/** Write the game as the first line at every fork, with reference diagrams as sibling trees. */
export function writeSgf(g: SgfGame, comments: Map<number, string>, variations: SgfVariation[] = []): string {
  let out = '(;';
  for (const [id, vals] of g.rootProps) {
    if (id === 'B' || id === 'W' || id === 'C' || id === 'AB' || id === 'AW') continue;
    out += id + vals.map(v => '[' + escapeValue(v) + ']').join('');
  }
  const ab = g.setup.filter(s => s.color === 'B').map(s => '[' + writePoint(s.point) + ']').join('');
  const aw = g.setup.filter(s => s.color === 'W').map(s => '[' + writePoint(s.point) + ']').join('');
  if (ab) out += 'AB' + ab;
  if (aw) out += 'AW' + aw;
  const moveNode = (m: SgfMove) => ';' + m.color + '[' + writePoint(m.point) + ']';
  const commentNode = (c?: string) => c ? 'C[' + escapeValue(c) + ']' : '';
  const branches = new Map<number, Map<string, { nodes: string[]; labels: Set<string> }>>();
  for (const v of variations) {
    let at = v.after;
    let first = 0;
    // Put the fork where the reference line actually leaves the recorded game.
    while (first < v.moves.length && at < g.moves.length && moveNode(v.moves[first]) === moveNode(g.moves[at])) {
      first++;
      at++;
    }
    if (first === v.moves.length) continue;
    const nodes = v.moves.slice(first).map(moveNode);
    const key = nodes.join('');
    const siblings = branches.get(at) ?? new Map();
    const branch = siblings.get(key) ?? { nodes, labels: new Set<string>() };
    branch.labels.add(v.label);
    siblings.set(key, branch);
    branches.set(at, siblings);
  }
  const pending: string[] = [];
  for (let at = 0; at <= g.moves.length; at++) {
    const siblings = branches.get(at);
    if (siblings) {
      const sideTrees = Array.from(siblings.values(), ({ nodes: [first, ...rest], labels }) =>
        '(' + [first + commentNode([...labels].join('\n')), ...rest].join('\n') + ')').join('\n');
      if (at === g.moves.length) out += '\n(;C[实战结束])\n' + sideTrees;
      else {
        out += '\n(';
        pending.push(sideTrees);
      }
    }
    if (at < g.moves.length) out += '\n' + moveNode(g.moves[at]) + commentNode(comments.get(at + 1));
  }
  while (pending.length) out += ')\n' + pending.pop();
  return out + ')\n';
}
