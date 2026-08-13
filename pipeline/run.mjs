// Company Star Map pipeline. Run all stages: `npm run pipeline`
// Run one stage:  `node pipeline/run.mjs <stage>`  (or npm run pipeline:<stage>)
// Stages read/write data/build/* so any stage can be rerun independently.
const STAGES = ['merge', 'embed', 'cluster', 'label', 'umap', 'neighbors', 'export'];

const arg = process.argv[2];
const toRun = arg ? [arg] : STAGES;
if (arg && !STAGES.includes(arg)) {
  console.error(`Unknown stage "${arg}". Stages: ${STAGES.join(', ')}`);
  process.exit(1);
}

for (const stage of toRun) {
  const t0 = Date.now();
  const mod = await import(`./stages/${stage}.mjs`);
  await mod.run();
  console.log(`[${stage}] finished in ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);
}
