import path from 'node:path';
import { BUILD_DIR, readJson, writeJson, readEmbeddings, mulberry32, log } from '../lib/util.mjs';

// UMAP to 3D is DISPLAY-ONLY: it decides where stars sit in space, nothing
// else. Similarity features (nearest neighbors, compare mode) always use the
// full embeddings. Fixed seed keeps the galaxy stable between reruns.
export const SEED = Number(process.env.UMAP_SEED) || 42;

export async function run() {
  const meta = readJson(path.join(BUILD_DIR, 'embeddings.meta.json'));
  const emb = readEmbeddings(path.join(BUILD_DIR, 'embeddings.bin'), meta.dim).map((r) => Array.from(r));
  const { UMAP } = await import('umap-js');

  const umap = new UMAP({
    nComponents: 3,
    nNeighbors: Math.min(15, emb.length - 1),
    minDist: 0.12,
    spread: 1.4,
    random: mulberry32(SEED),
  });
  log('umap', `projecting ${emb.length} x ${meta.dim} -> 3D (seed ${SEED})`);
  const raw = umap.fit(emb);

  // Center on the centroid and scale so the galaxy fits a ~[-100, 100] sphere.
  const mean = [0, 0, 0];
  raw.forEach((p) => p.forEach((v, d) => (mean[d] += v / raw.length)));
  let maxR = 0;
  const centered = raw.map((p) => {
    const q = p.map((v, d) => v - mean[d]);
    maxR = Math.max(maxR, Math.hypot(...q));
    return q;
  });
  const scale = 100 / (maxR || 1);
  const coords = centered.map((p) => p.map((v) => Math.round(v * scale * 1000) / 1000));

  writeJson(path.join(BUILD_DIR, 'coords.json'), { seed: SEED, coords }, false);
  log('umap', `done (radius normalized to 100)`);
}
