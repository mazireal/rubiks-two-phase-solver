// Two-phase Rubik's cube solver (Kociemba-style), written for the make.fun
// rubiks-cube-solver bounty. Reads /input/<id>/cube.txt facelet strings and
// writes /output/<id>/solution.txt move strings in the half-turn metric.
// Deterministic: search effort is budgeted by node counts, never by the clock.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cubie model
// Corners: URF UFL ULB UBR DFR DLF DBL DRB. Edges: UR UF UL UB DR DF DL DB FR FL BL BR.
// Faces: U=0 R=1 F=2 D=3 L=4 B=5. Facelets are Kociemba order (U,R,F,D,L,B).
const cornerFacelet = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const cornerColor = [
  [0, 1, 2], [0, 2, 4], [0, 4, 5], [0, 5, 1],
  [3, 2, 1], [3, 4, 2], [3, 5, 4], [3, 1, 5],
];
const edgeFacelet = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const edgeColor = [
  [0, 1], [0, 2], [0, 4], [0, 5], [3, 1], [3, 2],
  [3, 4], [3, 5], [2, 1], [2, 4], [5, 4], [5, 1],
];
// Quarter-turn cubie tables for U,R,F,D,L,B: new[i] = old[perm[i]], ori added.
const moveCp = [
  [3, 0, 1, 2, 4, 5, 6, 7], [4, 1, 2, 0, 7, 5, 6, 3], [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4], [0, 2, 6, 3, 4, 1, 5, 7], [0, 1, 3, 7, 4, 5, 2, 6],
];
const moveCo = [
  [0, 0, 0, 0, 0, 0, 0, 0], [2, 0, 0, 1, 1, 0, 0, 2], [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0], [0, 1, 2, 0, 0, 2, 1, 0], [0, 0, 1, 2, 0, 0, 2, 1],
];
const moveEp = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const moveEo = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];
const FACE = 'URFDLB';
const AXIS = [0, 1, 2, 0, 1, 2];
const ORDER = [0, 2, 4, 1, 3, 5]; // canonical order inside an axis pair

function cubieFromFacelets(s) {
  const f = new Int8Array(54);
  for (let i = 0; i < 54; i++) f[i] = FACE.indexOf(s[i]);
  const cp = new Int8Array(8), co = new Int8Array(8);
  const ep = new Int8Array(12), eo = new Int8Array(12);
  for (let i = 0; i < 8; i++) {
    const c0 = f[cornerFacelet[i][0]], c1 = f[cornerFacelet[i][1]], c2 = f[cornerFacelet[i][2]];
    for (let j = 0; j < 8; j++) {
      const cc = cornerColor[j];
      if ((cc[0] === c0 || cc[0] === c1 || cc[0] === c2) &&
          (cc[1] === c0 || cc[1] === c1 || cc[1] === c2) &&
          (cc[2] === c0 || cc[2] === c1 || cc[2] === c2)) {
        cp[i] = j;
        co[i] = (c0 === 0 || c0 === 3) ? 0 : (c1 === 0 || c1 === 3) ? 1 : 2;
        break;
      }
    }
  }
  for (let i = 0; i < 12; i++) {
    const c0 = f[edgeFacelet[i][0]], c1 = f[edgeFacelet[i][1]];
    for (let j = 0; j < 12; j++) {
      const cc = edgeColor[j];
      if ((cc[0] === c0 && cc[1] === c1) || (cc[0] === c1 && cc[1] === c0)) {
        ep[i] = j;
        eo[i] = cc[0] === c0 ? 0 : 1;
        break;
      }
    }
  }
  return { cp, co, ep, eo };
}

