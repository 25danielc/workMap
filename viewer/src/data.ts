import type { Galaxy } from './types';

export interface GalaxyData {
  galaxy: Galaxy;
  /** int8-quantized full embeddings, row-major */
  emb: Int8Array;
  dim: number;
  indexOf: Map<string, number>;
  /** exact cosine similarity from FULL embeddings (never 3D coords) */
  sim(i: number, j: number): number;
}

export async function loadGalaxy(url = 'galaxy.json'): Promise<GalaxyData> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`failed to load ${url}: ${res.status}`);
  const galaxy: Galaxy = await res.json();

  const bin = atob(galaxy.embeddings.data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const emb = new Int8Array(bytes.buffer);
  const dim = galaxy.embeddings.dim;

  const norms = new Float32Array(galaxy.companies.length);
  for (let i = 0; i < galaxy.companies.length; i++) {
    let s = 0;
    for (let d = 0; d < dim; d++) s += emb[i * dim + d] * emb[i * dim + d];
    norms[i] = Math.sqrt(s) || 1;
  }

  const indexOf = new Map(galaxy.companies.map((c, i) => [c.id, i]));

  function sim(i: number, j: number): number {
    let s = 0;
    const oi = i * dim, oj = j * dim;
    for (let d = 0; d < dim; d++) s += emb[oi + d] * emb[oj + d];
    return s / (norms[i] * norms[j]);
  }

  return { galaxy, emb, dim, indexOf, sim };
}

/** Neighbor ids shared between two companies' precomputed top-N lists. */
export function sharedNeighbors(g: Galaxy, i: number, j: number): number[] {
  const a = new Set(g.companies[i].neighbors.map(([n]) => n));
  return g.companies[j].neighbors.map(([n]) => n).filter((n) => a.has(n) && n !== i && n !== j);
}
