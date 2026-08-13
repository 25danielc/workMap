import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..', '..');
export const SEED_DIR = path.join(ROOT, 'data', 'seed');
export const BUILD_DIR = path.join(ROOT, 'data', 'build');
export const VIEWER_PUBLIC = path.join(ROOT, 'viewer', 'public');

export function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function writeJson(file, data, pretty = false) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, pretty ? JSON.stringify(data, null, 2) : JSON.stringify(data));
}

export function writeEmbeddings(file, matrix, dim) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const flat = new Float32Array(matrix.length * dim);
  matrix.forEach((row, i) => flat.set(row, i * dim));
  fs.writeFileSync(file, Buffer.from(flat.buffer));
}

export function readEmbeddings(file, dim) {
  const buf = fs.readFileSync(file);
  const flat = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
  const n = flat.length / dim;
  const rows = [];
  for (let i = 0; i < n; i++) rows.push(flat.subarray(i * dim, (i + 1) * dim));
  return rows;
}

// Deterministic PRNG so UMAP layouts are reproducible across runs.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function dot(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

export function log(stage, msg) {
  console.log(`[${stage}] ${msg}`);
}