function applyMove(c, face, power) {
  const cp = new Int8Array(8), co = new Int8Array(8);
  const ep = new Int8Array(12), eo = new Int8Array(12);
  let cur = c;
  for (let p = 0; p < power; p++) {
    for (let i = 0; i < 8; i++) { cp[i] = cur.cp[moveCp[face][i]]; co[i] = (cur.co[moveCp[face][i]] + moveCo[face][i]) % 3; }
    for (let i = 0; i < 12; i++) { ep[i] = cur.ep[moveEp[face][i]]; eo[i] = (cur.eo[moveEp[face][i]] + moveEo[face][i]) % 2; }
    cur = { cp: Int8Array.from(cp), co: Int8Array.from(co), ep: Int8Array.from(ep), eo: Int8Array.from(eo) };
  }
  return cur;
}

function applyMoves(c, moves) {
  let cur = c;
  for (const m of moves) cur = applyMove(cur, (m / 3) | 0, (m % 3) + 1);
  return cur;
}

function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// --------------------------------------------------------------- coordinates
const Cnk = [];
for (let n = 0; n < 13; n++) { Cnk.push(new Int32Array(13)); Cnk[n][0] = 1; for (let k = 1; k <= n; k++) Cnk[n][k] = Cnk[n - 1][k - 1] + Cnk[n - 1][k]; }

function twistOf(co) { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + co[i]; return t; }
function flipOf(eo) { let t = 0; for (let i = 0; i < 11; i++) t = t * 2 + eo[i]; return t; }
function sliceOf(ep) {
  let rank = 0, k = 0;
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) { k++; rank += Cnk[i][k]; }
  return rank;
}
const SLICE_GOAL = sliceOf([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
const POP8 = new Uint8Array(256);
for (let i = 1; i < 256; i++) POP8[i] = POP8[i >> 1] + (i & 1);
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function permRank(p, n) {
  let rank = 0, mask = 0;
  for (let i = 0; i < n; i++) {
    const v = p[i];
    rank = rank * (n - i) + (v - POP8[mask & ((1 << v) - 1)]);
    mask |= 1 << v;
  }
  return rank;
}
function permUnrank(rank, n) {
  const p = new Int8Array(n);
  let mask = 0;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    let c = (rank / f) | 0; rank -= c * f;
    for (let j = 0; j < n; j++) if (!(mask & (1 << j))) { if (c === 0) { p[i] = j; mask |= 1 << j; break; } c--; }
  }
  return p;
}

// ------------------------------------------------------------ move/prune tables
const NTWIST = 2187, NFLIP = 2048, NSLICE = 495, NPERM = 40320, NSLICEPERM = 24;
const twistMove = new Int32Array(NTWIST * 18);
const flipMove = new Int32Array(NFLIP * 18);
const sliceMove = new Int32Array(NSLICE * 18);
const cPermMove = new Int32Array(NPERM * 18);
const ePermMove = new Int32Array(NPERM * 18);
const sPermMove = new Int32Array(NSLICEPERM * 18);
const P2MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16]; // U,U2,U',D,D2,D',R2,L2,F2,B2

