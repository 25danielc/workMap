# Company Star Map

An interactive 3D **semantic galaxy of companies**. Every company is a glowing
star; distance between stars reflects how similar the companies' actual
products are, computed from text embeddings of rich descriptions. Companies
cluster into auto-discovered, auto-named **constellations** ("Launch Vehicles &
Spacecraft", "Payment Processing & Sellers", …) with nebula haze tinting each
niche's region of space.

```
npm install
npm run pipeline   # gather -> embed -> cluster -> label -> UMAP -> neighbors -> export
npm run dev        # open the galaxy at http://localhost:5173
```

`npm run build` produces a static site in `dist/` (host anywhere; it is a
single JSON + static assets).

## How it works

```
data/seed/*.json          ~256 hand-written company records (drop in your own)
        │  merge          validate + dedupe -> data/build/companies.json
        │  embed          name+tagline+description -> 384-dim embeddings
        │                 (Xenova/bge-small-en-v1.5 via transformers.js, local, no API key)
        │  cluster        agglomerative clustering (avg linkage, cosine) on FULL embeddings
        │  label          c-TF-IDF niche names; optional Claude naming (see below)
        │  umap           UMAP -> 3D, FIXED SEED (display only — never used for similarity)
        │  neighbors      top-10 nearest neighbors per company from FULL embeddings
        │  export         single galaxy.json -> viewer/public/
        ▼
viewer/  (Vite + Three.js) GPU point-cloud planetarium
```

**The similarity contract:** every similarity feature — "most similar
companies", compare-mode pairwise scores, shared neighbors — is computed from
the full high-dimensional embeddings (the viewer ships an int8-quantized copy).
The 3D layout is presentation only.

## Swapping in your own dataset

1. Drop one or more JSON files into `data/seed/`. Each is an array of records:

   ```json
   {
     "id": "stripe",
     "name": "Stripe",
     "tagline": "Payment processing APIs for internet businesses",
     "description": "3-5 concrete sentences on what they build, for whom, and how...",
     "industry": "Fintech",
     "subIndustry": "Payments",
     "founded": 2010,
     "status": "active",          // active | acquired | public | dead
     "url": "https://stripe.com",
     "location": "San Francisco, USA",   // optional
     "headcount": "5000+",                // optional: 1-10|11-50|51-200|201-1000|1001-5000|5000+
     "source": "yc",                      // optional: curated (default) | yc | bigtech — display group
     "batch": "S09",                      // optional: YC batch, [WSXF]YY (X = Spring)
     "tags": ["Payments", "SaaS"]         // optional: category tags (filterable in the viewer)
   }
   ```

   Duplicate ids across seed files keep the **first** file's record
   (alphabetical order) but absorb `batch`/`tags`/`source` from later
   duplicates — so a hand-written record wins the text while still gaining YC
   metadata from a fetched one.

   Any industry/sub-industry taxonomy works — the viewer builds its filter tree
   from whatever appears in the data. **Description quality is what drives the
   map**: write what the company actually builds, not marketing copy.

2. `npm run pipeline` — everything downstream regenerates. Stages are
   independently rerunnable (`npm run pipeline:cluster`, `pipeline:export`, …)
   and cache their outputs in `data/build/`.

3. `npm run dev` — no viewer changes needed, at 300 or 30,000 companies
   (rendering is a single instanced draw call; clustering is the slowest stage
   at high n).

### Pipeline knobs (env vars)

| Variable | Default | Effect |
|---|---|---|
| `EMBED_MODEL` | `Xenova/bge-small-en-v1.5` | any transformers.js feature-extraction model |
| `CLUSTER_COUNT` | `max(8, min(60, n/14))` | target constellation count |
| `CLUSTER_MIN_SIZE` | `4` | smaller clusters get folded into their nearest neighbor |
| `UMAP_SEED` | `42` | fixed layout seed — same data, same galaxy |
| `NEIGHBOR_COUNT` | `10` | top-N similar companies precomputed per company |
| `ANTHROPIC_API_KEY` | unset | if set, Claude names the constellations (better than the offline c-TF-IDF names); `LABEL_MODEL` overrides the model |

### Refreshing the YC roster

`npm run fetch:yc` regenerates `data/seed/yc-top.json` from the public
[yc-oss API](https://github.com/yc-oss/api) (updated daily): it ranks all YC
companies by top-company flag then team size, keeps the best `YC_TARGET`
(default 500), maps them into the seed schema (batch normalized to `W09`-style,
`founded` approximated by batch year, first description paragraph only), and
reports id collisions with existing seeds. Rerun `npm run pipeline` afterwards.

## The viewer

- **Search** (`/`) flies the camera to a star. **Click** a star to focus it:
  info panel, glow ring, and light-lines to its 10 most similar companies.
- **Shift-click** (or "Pin to compare") pins 2–3 companies: pairwise
  similarity and shared neighbors appear in the compare tray.
- **Click a constellation label** to focus that niche (everything else dims).
  `Esc` backs out, `R` / ⌂ resets the view.
- **Filters** compose with AND: industry → sub-industry checkboxes with live
  counts, founding-year range, status, free text. Filtered-out stars dim to
  faint embers so the galaxy keeps its shape (toggle to hide them fully).
- **Color by niche or by industry** — industry mode uses a fixed 8-slot
  categorical palette validated for color-vision deficiency (all-pairs
  Machado ΔE ≥ 14.8 against the space background).
- **The URL is the app state.** Filters, selection, pins, focused cluster,
  color mode and camera are serialized into the query string — copy the link
  (⧉) to share exactly what you see.
- Works on mobile: one finger orbits, two fingers zoom/pan; panels become
  bottom sheets.

## Key decisions (and why)

- **Local embeddings via transformers.js** (`bge-small-en-v1.5`): the pipeline
  runs offline with zero API keys and is fully reproducible; the model is
  strong enough that neighbor quality is excellent (Stripe → Checkout.com,
  Adyen, PayPal; SpaceX → Relativity, Rocket Lab). Swap models with one env var.
- **Taxonomy is excluded from the embedding text.** Similarity comes from what
  a company *builds* (name + tagline + description), so the map can disagree
  with the industry labels — which is exactly what makes it interesting
  (Chainalysis sits near payments infrastructure, not near consumer crypto).
- **Agglomerative clustering instead of HDBSCAN**: no native dependencies,
  deterministic, quality on par at this scale; tiny clusters are folded into
  their nearest neighbor instead of being labeled "noise", because an
  unlabeled star is a failure mode.
- **c-TF-IDF auto-labels with optional LLM polish**: offline names are good
  ("Drug Discovery & Cancer", "Launch Vehicles & Spacecraft"); setting
  `ANTHROPIC_API_KEY` upgrades them without changing anything else.
- **int8-quantized embeddings ship to the viewer** (~130 KB for 256 companies)
  so compare-mode similarity is exact embedding cosine, never 3D distance.
- **One draw call for all stars** (custom `THREE.Points` shader: per-star
  color/size/twinkle-phase/dim/boost attributes). Filtering writes attribute
  buffers, never rebuilds geometry — smooth at tens of thousands of stars.
- **Screen-space picking** instead of raycasting against point geometry:
  a projected-distance loop over the position buffer per pointer-move, which
  is exact for round sprites and trivially fast up to ~100k points.

## Layout

```
pipeline/            node pipeline (run.mjs + stages/)
data/seed/           input company records (edit these)
data/build/          stage outputs (regenerated; safe to delete)
viewer/              Vite + Three.js app
viewer/public/galaxy.json   the single file the viewer consumes
```
