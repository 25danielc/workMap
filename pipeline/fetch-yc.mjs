// One-time generator: pulls YC company data from the yc-oss mirror and writes
// data/seed/yc-top.json in the seed schema. Not a pipeline stage — run via
// `npm run fetch:yc` whenever the roster should be refreshed, then rerun the
// pipeline. YC_TARGET env controls how many companies to keep (default 500).
import fs from 'node:fs';
import path from 'node:path';
import { SEED_DIR, readJson, writeJson, log } from './lib/util.mjs';

const API = 'https://yc-oss.github.io/api/companies';
const TARGET = Number(process.env.YC_TARGET) || 500;

// YC's taxonomy matches the seed taxonomy except for the ampersand.
const INDUSTRY_MAP = {
  'B2B': 'B2B',
  'Consumer': 'Consumer',
  'Fintech': 'Fintech',
  'Education': 'Education',
  'Healthcare': 'Healthcare',
  'Industrials': 'Industrials',
  'Government': 'Government',
  'Real Estate and Construction': 'Real Estate & Construction',
};

const STATUS_MAP = { Active: 'active', Acquired: 'acquired', Public: 'public', Inactive: 'dead' };

const SEASON_CODE = { Winter: 'W', Spring: 'X', Summer: 'S', Fall: 'F' };

// YC slugs that collide with UNRELATED curated companies (same id, different
// company) — remap so they land as their own star instead of enriching the
// wrong record. yc "bird" is MessageBird (rebranded Bird), not Bird scooters.
const ID_REMAP = { bird: 'bird-messagebird' };

function normalizeBatch(batch) {
  const m = /^(Winter|Spring|Summer|Fall)\s+(\d{4})$/.exec(batch || '');
  if (!m) return null;
  return { code: SEASON_CODE[m[1]] + m[2].slice(2), year: Number(m[2]) };
}

function sentences(text) {
  return text.split(/(?<=[.!?])\s+/).filter(Boolean);
}

// First paragraph only — later paragraphs are usually hiring/marketing fluff
// that would pollute the embedding. Ensure 2–5 sentences.
function cleanDescription(longDesc, oneLiner) {
  const para = (longDesc || '').split(/\r?\n\s*\r?\n/)[0].replace(/\s+/g, ' ').trim();
  let sents = sentences(para);
  if (sents.length < 2 && oneLiner) {
    const liner = oneLiner.trim();
    if (liner) sents = [...sents, liner];
  }
  if (sents.length < 2) return null;
  // Merge validation splits on punctuation+space, so every sentence must end
  // with terminal punctuation or adjacent fragments count as one.
  const out = sents.slice(0, 5).map((s) => (/[.!?]$/.test(s) ? s : `${s}.`)).join(' ');
  return out.split(/[.!?]\s/).length >= 2 ? out : null;
}

function headcountBucket(teamSize) {
  if (teamSize == null || !(teamSize > 0)) return null;
  if (teamSize <= 10) return '1-10';
  if (teamSize <= 50) return '11-50';
  if (teamSize <= 200) return '51-200';
  if (teamSize <= 1000) return '201-1000';
  if (teamSize <= 5000) return '1001-5000';
  return '5000+';
}

function transform(rec, skips) {
  const skip = (reason) => { skips[reason] = (skips[reason] || 0) + 1; return null; };
  if (rec.nonprofit) return skip('nonprofit');
  if (!rec.website) return skip('no website');
  const batch = normalizeBatch(rec.batch);
  if (!batch) return skip(`bad batch`);
  const industry = INDUSTRY_MAP[rec.industry];
  if (!industry) return skip(`industry ${rec.industry || '(none)'}`);
  const status = STATUS_MAP[rec.status];
  if (!status) return skip(`status ${rec.status}`);
  const description = cleanDescription(rec.long_description, rec.one_liner);
  if (!description) return skip('description too short');
  const tagline = (rec.one_liner || '').trim() || sentences(description)[0];

  let subIndustry = (rec.subindustry || '').replace(/^.*->\s*/, '').trim();
  if (!subIndustry || subIndustry === 'Unspecified') subIndustry = 'General';

  const out = {
    id: ID_REMAP[rec.slug] || rec.slug,
    name: rec.name,
    tagline,
    description,
    industry,
    subIndustry,
    founded: batch.year, // yc-oss has no founding year; batch year is the closest proxy
    status,
    url: rec.website,
    batch: batch.code,
    tags: (rec.tags || []).slice(0, 8),
    source: 'yc',
  };
  const location = (rec.all_locations || '').split(';')[0].trim();
  if (location) out.location = location;
  const headcount = headcountBucket(rec.team_size);
  if (headcount) out.headcount = headcount;
  return out;
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return res.json();
}

const [top, all] = await Promise.all([fetchJson(`${API}/top.json`), fetchJson(`${API}/all.json`)]);
log('fetch-yc', `fetched top=${top.length} all=${all.length}`);

const topSlugs = new Set(top.map((c) => c.slug));
// Rank: YC's own top-companies list first, then everything else by team size.
const ranked = [...all].sort((a, b) => {
  const at = topSlugs.has(a.slug) || a.top_company ? 1 : 0;
  const bt = topSlugs.has(b.slug) || b.top_company ? 1 : 0;
  if (at !== bt) return bt - at;
  return (b.team_size || 0) - (a.team_size || 0);
});

const skips = {};
const seen = new Set();
const out = [];
for (const rec of ranked) {
  if (out.length >= TARGET) break;
  if (seen.has(rec.slug)) continue;
  seen.add(rec.slug);
  const t = transform(rec, skips);
  if (t) out.push(t);
}

// Report collisions with existing seed files — these are intentional: merge
// keeps the curated text and absorbs batch/tags/source from these records.
const existingIds = new Set();
for (const f of fs.readdirSync(SEED_DIR).filter((f) => f.endsWith('.json') && f !== 'yc-top.json')) {
  for (const c of readJson(path.join(SEED_DIR, f))) {
    existingIds.add(c.id.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''));
  }
}
const collisions = out.filter((c) => existingIds.has(c.id)).map((c) => c.id);

writeJson(path.join(SEED_DIR, 'yc-top.json'), out, true);
log('fetch-yc', `wrote ${out.length} companies to data/seed/yc-top.json`);
log('fetch-yc', `skipped: ${Object.entries(skips).map(([k, v]) => `${k}=${v}`).join(', ') || 'none'}`);
log('fetch-yc', `${collisions.length} ids collide with existing seeds (merge will enrich): ${collisions.join(', ')}`);