function buildMoveTables() {
  const co = new Int8Array(8), eo = new Int8Array(12), ep = new Int8Array(12);
  for (let t = 0; t < NTWIST; t++) {
    let x = t, sum = 0;
    for (let i = 6; i >= 0; i--) { co[i] = x % 3; sum += co[i]; x = (x / 3) | 0; }
    co[7] = (3 - (sum % 3)) % 3;
    for (let m = 0; m < 18; m++) {
      const f = (m / 3) | 0, p = (m % 3) + 1;
      let cur = Int8Array.from(co);
      for (let q = 0; q < p; q++) { const nx = new Int8Array(8); for (let i = 0; i < 8; i++) nx[i] = (cur[moveCp[f][i]] + moveCo[f][i]) % 3; cur = nx; }
      twistMove[t * 18 + m] = twistOf(cur);
    }
  }
  for (let t = 0; t < NFLIP; t++) {
    let x = t, sum = 0;
    for (let i = 10; i >= 0; i--) { eo[i] = x % 2; sum += eo[i]; x = (x / 2) | 0; }
    eo[11] = sum % 2;
    for (let m = 0; m < 18; m++) {
      const f = (m / 3) | 0, p = (m % 3) + 1;
      let cur = Int8Array.from(eo);
      for (let q = 0; q < p; q++) { const nx = new Int8Array(12); for (let i = 0; i < 12; i++) nx[i] = (cur[moveEp[f][i]] + moveEo[f][i]) % 2; cur = nx; }
      flipMove[t * 18 + m] = flipOf(cur);
    }
  }
  for (let t = 0; t < NSLICE; t++) {
    // unrank combination of 4 slice positions
    let r = t; const pos = [];
    for (let k = 4; k >= 1; k--) { let i = k - 1; while (Cnk[i + 1][k] <= r) i++; pos.unshift(i); r -= Cnk[i][k]; }
    for (let i = 0; i < 12; i++) ep[i] = i;
    let si = 8, ui = 0;
    for (let i = 0; i < 12; i++) ep[i] = pos.includes(i) ? si++ : ui++;
    for (let m = 0; m < 18; m++) {
      const f = (m / 3) | 0, p = (m % 3) + 1;
      let cur = Int8Array.from(ep);
      for (let q = 0; q < p; q++) { const nx = new Int8Array(12); for (let i = 0; i < 12; i++) nx[i] = cur[moveEp[f][i]]; cur = nx; }
      sliceMove[t * 18 + m] = sliceOf(cur);
    }
  }
  for (let t = 0; t < NPERM; t++) {
    const cp = permUnrank(t, 8);
    for (let m = 0; m < 18; m++) {
      const f = (m / 3) | 0, p = (m % 3) + 1;
      let cur = Int8Array.from(cp);
      for (let q = 0; q < p; q++) { const nx = new Int8Array(8); for (let i = 0; i < 8; i++) nx[i] = cur[moveCp[f][i]]; cur = nx; }
      cPermMove[t * 18 + m] = permRank(cur, 8);
    }
    const ep8 = permUnrank(t, 8);
    for (const m of P2MOVES) {
      const f = (m / 3) | 0, p = (m % 3) + 1;
      let cur = new Int8Array(12);
      for (let i = 0; i < 8; i++) cur[i] = ep8[i];
      for (let i = 8; i < 12; i++) cur[i] = i;
      for (let q = 0; q < p; q++) { const nx = new Int8Array(12); for (let i = 0; i < 12; i++) nx[i] = cur[moveEp[f][i]]; cur = nx; }
      ePermMove[t * 18 + m] = permRank(cur.subarray(0, 8), 8);
    }
  }
  for (let t = 0; t < NSLICEPERM; t++) {
    const sp = permUnrank(t, 4);
    for (const m of P2MOVES) {
      const f = (m / 3) | 0, p = (m % 3) + 1;
      let cur = new Int8Array(12);
      for (let i = 0; i < 8; i++) cur[i] = i;
      for (let i = 0; i < 4; i++) cur[8 + i] = sp[i] + 8;
      for (let q = 0; q < p; q++) { const nx = new Int8Array(12); for (let i = 0; i < 12; i++) nx[i] = cur[moveEp[f][i]]; cur = nx; }
      sPermMove[t * 18 + m] = permRank(Array.from(cur.subarray(8, 12), (v) => v - 8), 4);
    }
  }
}

function buildPrune(size, goalIdx, moves, step) {
  const dist = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  dist[goalIdx] = 0; queue[tail++] = goalIdx;
  while (head < tail) {
    const cur = queue[head++];
    const d = dist[cur] + 1;
    for (const m of moves) {
      const nxt = step(cur, m);
      if (dist[nxt] === 255) { dist[nxt] = d; queue[tail++] = nxt; }
    }
  }
  return dist;
}

