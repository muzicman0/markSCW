import { test } from 'node:test';
import { runSimulation } from './helpers/sim.js';

// SIM_RUNS / SIM_STEPS / SIM_FROM make a longer sweep: SIM_RUNS=2000 npm test
const RUNS = Number(process.env.SIM_RUNS ?? 60);
const STEPS = Number(process.env.SIM_STEPS ?? 160);
const FROM = Number(process.env.SIM_FROM ?? 1);

test(`random edits on 2-4 browsers converge with no duplicates (${RUNS} runs)`, async () => {
  for (let seed = FROM; seed < FROM + RUNS; seed++) await runSimulation(seed, STEPS);
});
