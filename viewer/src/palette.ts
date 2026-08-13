// Colors follow the dataviz method: the 8 industries take a validated 8-slot
// categorical palette in FIXED order (all-pairs CVD dE >= 14.8 on the space
// surface #0a0e1a — verified with the palette validator). Cluster hues are
// golden-angle spaced; their identity channel is the constellation labels,
// not color alone.
export const INDUSTRY_ORDER = [
  'B2B',
  'Fintech',
  'Consumer',
  'Healthcare',
  'Education',
  'Government',
  'Industrials',
  'Real Estate & Construction',
];

export const INDUSTRY_COLORS: Record<string, string> = {
  'B2B': '#4576b4',
  'Fintech': '#33a182',
  'Consumer': '#b48f3c',
  'Healthcare': '#679c5b',
  'Education': '#9d6fe3',
  'Government': '#b63132',
  'Industrials': '#ab3276',
  'Real Estate & Construction': '#b15900',
};

// Status is a reserved scale (never reused for series) and is always shown
// as dot + word, never color alone.
export const STATUS_COLORS: Record<string, string> = {
  active: '#0ca30c',
  public: '#6da7ec',
  acquired: '#fab219',
  dead: '#d03b3b',
};

export const SOURCE_LABELS: Record<string, string> = {
  curated: 'Curated',
  yc: 'Y Combinator',
  bigtech: 'Big Tech',
};

// YC batch year is ordinal, so eras take a sequential ramp (dark blue = oldest
// to bright gold = newest) rather than a categorical palette; non-YC stars
// stay a dim neutral so the ramp reads against them.
export const ERAS = [
  { id: 'e1', label: '2005–2012', lo: 2005, hi: 2012 },
  { id: 'e2', label: '2013–2016', lo: 2013, hi: 2016 },
  { id: 'e3', label: '2017–2020', lo: 2017, hi: 2020 },
  { id: 'e4', label: '2021–2023', lo: 2021, hi: 2023 },
  { id: 'e5', label: '2024–2026', lo: 2024, hi: 2026 },
];
export const NON_YC = 'nonyc';
export const ERA_IDS = [...ERAS.map((e) => e.id), NON_YC];

export const ERA_COLORS: Record<string, string> = {
  e1: '#3d5db4',
  e2: '#2f86c2',
  e3: '#2bab9d',
  e4: '#8fbe50',
  e5: '#f0c649',
  [NON_YC]: '#5a6478',
};

/** Era bucket for a normalized batch string ("W09", "S21", ...), or 'nonyc'. */
export function eraOf(batch: string | null): string {
  if (!batch) return NON_YC;
  const year = 2000 + Number(batch.slice(1));
  const era = ERAS.find((e) => year >= e.lo && year <= e.hi);
  return era ? era.id : NON_YC;
}

// --- OKLCH -> sRGB (for generated cluster hues) ---
function oklchToRgb(L: number, C: number, hDeg: number): [number, number, number] | null {
  const h = (hDeg * Math.PI) / 180;
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l_ = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const r = 4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_;
  const g = -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_;
  const bl = -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_;
  if ([r, g, bl].some((v) => v < -0.005 || v > 1.005)) return null;
  const toS = (c: number) => {
    c = Math.max(0, Math.min(1, c));
    return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
  };
  return [toS(r), toS(g), toS(bl)];
}

/** Luminous, evenly-spread hues for N clusters (stable for a given N). */
export function clusterColor(i: number): [number, number, number] {
  const hue = (i * 137.508 + 210) % 360;
  for (let c = 0.14; c >= 0.04; c -= 0.02) {
    const rgb = oklchToRgb(0.72, c, hue);
    if (rgb) return rgb;
  }
  return [0.8, 0.8, 0.85];
}

export function clusterColorCss(i: number): string {
  const [r, g, b] = clusterColor(i);
  const h = (v: number) => Math.round(v * 255).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
