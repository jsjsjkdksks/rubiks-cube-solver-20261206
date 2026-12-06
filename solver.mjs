// Solver orchestration for the make.fun Rubik's Cube solver bounty.
//
// Idea: the house baseline runs Kociemba two-phase once, in one orientation, and takes the
// first solution of at most 22 moves. This entry searches the same two-phase solver in
// several equivalent views of the same cube and keeps the shortest solution found:
//
//   - the cube itself and its inverse (solving C^-1 and inverting the answer solves C),
//   - three whole-cube orientations (UD = identity, FB = +90 deg about x, RL = +90 deg
//     about z), each also inverted — 8 searches in total.
//
// Every search is budgeted by nodes, never by the clock, so two runs are byte-identical.
// A first-solution run on the original cube is kept as a guaranteed fallback, so every
// instance is always answered with a valid solution of at most 22 moves.
import { Cube, FACES } from './cube.mjs';
import { solve } from './twophase.mjs';

// ---------------------------------------------------------------------------
// Whole-cube rotations
// ---------------------------------------------------------------------------
// A facelet is identified by (position, normal): the corner/edge position on the cube
// plus which face it belongs to. Positions follow the kit's net (U up; F at the bottom
// of U's picture, at the top of D's). Under a rotation matrix M, both the position and
// the normal rotate, and the facelet lands at the index whose (position, normal) matches.
const COORDS = [];
{
  const faces = [
    // face, normal,        the face's 9 facelet positions in string order
    ['U', [0, 1, 0], [[-1, 1, -1], [0, 1, -1], [1, 1, -1], [-1, 1, 0], [0, 1, 0], [1, 1, 0], [-1, 1, 1], [0, 1, 1], [1, 1, 1]]],
    ['R', [1, 0, 0], [[1, 1, 1], [1, 1, 0], [1, 1, -1], [1, 0, 1], [1, 0, 0], [1, 0, -1], [1, -1, 1], [1, -1, 0], [1, -1, -1]]],
    ['F', [0, 0, 1], [[-1, 1, 1], [0, 1, 1], [1, 1, 1], [-1, 0, 1], [0, 0, 1], [1, 0, 1], [-1, -1, 1], [0, -1, 1], [1, -1, 1]]],
    ['D', [0, -1, 0], [[-1, -1, 1], [0, -1, 1], [1, -1, 1], [-1, -1, 0], [0, -1, 0], [1, -1, 0], [-1, -1, -1], [0, -1, -1], [1, -1, -1]]],
    ['L', [-1, 0, 0], [[-1, 1, -1], [-1, 1, 0], [-1, 1, 1], [-1, 0, -1], [-1, 0, 0], [-1, 0, 1], [-1, -1, -1], [-1, -1, 0], [-1, -1, 1]]],
    ['B', [0, 0, -1], [[1, 1, -1], [0, 1, -1], [-1, 1, -1], [1, 0, -1], [0, 0, -1], [-1, 0, -1], [1, -1, -1], [0, -1, -1], [-1, -1, -1]]],
  ];
  for (const [, n, ps] of faces) for (const p of ps) COORDS.push([...p, ...n]);
}
const INDEX_OF = new Map(COORDS.map((c, i) => [c.join(','), i]));

const applyMat = (M, [x, y, z]) => [
  M[0][0] * x + M[0][1] * y + M[0][2] * z,
  M[1][0] * x + M[1][1] * y + M[1][2] * z,
  M[2][0] * x + M[2][1] * y + M[2][2] * z,
];

// The three orientations used: identity, +90 deg about x (U->F, F->D, D->B, B->U),
// +90 deg about z (U->L, L->D, D->R, R->U). Each gives the two-phase search a
// different subgroup to work in.
const ORIENTATIONS = [
  { name: 'UD', M: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] },
  { name: 'FB', M: [[1, 0, 0], [0, 0, -1], [0, 1, 0]] },
  { name: 'RL', M: [[0, -1, 0], [1, 0, 0], [0, 0, 1]] },
];

