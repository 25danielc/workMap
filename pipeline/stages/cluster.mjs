import path from 'node:path';
import { BUILD_DIR, readJson, writeJson, readEmbeddings, dot, log } from '../lib/util.mjs';

// Agglomerative clustering (average linkage, cosine distance) over the FULL
// embeddings. Greedy merge with a per-cluster nearest-neighbor cache keeps it
// fast enough for a few thousand companies; cluster count scales with n and
// can be pinned via CLUSTER_COUNT.
export async function run() {
  const meta = readJson(path.join(BUILD_DIR, 'embeddings.meta.json'));
  const emb = readEmbeddings(path.join(BUILD_DIR, 'embeddings.bin'), meta.dim);
  const n = emb.length;
  const K = Number(process.env.CLUSTER_COUNT) || Math.max(8, Math.min(60, Math.round(n / 14)));
  const MIN_SIZE = Number(process.env.CLUSTER_MIN_SIZE) || 4;
  log('cluster', `${n} points -> target ${K} clusters (min size ${MIN_SIZE})`);

  // Pairwise cosine distance matrix.
  const D = new Float32Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = 1 - dot(emb[i], emb[j]);
      D[i * n + j] = d;
      D[j * n + i] = d;
    }
  }

  const active = new Array(n).fill(true);
  const size = new Array(n).fill(1);
  const members = Array.from({ length: n }, (_, i) => [i]);
  const nearest = new Int32Array(n);
  const nearestDist = new Float64Array(n);

  function updateNearest(i) {
    let best = -1, bd = Infinity;
    for (let k = 0; k < n; k++) {
      if (k === i || !active[k]) continue;
      const d = D[i * n + k];
      if (d < bd) { bd = d; best = k; }
    }
    nearest[i] = best;
    nearestDist[i] = bd;
  }
  for (let i = 0; i < n; i++) updateNearest(i);

  let clusters = n;
  while (clusters > K) {
    let i = -1, bd = Infinity;
    for (let k = 0; k < n; k++) {
      if (active[k] && nearestDist[k] < bd) { bd = nearestDist[k]; i = k; }
    }
    const j = nearest[i];
    // Lance-Williams update for average linkage: merge j into i.
    for (let k = 0; k < n; k++) {
      if (!active[k] || k === i || k === j) continue;
      const d = (size[i] * D[i * n + k] + size[j] * D[j * n + k]) / (size[i] + size[j]);
      D[i * n + k] = d;
      D[k * n + i] = d;
    }
    active[j] = false;
    size[i] += size[j];
    members[i].push(...members[j]);
    members[j] = null;
    clusters--;
    updateNearest(i);
    for (let k = 0; k < n; k++) {
      if (active[k] && k !== i && (nearest[k] === i || nearest[k] === j)) updateNearest(k);
    }
  }

  let groups = members.filter((m, i) => active[i] && m);

  // Fold tiny clusters into the nearest big cluster by centroid similarity.
  const centroid = (g) => {
    const c = new Float64Array(meta.dim);
    for (const idx of g) for (let d = 0; d < meta.dim; d++) c[d] += emb[idx][d];
    const norm = Math.hypot(...c) || 1;
    return c.map((v) => v / norm);
  };
  const big = groups.filter((g) => g.length >= MIN_SIZE);
  const small = groups.filter((g) => g.length < MIN_SIZE);
  if (big.length === 0) throw new Error('all clusters below MIN_SIZE — lower CLUSTER_COUNT');
  const bigCentroids = big.map(centroid);
  for (const g of small) {
    const c = centroid(g);
    let best = 0, bs = -Infinity;
    bigCentroids.forEach((bc, i) => {
      const s = dot(bc, c);
      if (s > bs) { bs = s; best = i; }
    });
    big[best].push(...g);
    log('cluster', `folded ${g.length}-point cluster into neighbor`);
  }
  groups = big;

  const assignment = new Array(n).fill(-1);
  groups.forEach((g, ci) => g.forEach((idx) => (assignment[idx] = ci)));
  writeJson(path.join(BUILD_DIR, 'clusters.json'), {
    k: groups.length,
    assignment,
    sizes: groups.map((g) => g.length),
  }, true);
  log('cluster', `done: ${groups.length} clusters, sizes ${groups.map((g) => g.length).join(', ')}`);
}
