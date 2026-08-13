import path from 'node:path';
import { BUILD_DIR, readJson, writeJson, log } from '../lib/util.mjs';

// Auto-name each cluster. Default path is offline c-TF-IDF (BERTopic-style):
// terms that are frequent inside a cluster but rare across clusters become the
// label. If ANTHROPIC_API_KEY is set, Claude turns those terms + sample
// companies into a cleaner 2-4 word niche name.

const STOP = new Set(`a an and are as at be by for from has have in is it its of on or that the to was were will with
this those these they them their there then than but not no nor so if via own per off out up down over under more most
where when what which who how while into after before every without including being been get gets take takes run runs
rather instead around directly early later including something anything everything way ways time times day days year years
company companies platform platforms software service services product products tool tools app apps solution solutions
build builds building built provide provides providing offering offers offer sell sells selling operate operates
user users customer customers business businesses team teams work works help helps helping enable enables enabling
allow allows allowing make makes making use uses used using founded based startup startups technology tech world
million billion new one two also can could like well known large small its within across through both each other
system systems api web online digital data manage manages management managing`.split(/\s+/));

function tokenize(text) {
  return text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/)
    .filter((t) => t.length > 2 && !STOP.has(t) && !/^\d+$/.test(t));
}

function topTerms(clusterDocs) {
  const k = clusterDocs.length;
  // term -> per-cluster counts (unigrams + bigrams)
  const tf = clusterDocs.map(() => new Map());
  const df = new Map();
  clusterDocs.forEach((doc, ci) => {
    const toks = tokenize(doc);
    const grams = [...toks];
    for (let i = 0; i < toks.length - 1; i++) grams.push(`${toks[i]} ${toks[i + 1]}`);
    const seen = new Set();
    for (const g of grams) {
      tf[ci].set(g, (tf[ci].get(g) || 0) + 1);
      if (!seen.has(g)) { df.set(g, (df.get(g) || 0) + 1); seen.add(g); }
    }
  });
  return tf.map((counts, ci) => {
    const total = [...counts.values()].reduce((a, b) => a + b, 0) || 1;
    const scored = [...counts.entries()].map(([t, c]) => {
      const idf = Math.log(1 + k / (df.get(t) || 1));
      const isBigram = t.includes(' ');
      return [t, (c / total) * idf * (isBigram ? 1.6 : 1)];
    });
    scored.sort((a, b) => b[1] - a[1]);
    return scored.slice(0, 12).map(([t]) => t);
  });
}

function titleCase(s) {
  const KEEP = new Set(['ai', 'api', 'apis', 'saas', 'hr', 'crm', 'erp', 'iot', 'ev', 'evs', 'b2b', 'sdk', 'ml', 'devops', 'gps', 'dna', 'rna', 'llm', 'llms', 'nft', 'nfts', 'defi', 'k-12', '3d']);
  return s.split(' ').map((w) => (KEEP.has(w) ? w.toUpperCase().replace('K-12', 'K-12') : w[0].toUpperCase() + w.slice(1))).join(' ');
}

function offlineName(terms) {
  // Prefer a strong bigram, then add a distinct unigram not already covered.
  const bigram = terms.find((t) => t.includes(' '));
  const parts = [];
  if (bigram) parts.push(bigram);
  for (const t of terms) {
    if (t.includes(' ')) continue;
    if (parts.some((p) => p.includes(t) || t.includes(p.split(' ')[0]))) continue;
    parts.push(t);
    if (parts.length >= 2) break;
  }
  if (!parts.length) parts.push(terms[0] || 'misc');
  return titleCase(parts.slice(0, 2).join(' & '));
}

async function claudeNames(clusters) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return null;
  log('label', 'ANTHROPIC_API_KEY found — asking Claude for cluster names');
  const prompt = `You are naming clusters of semantically similar companies for a star-map visualization.
For each cluster below, produce a short, specific niche name (2-4 words, Title Case, no trailing period). Names must be distinct from each other and describe what the companies build (e.g. "Card Issuing & Payments", "Developer CI/CD Tools"), not generic ("Tech Companies").
Respond with ONLY a JSON array of strings, one per cluster, in order.

${clusters.map((c, i) => `Cluster ${i} — top terms: ${c.terms.slice(0, 8).join(', ')}; sample companies: ${c.samples.join('; ')}`).join('\n')}`;
  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: process.env.LABEL_MODEL || 'claude-haiku-4-5-20251001',
        max_tokens: 4000,
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    if (!res.ok) throw new Error(`API ${res.status}: ${await res.text()}`);
    const data = await res.json();
    const text = data.content[0].text.trim().replace(/^```json?\s*|\s*```$/g, '');
    const names = JSON.parse(text);
    if (!Array.isArray(names) || names.length !== clusters.length) throw new Error('bad response shape');
    return names;
  } catch (e) {
    log('label', `Claude naming failed (${e.message}) — falling back to c-TF-IDF names`);
    return null;
  }
}

export async function run() {
  const companies = readJson(path.join(BUILD_DIR, 'companies.json'));
  const { k, assignment } = readJson(path.join(BUILD_DIR, 'clusters.json'));

  const docs = Array.from({ length: k }, () => []);
  const names = Array.from({ length: k }, () => []);
  assignment.forEach((ci, idx) => {
    docs[ci].push(`${companies[idx].tagline}. ${companies[idx].description}`);
    names[ci].push(`${companies[idx].name} (${companies[idx].tagline})`);
  });
  const terms = topTerms(docs.map((d) => d.join(' ')));

  const clusterInfo = terms.map((t, i) => ({ terms: t, samples: names[i].slice(0, 8) }));
  const llm = await claudeNames(clusterInfo);
  const labels = terms.map((t, i) => (llm ? llm[i] : offlineName(t)));

  // De-duplicate identical labels.
  const seen = new Map();
  labels.forEach((l, i) => {
    const count = seen.get(l) || 0;
    seen.set(l, count + 1);
    if (count > 0) labels[i] = `${l} ${'I'.repeat(count + 1)}`;
  });

  writeJson(path.join(BUILD_DIR, 'labels.json'), { labels, topTerms: terms }, true);
  labels.forEach((l, i) => log('label', `cluster ${i} (${docs[i].length}): ${l}`));
}
