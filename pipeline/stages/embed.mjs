import path from 'node:path';
import { BUILD_DIR, readJson, writeJson, writeEmbeddings, log } from '../lib/util.mjs';

// Companies are embedded from name + tagline + description ONLY.
// Industry/sub-industry labels are deliberately excluded so similarity reflects
// what a company builds, not which taxonomy bucket a human put it in.
export function embeddingText(c) {
  return `${c.name}. ${c.tagline}. ${c.description}`;
}

export const MODEL = process.env.EMBED_MODEL || 'Xenova/bge-small-en-v1.5';

export async function run() {
  const companies = readJson(path.join(BUILD_DIR, 'companies.json'));
  const { pipeline } = await import('@huggingface/transformers');
  log('embed', `loading model ${MODEL} (downloads on first run)...`);
  const extractor = await pipeline('feature-extraction', MODEL, { dtype: 'fp32' });

  const texts = companies.map(embeddingText);
  const vectors = [];
  const BATCH = 16;
  for (let i = 0; i < texts.length; i += BATCH) {
    const batch = texts.slice(i, i + BATCH);
    const out = await extractor(batch, { pooling: 'mean', normalize: true });
    const [rows, dim] = [out.dims[0], out.dims[1]];
    for (let r = 0; r < rows; r++) {
      vectors.push(Array.from(out.data.slice(r * dim, (r + 1) * dim)));
    }
    log('embed', `${Math.min(i + BATCH, texts.length)}/${texts.length}`);
  }

  const dim = vectors[0].length;
  writeEmbeddings(path.join(BUILD_DIR, 'embeddings.bin'), vectors, dim);
  writeJson(path.join(BUILD_DIR, 'embeddings.meta.json'), {
    model: MODEL,
    dim,
    count: vectors.length,
    ids: companies.map((c) => c.id),
  }, true);
  log('embed', `wrote ${vectors.length} x ${dim} embeddings`);
}
