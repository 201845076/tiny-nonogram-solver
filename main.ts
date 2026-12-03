// Nonogram solver: line solving to a fixpoint, cell probing, then depth-first
// search with propagation. Budgeted purely by counted line solves, never by
// the wall clock, so two runs write byte-identical answers.
//
// Usage: node main.ts (reads /input/<id>/puzzle.txt, writes
// /output/<id>/solution.txt; MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR override).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;
const BUDGET = {};

// Work caps in counted line solves. Calibrated on the practice set so the
// whole 10-puzzle run stays far inside the 60 s wall on a slower machine.
const CAP_BASE = 60000;
const CAP_PER_CELL = 15;
const PROBE_PASSES = 2;
// Probe (try every unknown cell both ways) only at search nodes this deep
// or shallower; deeper nodes use plain propagation, which is far cheaper
// and lets the search explore many more branches.
const PROBE_DEPTH = 1000000;
// Branch on a whole line's placements when it has this few at most;
// otherwise fall back to branching on one of its cells.
const PLACE_LIMIT = 16;

// ---------------------------------------------------------------- parsing

function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [w, h] = lines[0].split(' ').map(Number);
  const clue = (s) => (s.trim() === '0' ? [] : s.trim().split(/\s+/).map(Number));
  const rows = lines.slice(1, 1 + h).map(clue);
  const cols = lines.slice(1 + h, 1 + h + w).map(clue);
  return { w, h, rows, cols };
}

function gridText(p, grid) {
  const out = [];
  for (let y = 0; y < p.h; y++) {
    let row = '';
    for (let x = 0; x < p.w; x++) row += grid[y * p.w + x] === FILLED ? '#' : '.';
    out.push(row);
  }
  return out.join('\n') + '\n';
}

// ------------------------------------------------------------ line solver
//
// For one line (cells) against its clue (blocks): decide every cell that
// every consistent placement agrees on. Forward table F[j][i] = the first j
// blocks fit inside cells [0, i); backward table B[j][i] = blocks j.. fit
// inside [i, L). A cell can be empty when some split of the blocks leaves it
// out; it can be filled when some placement of some block covers it.

