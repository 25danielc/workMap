import path from 'node:path';
import { BUILD_DIR, readJson, writeJson, readEmbeddings, dot, log } from '../lib/util.mjs';

// Top-N most similar companies per company, computed from the FULL
// high-dimensional embeddings (never from the 3D projection).
export const TOP_N = Number(process.env.NEIGHBOR_COUNT) || 10;

export async function run() {
  const meta = readJson(path.join(BUILD_DIR, 'embeddings.meta.json'));
  const emb = readEmbeddings(path.join(BUILD_DIR, 'embeddings.bin'), meta.dim);
  const n = emb.length;
  const neighbors = [];
  for (let i = 0; i < n; i++) {
    const sims = [];
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      sims.push([j, dot(emb[i], emb[j])]);
    }
    sims.sort((a, b) => b[1] - a[1]);
    neighbors.push(sims.slice(0, TOP_N).map(([j, s]) => [j, Math.round(s * 1000) / 1000]));
  }
  writeJson(path.join(BUILD_DIR, 'neighbors.json'), { topN: TOP_N, neighbors }, false);
  log('neighbors', `top-${TOP_N} for ${n} companies`);
}