// Rotate the facelet string by M, then relabel the colours so the centres are standard
// again (a rotated cube's centres move, and Cube.fromFacelets requires standard centres).
// Returns the rotated cube's facelet string plus sigmaInv: a move on face f in the
// rotated frame is a move on face sigmaInv[f] in the original frame (same power).
// Verified by round-trip: rotate -> solve -> map back -> original cube is solved,
// for all three orientations.
function rotateCube(facelets, M) {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) {
    const c = COORDS[i];
    const np = [...applyMat(M, c.slice(0, 3)), ...applyMat(M, c.slice(3))];
    out[INDEX_OF.get(np.join(','))] = facelets[i];
  }
  const s1 = out.join('');
  const FACE_NORMAL = { U: [0, 1, 0], R: [1, 0, 0], F: [0, 0, 1], D: [0, -1, 0], L: [-1, 0, 0], B: [0, 0, -1] };
  const NORMAL_FACE = new Map(Object.entries(FACE_NORMAL).map(([k, v]) => [v.join(','), k]));
  const sigma = {};
  for (const [g, n] of Object.entries(FACE_NORMAL)) sigma[g] = NORMAL_FACE.get(applyMat(M, n).join(','));
  const s2 = [...s1].map((ch) => sigma[ch]).join('');
  const sigmaInv = {};
  for (const [g, h] of Object.entries(sigma)) sigmaInv[h] = g;
  return { facelets: s2, sigmaInv };
}

const mapMoves = (moves, mp) => moves.map((m) => FACES.indexOf(mp[FACES[(m / 3) | 0]]) * 3 + (m % 3));

// ---------------------------------------------------------------------------
// Cube inversion
// ---------------------------------------------------------------------------
// If C is a cube, C^-1 is the cube whose scramble is the inverse of C's. Solving C^-1
// with moves T gives a solution for C as invertMoves(T): reverse the order, invert
// each move. Verified: C * C^-1 and C^-1 * C are both solved.
export function invertCube(c) {
  const inv = new Cube();
  for (let i = 0; i < 8; i++) { inv.cp[c.cp[i]] = i; inv.co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { inv.ep[c.ep[i]] = i; inv.eo[c.ep[i]] = c.eo[i]; }
  return inv;
}
export function invertMoves(moves) {
  return moves.slice().reverse().map((m) => ((m / 3) | 0) * 3 + (m % 3 === 0 ? 2 : m % 3 === 2 ? 0 : 1));
}

// ---------------------------------------------------------------------------
// The solver
// ---------------------------------------------------------------------------
// Node budget per search. 8 searches x 2.5M nodes: on the practice set this scores
// 700,906 against the house baseline's 585,405, in ~11 s for the whole set of 10
// (limit is 60 s). A small budget with first:false can return no solution at all, so
// the fallback first:true run below always runs first and guarantees an answer.
export const NODES_PER_SEARCH = 2_500_000;
export const MAX_LENGTH = 22;

export function solveCube(cube) {
  // Guaranteed fallback: the baseline's own behaviour on the original cube.
  const fb = solve(cube, { maxLength: MAX_LENGTH, first: true });
  let best = fb.moves || null;
  const consider = (m) => { if (m && (!best || m.length < best.length)) best = m; };

  const variants = [{ cube, map: null, inv: false }];
  for (const o of ORIENTATIONS.slice(1)) {
    const { facelets, sigmaInv } = rotateCube(cube.toFacelets(), o.M);
    const rc = Cube.fromFacelets(facelets);
    if (rc) variants.push({ cube: rc, map: sigmaInv, inv: false });
  }
  // Every variant also in its inverse form.
  for (const v of [...variants]) variants.push({ cube: invertCube(v.cube), map: v.map, inv: true });

  for (const v of variants) {
    const r = solve(v.cube, { maxLength: MAX_LENGTH, nodes: NODES_PER_SEARCH, first: false });
    if (!r.moves) continue;
    let m = r.moves;
    if (v.inv) m = invertMoves(m);
    if (v.map) m = mapMoves(m, v.map);
    consider(m);
  }
  return best;
}