function makeLineSolver(maxL, maxK) {
  const W = maxL + 1;
  const preE = new Int32Array(W);
  const preF = new Int32Array(W);
  const F = new Uint8Array((maxK + 1) * W);
  const B = new Uint8Array((maxK + 1) * W);
  const mark = new Int32Array(W);
  const line = new Int8Array(maxL);
  const out = new Int8Array(maxL);

  function solve(cells, clue) {
    const L = cells.length;
    const k = clue.length;
    preE[0] = 0;
    preF[0] = 0;
    for (let i = 0; i < L; i++) {
      preE[i + 1] = preE[i] + (cells[i] === EMPTY ? 1 : 0);
      preF[i + 1] = preF[i] + (cells[i] === FILLED ? 1 : 0);
    }
    // Forward: F[j][i], first j blocks inside [0, i).
    for (let i = 0; i <= L; i++) F[i] = preF[i] === 0 ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      const len = clue[j - 1];
      const row = j * W;
      const prev = (j - 1) * W;
      F[row] = 0;
      for (let i = 1; i <= L; i++) {
        let ok = 0;
        if (cells[i - 1] !== FILLED && F[row + i - 1]) ok = 1;
        else {
          const s = i - len;
          if (s >= 0 && preE[i] - preE[s] === 0) {
            if (j === 1) ok = F[s];
            else if (s >= 1 && cells[s - 1] !== FILLED && F[prev + s - 1]) ok = 1;
          }
        }
        F[row + i] = ok;
      }
    }
    if (!F[k * W + L]) return false;
    // Backward: B[j][i], blocks j.. inside [i, L).
    for (let i = 0; i <= L; i++) B[k * W + i] = preF[L] - preF[i] === 0 ? 1 : 0;
    for (let j = k - 1; j >= 0; j--) {
      const len = clue[j];
      const row = j * W;
      const next = (j + 1) * W;
      B[row + L] = 0;
      for (let i = L - 1; i >= 0; i--) {
        let ok = 0;
        if (cells[i] !== FILLED && B[row + i + 1]) ok = 1;
        else {
          const e = i + len;
          if (e <= L && preE[e] - preE[i] === 0) {
            if (j === k - 1) ok = B[k * W + e];
            else if (e < L && cells[e] !== FILLED && B[next + e + 1]) ok = 1;
          }
        }
        B[row + i] = ok;
      }
    }
    // Every valid placement of every block marks its cells as fillable.
    mark.fill(0, 0, L + 1);
    for (let j = 0; j < k; j++) {
      const len = clue[j];
      const row = j * W;
      for (let s = 0; s + len <= L; s++) {
        if (preE[s + len] - preE[s] !== 0) continue;
        const before = j === 0 ? F[s] : s >= 1 && cells[s - 1] !== FILLED && F[row + s - 1];
        if (!before) continue;
        const e = s + len;
        const after = j === k - 1 ? B[k * W + e] : e < L && cells[e] !== FILLED && B[(j + 1) * W + e + 1];
        if (!after) continue;
        mark[s]++;
        mark[e]--;
      }
    }
    // Decide each cell from what it can be.
    let run = 0;
    for (let c = 0; c < L; c++) {
      run += mark[c];
      const canFill = run > 0;
      let canEmpty = false;
      if (cells[c] !== FILLED) {
        for (let j = 0; j <= k; j++) {
          if (F[j * W + c] && B[j * W + c + 1]) {
            canEmpty = true;
            break;
          }
        }
      }
      if (cells[c] === FILLED) {
        if (!canFill) return false;
        out[c] = FILLED;
      } else if (cells[c] === EMPTY) {
        if (!canEmpty) return false;
        out[c] = EMPTY;
      } else {
        if (!canFill && !canEmpty) return false;
        out[c] = canFill ? (canEmpty ? UNKNOWN : FILLED) : EMPTY;
      }
    }
    return true;
  }

  return { line, out, solve };
}

// ------------------------------------------------- placement enumeration
//
// Every full assignment of one line consistent with its known cells, as an
// array of Int8Array placements, or null when there are more than `limit`.
// A placement fixes the whole line, so branching on placements instead of
// single cells prunes the search far harder.

function makeEnumerator(maxL, maxK) {
  const preE = new Int32Array(maxL + 1);
  const preF = new Int32Array(maxL + 1);
  const place = new Int8Array(maxL);
  const sufLen = new Int32Array(maxK + 1);

  function enumerate(cells, clue, limit) {
    const L = cells.length;
    const k = clue.length;
    preE[0] = 0;
    preF[0] = 0;
    for (let i = 0; i < L; i++) {
      preE[i + 1] = preE[i] + (cells[i] === EMPTY ? 1 : 0);
      preF[i + 1] = preF[i] + (cells[i] === FILLED ? 1 : 0);
    }
    sufLen[k] = 0;
    for (let j = k - 1; j >= 0; j--) sufLen[j] = sufLen[j + 1] + clue[j] + (j < k - 1 ? 1 : 0);
    const out = [];
    place.fill(EMPTY);
    // rec(j, pos, lastEnd): place blocks j..k-1, each starting at or after
    // pos; lastEnd is the end of the block placed most recently (0 when
    // none), so the base case can check the trailing gap [lastEnd, L).
    const rec = (j, pos, lastEnd) => {
      if (out.length > limit) return;
      if (j === k) {
        if (preF[L] - preF[lastEnd] !== 0) return;
        out.push(place.slice());
        return;
      }
      const len = clue[j];
      const last = L - sufLen[j];
      for (let s = pos; s <= last; s++) {
        if (preF[s] - preF[pos] !== 0) break;
        if (preE[s + len] - preE[s] !== 0) continue;
        if (j < k - 1 && cells[s + len] === FILLED) continue;
        for (let i = s; i < s + len; i++) place[i] = FILLED;
        rec(j + 1, s + len + 1, s + len);
        for (let i = s; i < s + len; i++) place[i] = EMPTY;
        if (out.length > limit) return;
      }
    };
    rec(0, 0, 0);
    return out.length > limit ? null : out;
  }

  return { enumerate };
}