let pruneTwistSlice, pruneFlipSlice, pruneCPermSlice, pruneEPermSlice;
function buildPruneTables() {
  const all = []; for (let m = 0; m < 18; m++) all.push(m);
  pruneTwistSlice = buildPrune(NTWIST * NSLICE, SLICE_GOAL, all,
    (idx, m) => twistMove[((idx / NSLICE) | 0) * 18 + m] * NSLICE + sliceMove[(idx % NSLICE) * 18 + m]);
  pruneFlipSlice = buildPrune(NFLIP * NSLICE, SLICE_GOAL, all,
    (idx, m) => flipMove[((idx / NSLICE) | 0) * 18 + m] * NSLICE + sliceMove[(idx % NSLICE) * 18 + m]);
  pruneCPermSlice = buildPrune(NPERM * NSLICEPERM, 0, P2MOVES,
    (idx, m) => cPermMove[((idx / NSLICEPERM) | 0) * 18 + m] * NSLICEPERM + sPermMove[(idx % NSLICEPERM) * 18 + m]);
  pruneEPermSlice = buildPrune(NPERM * NSLICEPERM, 0, P2MOVES,
    (idx, m) => ePermMove[((idx / NSLICEPERM) | 0) * 18 + m] * NSLICEPERM + sPermMove[(idx % NSLICEPERM) * 18 + m]);
}

// ------------------------------------------------------------------- search
function phase1LB(twist, flip, slice) {
  const a = pruneTwistSlice[twist * NSLICE + slice];
  const b = pruneFlipSlice[flip * NSLICE + slice];
  return a > b ? a : b;
}
function phase2LB(cP, eP, sP) {
  const a = pruneCPermSlice[cP * NSLICEPERM + sP];
  const b = pruneEPermSlice[eP * NSLICEPERM + sP];
  return a > b ? a : b;
}

const tmpCp = new Int8Array(8), tmpCo = new Int8Array(8), tmpEp = new Int8Array(12), tmpEo = new Int8Array(12);
function applyInPlace(c, face, power) {
  for (let q = 0; q < power; q++) {
    tmpCp.set(c.cp); tmpCo.set(c.co); tmpEp.set(c.ep); tmpEo.set(c.eo);
    for (let i = 0; i < 8; i++) { c.cp[i] = tmpCp[moveCp[face][i]]; c.co[i] = (tmpCo[moveCp[face][i]] + moveCo[face][i]) % 3; }
    for (let i = 0; i < 12; i++) { c.ep[i] = tmpEp[moveEp[face][i]]; c.eo[i] = (tmpEo[moveEp[face][i]] + moveEo[face][i]) % 2; }
  }
}

const p1Path = new Int8Array(16);
p1Path.len = 0;
// Scratch rows indexed by remaining depth, so ordering children by lower bound
// allocates nothing inside the search.
const s1Lb = new Int8Array(17 * 18), s1M = new Int8Array(17 * 18);
const s1Tw = new Int32Array(17 * 18), s1Fl = new Int32Array(17 * 18), s1Sl = new Int32Array(17 * 18);
function phase1DFS(twist, flip, slice, depth, prevFace, budget, onGoal, cube) {
  if (budget.nodes <= budget.floor) return false;
  budget.nodes--;
  if (depth === 0) {
    if (twist === 0 && flip === 0 && slice === SLICE_GOAL) return onGoal();
    return false;
  }
  if (phase1LB(twist, flip, slice) > depth) return false;
  const base = depth * 18;
  let n = 0;
  for (let face = 0; face < 6; face++) {
    if (face === prevFace) continue;
    if (prevFace >= 0 && AXIS[face] === AXIS[prevFace] && ORDER[face] < ORDER[prevFace]) continue;
    for (let p = 0; p < 3; p++) {
      const m = face * 3 + p;
      const nt = twistMove[twist * 18 + m], nf = flipMove[flip * 18 + m], ns = sliceMove[slice * 18 + m];
      const lb = phase1LB(nt, nf, ns);
      if (lb > depth - 1) continue;
      s1Lb[base + n] = lb; s1M[base + n] = m; s1Tw[base + n] = nt; s1Fl[base + n] = nf; s1Sl[base + n] = ns; n++;
    }
  }
  for (let i = 1; i < n; i++) { // insertion sort by lower bound
    const lb = s1Lb[base + i], m = s1M[base + i], tw = s1Tw[base + i], fl = s1Fl[base + i], sl = s1Sl[base + i];
    let j = i - 1;
    while (j >= 0 && s1Lb[base + j] > lb) {
      s1Lb[base + j + 1] = s1Lb[base + j]; s1M[base + j + 1] = s1M[base + j];
      s1Tw[base + j + 1] = s1Tw[base + j]; s1Fl[base + j + 1] = s1Fl[base + j]; s1Sl[base + j + 1] = s1Sl[base + j]; j--;
    }
    s1Lb[base + j + 1] = lb; s1M[base + j + 1] = m; s1Tw[base + j + 1] = tw; s1Fl[base + j + 1] = fl; s1Sl[base + j + 1] = sl;
  }
  for (let i = 0; i < n; i++) {
    const m = s1M[base + i];
    const face = (m / 3) | 0, power = (m % 3) + 1;
    p1Path[p1Path.len++] = m;
    applyInPlace(cube, face, power);
    const stop = phase1DFS(s1Tw[base + i], s1Fl[base + i], s1Sl[base + i], depth - 1, face, budget, onGoal, cube);
    applyInPlace(cube, face, (4 - power) % 4);
    p1Path.len--;
    if (stop) return true;
    if (budget.nodes <= budget.floor) return false;
  }
  return false;
}

