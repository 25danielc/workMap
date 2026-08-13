import path from 'node:path';
import { BUILD_DIR, VIEWER_PUBLIC, readJson, writeJson, readEmbeddings, log } from '../lib/util.mjs';

// Bundle everything the viewer needs into a single galaxy.json.
export async function run() {
  const companies = readJson(path.join(BUILD_DIR, 'companies.json'));
  const embMeta = readJson(path.join(BUILD_DIR, 'embeddings.meta.json'));
  const { k, assignment } = readJson(path.join(BUILD_DIR, 'clusters.json'));
  const { labels, topTerms } = readJson(path.join(BUILD_DIR, 'labels.json'));
  const { seed, coords } = readJson(path.join(BUILD_DIR, 'coords.json'));
  const { topN, neighbors } = readJson(path.join(BUILD_DIR, 'neighbors.json'));

  const industries = {};
  for (const c of companies) {
    (industries[c.industry] ??= new Set()).add(c.subIndustry);
  }

  // Int8-quantized full embeddings so the viewer can compute exact pairwise
  // similarity (compare mode) without ever touching the 3D projection.
  const emb = readEmbeddings(path.join(BUILD_DIR, 'embeddings.bin'), embMeta.dim);
  const q = new Int8Array(emb.length * embMeta.dim);
  emb.forEach((row, i) => {
    for (let d = 0; d < embMeta.dim; d++) {
      q[i * embMeta.dim + d] = Math.max(-127, Math.min(127, Math.round(row[d] * 127)));
    }
  });
  const embBase64 = Buffer.from(q.buffer).toString('base64');

  const clusters = Array.from({ length: k }, (_, ci) => {
    const idxs = assignment.map((a, i) => (a === ci ? i : -1)).filter((i) => i >= 0);
    const centroid = [0, 0, 0];
    idxs.forEach((i) => coords[i].forEach((v, d) => (centroid[d] += v / idxs.length)));
    return {
      id: ci,
      label: labels[ci],
      count: idxs.length,
      centroid: centroid.map((v) => Math.round(v * 100) / 100),
      topTerms: topTerms[ci].slice(0, 6),
    };
  });

  const out = {
    meta: {
      generatedAt: new Date().toISOString(),
      embeddingModel: embMeta.model,
      umapSeed: seed,
      neighborTopN: topN,
      companyCount: companies.length,
      clusterCount: k,
    },
    industries: Object.fromEntries(
      Object.entries(industries).map(([ind, subs]) => [ind, [...subs].sort()])
    ),
    embeddings: { dim: embMeta.dim, dtype: 'int8', data: embBase64 },
    clusters,
    companies: companies.map((c, i) => ({
      id: c.id,
      name: c.name,
      tagline: c.tagline,
      description: c.description,
      industry: c.industry,
      subIndustry: c.subIndustry,
      founded: c.founded,
      status: c.status,
      url: c.url,
      location: c.location || null,
      headcount: c.headcount || null,
      source: c.source,
      batch: c.batch || null,
      tags: c.tags || [],
      cluster: assignment[i],
      position: coords[i],
      neighbors: neighbors[i],
    })),
  };

  writeJson(path.join(BUILD_DIR, 'galaxy.json'), out, false);
  writeJson(path.join(VIEWER_PUBLIC, 'galaxy.json'), out, false);
  log('export', `galaxy.json: ${companies.length} companies, ${k} clusters -> viewer/public/galaxy.json`);
}