// ------------------------------------------------------------ propagation
//
// Solve dirty rows and columns until nothing moves. seed picks what is
// dirty to start: -1 dirties everything, a cell index dirties that cell's
// row and column, {row} dirties that row and every column, {col} dirties
// that column and every row. Returns 'solved', 'stuck' or 'contradiction'.
// Throws BUDGET when the shared work counter runs past its cap.

function propagate(grid, p, st, ctr, seed) {
  const { w: W, h: H, rows, cols } = p;
  const dR = st.dR;
  const dC = st.dC;
  dR.fill(0);
  dC.fill(0);
  if (seed === -1) {
    dR.fill(1);
    dC.fill(1);
  } else if (typeof seed === 'number') {
    dR[(seed / W) | 0] = 1;
    dC[seed % W] = 1;
  } else if (seed.row !== undefined) {
    dR[seed.row] = 1;
    dC.fill(1);
  } else {
    dC[seed.col] = 1;
    dR.fill(1);
  }
  for (let more = true; more; ) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!dR[y]) continue;
      dR[y] = 0;
      const base = y * W;
      for (let x = 0; x < W; x++) st.line[x] = grid[base + x];
      if (++ctr.n > ctr.cap) throw BUDGET;
      if (!st.solve(st.line.subarray(0, W), rows[y])) return 'contradiction';
      for (let x = 0; x < W; x++) {
        if (st.out[x] !== st.line[x]) {
          grid[base + x] = st.out[x];
          dC[x] = 1;
          more = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!dC[x]) continue;
      dC[x] = 0;
      for (let y = 0; y < H; y++) st.line[y] = grid[y * W + x];
      if (++ctr.n > ctr.cap) throw BUDGET;
      if (!st.solve(st.line.subarray(0, H), cols[x])) return 'contradiction';
      for (let y = 0; y < H; y++) {
        if (st.out[y] !== st.line[y]) {
          grid[y * W + x] = st.out[y];
          dR[y] = 1;
          more = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return 'solved';
}

// ---------------------------------------------------------------- probing
//
// On a stuck grid, try every unknown cell both ways on a copy: a value that
// contradicts rules the cell the other way, and cells both trials agree on
// are forced. Repeats until a full pass moves nothing.

function probeRoot(grid, p, st, ctr, seed) {
  let status = propagate(grid, p, st, ctr, seed);
  if (status !== 'stuck') return status;
  for (let pass = 0; pass < PROBE_PASSES; pass++) {
    let moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      const trialF = grid.slice();
      trialF[cell] = FILLED;
      const sF = propagate(trialF, p, st, ctr, cell);
      if (sF === 'solved') {
        grid.set(trialF);
        return 'solved';
      }
      const trialE = grid.slice();
      trialE[cell] = EMPTY;
      const sE = propagate(trialE, p, st, ctr, cell);
      if (sE === 'solved') {
        grid.set(trialE);
        return 'solved';
      }
      if (sF === 'contradiction' && sE === 'contradiction') return 'contradiction';
      if (sF === 'contradiction') {
        grid.set(trialE);
        moved = true;
      } else if (sE === 'contradiction') {
        grid.set(trialF);
        moved = true;
      }
    }
    if (!moved) break;
    status = propagate(grid, p, st, ctr, -1);
    if (status !== 'stuck') return status;
  }
  return 'stuck';
}

// ------------------------------------------------------------------- search

// The row or column with the fewest unknown cells: {row: y} or {col: x},
// plus its first unknown cell.
function pickLine(grid, p) {
  const { w: W, h: H } = p;
  let best = null;
  let bestN = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestN) {
      bestN = n;
      best = { row: y, first };
      if (n === 1) return best;
    }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestN) {
      bestN = n;
      best = { col: x, first };
      if (n === 1) return best;
    }
  }
  return best;
}