const p2Path = new Int8Array(24);
p2Path.len = 0;
const s2Lb = new Int8Array(25 * 10), s2M = new Int8Array(25 * 10);
const s2C = new Int32Array(25 * 10), s2E = new Int32Array(25 * 10), s2S = new Int32Array(25 * 10);
function phase2DFS(cP, eP, sP, depth, prevFace, budget) {
  if (budget.nodes <= budget.floor || budget.capLeft <= 0) return false;
  budget.nodes--; budget.capLeft--;
  if (depth === 0) return cP === 0 && eP === 0 && sP === 0;
  if (phase2LB(cP, eP, sP) > depth) return false;
  const base = depth * 10;
  let n = 0;
  for (const m of P2MOVES) {
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 0 && AXIS[face] === AXIS[prevFace] && ORDER[face] < ORDER[prevFace]) continue;
    const nc = cPermMove[cP * 18 + m], ne = ePermMove[eP * 18 + m], ns = sPermMove[sP * 18 + m];
    const lb = phase2LB(nc, ne, ns);
    if (lb > depth - 1) continue;
    s2Lb[base + n] = lb; s2M[base + n] = m; s2C[base + n] = nc; s2E[base + n] = ne; s2S[base + n] = ns; n++;
  }
  for (let i = 1; i < n; i++) {
    const lb = s2Lb[base + i], m = s2M[base + i], c = s2C[base + i], e = s2E[base + i], s = s2S[base + i];
    let j = i - 1;
    while (j >= 0 && s2Lb[base + j] > lb) {
      s2Lb[base + j + 1] = s2Lb[base + j]; s2M[base + j + 1] = s2M[base + j];
      s2C[base + j + 1] = s2C[base + j]; s2E[base + j + 1] = s2E[base + j]; s2S[base + j + 1] = s2S[base + j]; j--;
    }
    s2Lb[base + j + 1] = lb; s2M[base + j + 1] = m; s2C[base + j + 1] = c; s2E[base + j + 1] = e; s2S[base + j + 1] = s;
  }
  for (let i = 0; i < n; i++) {
    const m = s2M[base + i];
    p2Path[p2Path.len++] = m;
    if (phase2DFS(s2C[base + i], s2E[base + i], s2S[base + i], depth - 1, (m / 3) | 0, budget)) return true;
    p2Path.len--;
    if (budget.nodes <= budget.floor || budget.capLeft <= 0) return false;
  }
  return false;
}

