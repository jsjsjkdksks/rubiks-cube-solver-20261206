// Rubik's Cube solver — make.fun entry rubiks-cube-solver-01-run-20261206.
// Node 22 runs: node /bot/main.ts  (nothing installed; pure JS/TS in this repo).
// Reads /input/<id>/cube.txt (MAKEFUN_INPUT_DIR stands in for /input locally),
// writes /output/<id>/solution.txt (MAKEFUN_OUTPUT_DIR for /output).
// One run of at most 60 s for the whole set; deterministic — every search is
// budgeted by nodes, never by the clock, and no wall-clock, env or network is read.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, moveName } from './cube.mjs';
import { initTables } from './twophase.mjs';
import { solveCube } from './solver.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

initTables();
for (const id of readdirSync(I).sort()) {
  const dir = join(O, id);
  mkdirSync(dir, { recursive: true });
  try {
    const cube = Cube.fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
    if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
    const moves = solveCube(cube);
    writeFileSync(join(dir, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
  } catch {
    // A bad instance still gets an answer file (worth 0) instead of failing the run.
    writeFileSync(join(dir, 'solution.txt'), '\n');
  }
}