function dfs(grid, p, st, ctr, seedCell, depth) {
  ctr.nodes++;
  const status = depth <= PROBE_DEPTH ? probeRoot(grid, p, st, ctr, seedCell) : propagate(grid, p, st, ctr, seedCell);
  if (status === 'contradiction') return null;
  if (status === 'solved') return grid;
  const pick = pickLine(grid, p);
  if (!pick) return null;
  const { w: W, h: H } = p;
  // Try branching on the whole line's placements first.
  const isRow = pick.row !== undefined;
  const idx = isRow ? pick.row : pick.col;
  const clue = isRow ? p.rows[idx] : p.cols[idx];
  const len = isRow ? W : H;
  for (let i = 0; i < len; i++) st.line[i] = isRow ? grid[idx * W + i] : grid[i * W + idx];
  if (++ctr.n > ctr.cap) throw BUDGET;
  const placements = st.enumerate(st.line.subarray(0, len), clue, PLACE_LIMIT);
  if (placements && placements.length > 1) {
    for (const pl of placements) {
      const next = grid.slice();
      if (isRow) {
        for (let x = 0; x < W; x++) next[idx * W + x] = pl[x];
      } else {
        for (let y = 0; y < H; y++) next[y * W + idx] = pl[y];
      }
      const found = dfs(next, p, st, ctr, isRow ? { row: idx } : { col: idx }, depth + 1);
      if (found) return found;
    }
    return null;
  }
  // Too many placements: fall back to one cell of the line.
  const cell = pick.first;
  for (const value of [FILLED, EMPTY]) {
    const next = grid.slice();
    next[cell] = value;
    const found = dfs(next, p, st, ctr, cell, depth + 1);
    if (found) return found;
  }
  return null;
}

// ------------------------------------------------------------ per puzzle

function makeState(p) {
  let maxK = 0;
  for (const c of p.rows) maxK = Math.max(maxK, c.length);
  for (const c of p.cols) maxK = Math.max(maxK, c.length);
  const ls = makeLineSolver(Math.max(p.w, p.h), maxK);
  const en = makeEnumerator(Math.max(p.w, p.h), maxK);
  return {
    line: ls.line,
    out: ls.out,
    solve: ls.solve,
    enumerate: en.enumerate,
    dR: new Uint8Array(p.h),
    dC: new Uint8Array(p.w),
  };
}

function solvePuzzle(p) {
  const cells = p.w * p.h;
  const cap = CAP_BASE + CAP_PER_CELL * cells;
  const st = makeState(p);
  const grid = new Int8Array(cells);
  const ctr = { n: 0, cap, nodes: 0 };
  try {
    // dfs settles each node with propagation + probing, so the root is
    // probed in place; on failure grid is that probed root grid.
    const found = dfs(grid, p, st, ctr, -1, 0);
    if (found) return { grid: found, solved: true, work: ctr.n, nodes: ctr.nodes };
    return { grid, solved: false, work: ctr.n, nodes: ctr.nodes };
  } catch (e) {
    if (e === BUDGET) return { grid, solved: false, work: ctr.n, nodes: ctr.nodes, budgetOut: true };
    throw e;
  }
}

// -------------------------------------------------------------------- main

const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const jobs = readdirSync(INPUT)
  .sort()
  .map((id) => ({ id, p: parsePuzzle(readFileSync(join(INPUT, id, 'puzzle.txt'), 'utf8')) }));
jobs.sort((a, b) => a.p.w * a.p.h - b.p.w * b.p.h || (a.id < b.id ? -1 : 1));

for (const { id, p } of jobs) {
  const { grid } = solvePuzzle(p);
  mkdirSync(join(OUTPUT, id), { recursive: true });
  writeFileSync(join(OUTPUT, id, 'solution.txt'), gridText(p, grid));
}