// Find any phase-2 solution of at most limit moves in one DFS (goal test at
// entry), cheaper than proving optimality depth by depth.
function phase2FindDFS(cP, eP, sP, depth, prevFace, budget) {
  if (cP === 0 && eP === 0 && sP === 0) return true;
  if (budget.nodes <= budget.floor || budget.capLeft <= 0) return false;
  budget.nodes--; budget.capLeft--;
  if (depth === 0) return false;
  if (phase2LB(cP, eP, sP) > depth) return false;
  const base = depth * 10;
  let n = 0;
  for (const m of P2MOVES) {
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 0 && AXIS[face] === AXIS[prevFace] && ORDER[face] < ORDER[prevFace]) continue;
    const nc = cPermMove[cP * 18 + m], ne = ePermMove[eP * 18 + m], ns = sPermMove[sP * 18 + m];
    const lb = phase2LB(nc, ne, ns);
    if (lb > depth - 1) continue;
    s2Lb[base + n] = lb; s2M[base + n] = m; s2C[base + n] = nc; s2E[base + n] = ne; s2S[base + n] = ns; n++;
  }
  for (let i = 1; i < n; i++) {
    const lb = s2Lb[base + i], m = s2M[base + i], c = s2C[base + i], e = s2E[base + i], s = s2S[base + i];
    let j = i - 1;
    while (j >= 0 && s2Lb[base + j] > lb) {
      s2Lb[base + j + 1] = s2Lb[base + j]; s2M[base + j + 1] = s2M[base + j];
      s2C[base + j + 1] = s2C[base + j]; s2E[base + j + 1] = s2E[base + j]; s2S[base + j + 1] = s2S[base + j]; j--;
    }
    s2Lb[base + j + 1] = lb; s2M[base + j + 1] = m; s2C[base + j + 1] = c; s2E[base + j + 1] = e; s2S[base + j + 1] = s;
  }
  for (let i = 0; i < n; i++) {
    const m = s2M[base + i];
    p2Path[p2Path.len++] = m;
    if (phase2FindDFS(s2C[base + i], s2E[base + i], s2S[base + i], depth - 1, (m / 3) | 0, budget)) return true;
    p2Path.len--;
    if (budget.nodes <= budget.floor || budget.capLeft <= 0) return false;
  }
  return false;
}

function phase2Find(cP, eP, sP, limit, budget, cap) {
  budget.capLeft = cap;
  p2Path.len = 0;
  if (phase2FindDFS(cP, eP, sP, limit, -1, budget)) return Array.from(p2Path.subarray(0, p2Path.len));
  return null;
}

function phase2Solve(cP, eP, sP, maxDepth, budget, cap) {
  const lb = phase2LB(cP, eP, sP);
  budget.capLeft = cap;
  for (let d = lb; d <= maxDepth; d++) {
    p2Path.len = 0;
    if (phase2DFS(cP, eP, sP, d, -1, budget)) return Array.from(p2Path.subarray(0, p2Path.len));
    if (budget.nodes <= budget.floor || budget.capLeft <= 0) return null;
  }
  return null;
}

function mergeBoundary(a, b) {
  if (a.length && b.length) {
    const fa = (a[a.length - 1] / 3) | 0, fb = (b[0] / 3) | 0;
    if (fa === fb) {
      const p = ((a[a.length - 1] % 3) + 1 + (b[0] % 3) + 1) % 4;
      const head = a.slice(0, -1), tail = b.slice(1);
      return p === 0 ? head.concat(tail) : head.concat([fa * 3 + p - 1], tail);
    }
  }
  return a.concat(b);
}

function phase2Coords(mid) {
  return [
    permRank(mid.cp, 8),
    permRank(mid.ep.subarray(0, 8), 8),
    permRank(Array.from(mid.ep.subarray(8, 12), (v) => v - 8), 4),
  ];
}

function cloneCube(c) {
  return { cp: Int8Array.from(c.cp), co: Int8Array.from(c.co), ep: Int8Array.from(c.ep), eo: Int8Array.from(c.eo) };
}

