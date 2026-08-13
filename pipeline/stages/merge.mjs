import fs from 'node:fs';
import path from 'node:path';
import { SEED_DIR, BUILD_DIR, readJson, writeJson, log } from '../lib/util.mjs';

const STATUSES = new Set(['active', 'acquired', 'public', 'dead']);
const HEADCOUNTS = new Set(['1-10', '11-50', '51-200', '201-1000', '1001-5000', '5000+']);
const SOURCES = new Set(['curated', 'yc', 'bigtech']);
const BATCH_RE = /^[WSXF]\d{2}$/;

const REQUIRED = ['id', 'name', 'tagline', 'description', 'industry', 'subIndustry', 'founded', 'status', 'url'];

function validate(c, file) {
  const problems = [];
  for (const k of REQUIRED) {
    if (c[k] === undefined || c[k] === null || c[k] === '') problems.push(`missing ${k}`);
  }
  if (typeof c.founded !== 'number' || c.founded < 1800 || c.founded > 2026) problems.push(`bad founded: ${c.founded}`);
  if (!STATUSES.has(c.status)) problems.push(`bad status: ${c.status}`);
  if (c.headcount && !HEADCOUNTS.has(c.headcount)) problems.push(`bad headcount: ${c.headcount}`);
  if (c.description && c.description.split(/[.!?]\s/).length < 2) problems.push('description too short');
  if (c.source && !SOURCES.has(c.source)) problems.push(`bad source: ${c.source}`);
  if (c.batch && !BATCH_RE.test(c.batch)) problems.push(`bad batch: ${c.batch}`);
  if (c.tags && (!Array.isArray(c.tags) || c.tags.some((t) => typeof t !== 'string' || !t))) problems.push('bad tags');
  if (problems.length) throw new Error(`${file} :: ${c.name || c.id || '?'} :: ${problems.join('; ')}`);
}

export async function run() {
  const files = fs.readdirSync(SEED_DIR).filter((f) => f.endsWith('.json'));
  if (!files.length) throw new Error(`No seed files in ${SEED_DIR}`);
  const byId = new Map();
  for (const f of files) {
    const arr = readJson(path.join(SEED_DIR, f));
    if (!Array.isArray(arr)) throw new Error(`${f} is not a JSON array`);
    for (const c of arr) {
      validate(c, f);
      c.id = c.id.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      if (byId.has(c.id)) {
        // First occurrence keeps all text fields; later duplicates only
        // contribute metadata (batch/tags/source) they carry.
        const first = byId.get(c.id);
        const gained = [];
        if (first.batch == null && c.batch != null) { first.batch = c.batch; gained.push('batch'); }
        if (first.tags == null && c.tags != null) { first.tags = c.tags; gained.push('tags'); }
        if (first.source == null && c.source != null) { first.source = c.source; gained.push('source'); }
        log('merge', gained.length
          ? `duplicate id "${c.id}" (in ${f}) — enriched first occurrence with ${gained.join('/')}`
          : `duplicate id "${c.id}" (in ${f}) — keeping first occurrence`);
        continue;
      }
      byId.set(c.id, c);
    }
  }
  const companies = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
  for (const c of companies) c.source ??= 'curated';
  writeJson(path.join(BUILD_DIR, 'companies.json'), companies, true);
  const industries = {};
  for (const c of companies) {
    (industries[c.industry] ??= new Set()).add(c.subIndustry);
  }
  log('merge', `${companies.length} companies from ${files.length} seed files`);
  const bySource = {};
  for (const c of companies) bySource[c.source] = (bySource[c.source] || 0) + 1;
  log('merge', `sources: ${Object.entries(bySource).map(([k, v]) => `${k}=${v}`).join(', ')}`);
  for (const [ind, subs] of Object.entries(industries)) log('merge', `  ${ind}: ${[...subs].join(', ')}`);
}