// A quick incumbent for one view: first phase-1 candidates, optimal phase 2.
function quickView(cube, budget) {
  const twist = twistOf(cube.co), flip = flipOf(cube.eo), slice = sliceOf(cube.ep);
  const lb1 = phase1LB(twist, flip, slice);
  const work = cloneCube(cube);
  let best = null, seen = 0;
  for (let d1 = lb1; d1 <= 12 && !best; d1++) {
    p1Path.len = 0;
    phase1DFS(twist, flip, slice, d1, -1, budget, () => {
      seen++;
      const p1 = Array.from(p1Path.subarray(0, p1Path.len));
      const [cP, eP, sP] = phase2Coords(work);
      const p2 = phase2Solve(cP, eP, sP, 20, budget, 120000);
      if (p2) { best = mergeBoundary(p1, p2); return true; }
      return seen >= 20;
    }, work);
    if (budget.nodes <= budget.floor) break;
  }
  return best;
}

// Search one view for a solution of at most T moves, spending at most
// `slice` nodes of the shared budget.
function searchTarget(cube, T, budget, slice) {
  const twist = twistOf(cube.co), flip = flipOf(cube.eo), sliceCoord = sliceOf(cube.ep);
  const lb1 = phase1LB(twist, flip, sliceCoord);
  const work = cloneCube(cube);
  budget.floor = Math.max(0, budget.nodes - slice);
  let found = null;
  for (let d1 = lb1; d1 <= Math.min(12, T) && !found; d1++) {
    p1Path.len = 0;
    let evaluated = 0;
    phase1DFS(twist, flip, sliceCoord, d1, -1, budget, () => {
      if (++evaluated > 500) return true;
      const p1 = Array.from(p1Path.subarray(0, p1Path.len));
      const [cP, eP, sP] = phase2Coords(work);
      if (d1 + phase2LB(cP, eP, sP) > T + 1) return false;
      const p2 = phase2Find(cP, eP, sP, T - d1 + 1, budget, 12000);
      if (p2) {
        const total = mergeBoundary(p1, p2);
        if (total.length <= T) { found = total; return true; }
      }
      return false;
    }, work);
    if (budget.nodes <= budget.floor) break;
  }
  budget.floor = 0;
  return found;
}

// ------------------------------------------------------------ cube views
// The same cube seen with a different axis as UD, and inverted: six views
// whose two-phase splits differ, so the best of them is usually shorter.
const faceNormal = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
const cornerPos = [[1, 1, 1], [-1, 1, 1], [-1, 1, -1], [1, 1, -1], [1, -1, 1], [-1, -1, 1], [-1, -1, -1], [1, -1, -1]];
const edgePos = [[1, 1, 0], [0, 1, 1], [-1, 1, 0], [0, 1, -1], [1, -1, 0], [0, -1, 1], [-1, -1, 0], [0, -1, -1], [1, 0, 1], [-1, 0, 1], [-1, 0, -1], [1, 0, -1]];
const faceletIndex = new Map();
{
  const key = (p, n) => p.join(',') + '|' + n.join(',');
  for (let i = 0; i < 8; i++) for (let k = 0; k < 3; k++) faceletIndex.set(key(cornerPos[i], faceNormal[cornerColor[i][k]]), cornerFacelet[i][k]);
  for (let i = 0; i < 12; i++) for (let k = 0; k < 2; k++) faceletIndex.set(key(edgePos[i], faceNormal[edgeColor[i][k]]), edgeFacelet[i][k]);
  for (let f = 0; f < 6; f++) faceletIndex.set(key(faceNormal[f], faceNormal[f]), f * 9 + 4);
}
const faceletPN = [];
for (let i = 0; i < 8; i++) for (let k = 0; k < 3; k++) faceletPN[cornerFacelet[i][k]] = [cornerPos[i], faceNormal[cornerColor[i][k]]];
for (let i = 0; i < 12; i++) for (let k = 0; k < 2; k++) faceletPN[edgeFacelet[i][k]] = [edgePos[i], faceNormal[edgeColor[i][k]]];
for (let f = 0; f < 6; f++) faceletPN[f * 9 + 4] = [faceNormal[f], faceNormal[f]];

function rotatedFacelets(s, rot) {
  const out = new Array(54);
  for (let idx = 0; idx < 54; idx++) {
    const [p, n] = faceletPN[idx];
    const key = rot(p).join(',') + '|' + rot(n).join(',');
    out[faceletIndex.get(key)] = s[idx];
  }
  const relabel = {};
  for (let f = 0; f < 6; f++) relabel[out[f * 9 + 4]] = FACE[f];
  return out.map((ch) => relabel[ch]).join('');
}

function invCubie(c) {
  const cp = new Int8Array(8), co = new Int8Array(8), ep = new Int8Array(12), eo = new Int8Array(12);
  for (let i = 0; i < 8; i++) { cp[c.cp[i]] = i; co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[c.ep[i]] = i; eo[c.ep[i]] = c.eo[i]; }
  return { cp, co, ep, eo };
}

function buildViews(s) {
  const rotations = [
    { rot: (p) => p, inv: (p) => p },
    { rot: (p) => [p[0], p[2], -p[1]], inv: (p) => [p[0], -p[2], p[1]] },
    { rot: (p) => [p[1], -p[0], p[2]], inv: (p) => [-p[1], p[0], p[2]] },
  ];
  const views = [];
  for (const { rot, inv } of rotations) {
    const faceBack = faceNormal.map((n) => {
      const back = inv(n);
      return faceNormal.findIndex((fn) => fn[0] === back[0] && fn[1] === back[1] && fn[2] === back[2]);
    });
    const vc = cubieFromFacelets(rotatedFacelets(s, rot));
    views.push({ cube: vc, back: (moves) => moves.map((m) => faceBack[(m / 3) | 0] * 3 + (m % 3)) });
    views.push({
      cube: invCubie(vc),
      back: (moves) => moves.slice().reverse().map((m) => faceBack[(m / 3) | 0] * 3 + ((2 - (m % 3) + 3) % 3)),
    });
  }
  return views;
}

const BUDGET_PER_CUBE = 2000000;
function solveCube(s) {
  const cube = cubieFromFacelets(s);
  if (isSolved(cube)) return [];
  const views = buildViews(s);
  const budget = { nodes: BUDGET_PER_CUBE, capLeft: 0, floor: 0 };
  let best = null;
  let lbTotal = 0;
  for (const v of views) {
    const lb = phase1LB(twistOf(v.cube.co), flipOf(v.cube.eo), sliceOf(v.cube.ep));
    if (lb > lbTotal) lbTotal = lb;
  }
  const verified = (moves) => moves && isSolved(applyMoves(cube, moves));
  const quickLen = views.map(() => 99);
  views.forEach((v, i) => {
    const q = quickView(v.cube, budget);
    if (q) {
      const mapped = v.back(q);
      if (verified(mapped)) {
        quickLen[i] = mapped.length;
        if (!best || mapped.length < best.length) best = mapped;
      }
    }
  });
  if (!best) return quickView(cube, { nodes: 60000000, capLeft: 0, floor: 0 }) ?? [];
  const orderedViews = views.map((v, i) => [quickLen[i], v]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  for (let T = best.length - 1; T >= lbTotal && budget.nodes > 0; T--) {
    let found = null;
    for (const v of orderedViews) {
      const r = searchTarget(v.cube, T, budget, 180000);
      if (r) {
        const mapped = v.back(r);
        if (verified(mapped)) { found = mapped; break; }
      }
      if (budget.nodes <= 0) break;
    }
    if (!found) break;
    best = found;
  }
  return best;
}

function moveName(m) { return FACE[(m / 3) | 0] + ['', '2', "'"][m % 3]; }

// ---------------------------------------------------------------------- main
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
buildMoveTables();
buildPruneTables();
for (const id of readdirSync(I).sort()) {
  const sol = solveCube(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), sol.map(moveName).join(' ') + '\n');
}
