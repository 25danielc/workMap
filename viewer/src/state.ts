import type { AppState, Company, Galaxy, Source, Status } from './types';
import { subKey } from './types';
import { ERA_IDS, eraOf } from './palette';

export type StateEvent = 'filters' | 'selection' | 'pins' | 'color' | 'camera' | 'focus';
type Listener = (ev: StateEvent) => void;

const ALL_STATUSES: Status[] = ['active', 'acquired', 'public', 'dead'];
export const ALL_SOURCES: Source[] = ['curated', 'yc', 'bigtech'];

export class Store {
  state: AppState;
  galaxy: Galaxy;
  yearLo: number;
  yearHi: number;
  allSubs: string[];
  allTags: Set<string>;
  private listeners: Listener[] = [];
  /** cached filter pass per company (independent of selection/focus) */
  passes: boolean[] = [];

  constructor(galaxy: Galaxy) {
    this.galaxy = galaxy;
    this.yearLo = Math.min(...galaxy.companies.map((c) => c.founded));
    this.yearHi = Math.max(...galaxy.companies.map((c) => c.founded));
    this.allSubs = Object.entries(galaxy.industries).flatMap(([ind, subs]) =>
      subs.map((s) => subKey(ind, s))
    );
    this.allTags = new Set(galaxy.companies.flatMap((c) => c.tags));
    this.state = {
      subs: new Set(this.allSubs),
      yearMin: this.yearLo,
      yearMax: this.yearHi,
      statuses: new Set(ALL_STATUSES),
      sources: new Set(ALL_SOURCES),
      eras: new Set(ERA_IDS),
      tags: new Set(),
      q: '',
      hideFiltered: false,
      colorBy: 'cluster',
      sizeByAge: true,
      selected: null,
      pinned: [],
      focusCluster: null,
      cam: null,
    };
    this.readUrl();
    this.recompute();
  }

  on(fn: Listener) { this.listeners.push(fn); }
  private emit(ev: StateEvent) { this.listeners.forEach((fn) => fn(ev)); }

  companyPasses(c: Company, ignore: 'none' | 'subs' | 'sources' | 'eras' | 'tags' = 'none'): boolean {
    const s = this.state;
    if (ignore !== 'subs' && !s.subs.has(subKey(c.industry, c.subIndustry))) return false;
    if (c.founded < s.yearMin || c.founded > s.yearMax) return false;
    if (!s.statuses.has(c.status)) return false;
    if (ignore !== 'sources' && !s.sources.has(c.source)) return false;
    if (ignore !== 'eras' && !s.eras.has(eraOf(c.batch))) return false;
    if (ignore !== 'tags' && s.tags.size && !c.tags.some((t) => s.tags.has(t))) return false;
    if (s.q) {
      const hay = `${c.name} ${c.tagline} ${c.description} ${c.tags.join(' ')} ${c.batch || ''}`.toLowerCase();
      for (const term of s.q.toLowerCase().split(/\s+/).filter(Boolean)) {
        if (!hay.includes(term)) return false;
      }
    }
    return true;
  }

  recompute() {
    this.passes = this.galaxy.companies.map((c) => this.companyPasses(c));
  }

  visibleCount(): number { return this.passes.filter(Boolean).length; }

  update(patch: Partial<AppState>, ev: StateEvent = 'filters') {
    Object.assign(this.state, patch);
    if (ev === 'filters') this.recompute();
    this.emit(ev);
    this.writeUrl();
  }

  select(id: string | null) {
    if (this.state.selected === id) return;
    this.state.selected = id;
    this.emit('selection');
    this.writeUrl();
  }

  togglePin(id: string) {
    const p = this.state.pinned;
    const i = p.indexOf(id);
    if (i >= 0) p.splice(i, 1);
    else {
      if (p.length >= 3) p.shift();
      p.push(id);
    }
    this.emit('pins');
    this.writeUrl();
  }

  setFocusCluster(id: number | null) {
    this.state.focusCluster = this.state.focusCluster === id ? null : id;
    this.emit('focus');
    this.writeUrl();
  }

  setCam(cam: number[]) {
    this.state.cam = cam.map((v) => Math.round(v * 10) / 10);
    this.writeUrlDebounced();
  }

  // ---- URL serialization: every view is a shareable link ----
  private urlTimer: number | undefined;
  private writeUrlDebounced() {
    clearTimeout(this.urlTimer);
    this.urlTimer = window.setTimeout(() => this.writeUrl(), 250);
  }

  writeUrl() {
    const s = this.state;
    const p = new URLSearchParams();
    // industries: omit when everything selected; bare industry when fully
    // selected; "Industry:Sub~Sub" when partial
    if (s.subs.size !== this.allSubs.length) {
      const parts: string[] = [];
      for (const [ind, subs] of Object.entries(this.galaxy.industries)) {
        const sel = subs.filter((x) => s.subs.has(subKey(ind, x)));
        if (sel.length === 0) continue;
        parts.push(sel.length === subs.length ? ind : `${ind}:${sel.join('~')}`);
      }
      p.set('ind', parts.join(','));
    }
    if (s.yearMin !== this.yearLo || s.yearMax !== this.yearHi) p.set('yr', `${s.yearMin}-${s.yearMax}`);
    if (s.statuses.size !== ALL_STATUSES.length) p.set('st', [...s.statuses].join(','));
    if (s.sources.size !== ALL_SOURCES.length) p.set('src', [...s.sources].join(','));
    if (s.eras.size !== ERA_IDS.length) p.set('era', [...s.eras].join(','));
    if (s.tags.size) p.set('tag', [...s.tags].join('~')); // tags contain spaces/commas
    if (s.q) p.set('q', s.q);
    if (s.hideFiltered) p.set('hf', '1');
    if (s.colorBy !== 'cluster') p.set('color', s.colorBy);
    if (!s.sizeByAge) p.set('sz', '0');
    if (s.selected) p.set('sel', s.selected);
    if (s.pinned.length) p.set('pin', s.pinned.join('.'));
    if (s.focusCluster !== null) p.set('cl', String(s.focusCluster));
    if (s.cam) p.set('cam', s.cam.join(','));
    const qs = p.toString();
    history.replaceState(null, '', qs ? `?${qs}` : location.pathname);
  }

  private readUrl() {
    const p = new URLSearchParams(location.search);
    const s = this.state;
    const ind = p.get('ind');
    if (ind !== null) {
      s.subs = new Set();
      for (const part of ind.split(',').filter(Boolean)) {
        const ci = part.indexOf(':');
        if (ci < 0) {
          (this.galaxy.industries[part] || []).forEach((x) => s.subs.add(subKey(part, x)));
        } else {
          const industry = part.slice(0, ci);
          for (const sub of part.slice(ci + 1).split('~')) {
            if ((this.galaxy.industries[industry] || []).includes(sub)) s.subs.add(subKey(industry, sub));
          }
        }
      }
    }
    const yr = p.get('yr')?.match(/^(\d{4})-(\d{4})$/);
    if (yr) {
      s.yearMin = Math.max(this.yearLo, +yr[1]);
      s.yearMax = Math.min(this.yearHi, +yr[2]);
    }
    const st = p.get('st');
    if (st) {
      const set = new Set(st.split(',').filter((x): x is Status => (ALL_STATUSES as string[]).includes(x)));
      if (set.size) s.statuses = set;
    }
    const src = p.get('src');
    if (src) {
      const set = new Set(src.split(',').filter((x): x is Source => (ALL_SOURCES as string[]).includes(x)));
      if (set.size) s.sources = set;
    }
    const era = p.get('era');
    if (era) {
      const set = new Set(era.split(',').filter((x) => ERA_IDS.includes(x)));
      if (set.size) s.eras = set;
    }
    const tag = p.get('tag');
    if (tag) s.tags = new Set(tag.split('~').filter((t) => this.allTags.has(t)));
    s.q = p.get('q') || '';
    s.hideFiltered = p.get('hf') === '1';
    const color = p.get('color');
    if (color === 'industry' || color === 'era') s.colorBy = color;
    if (p.get('sz') === '0') s.sizeByAge = false;
    const sel = p.get('sel');
    if (sel && this.galaxy.companies.some((c) => c.id === sel)) s.selected = sel;
    const pin = p.get('pin');
    if (pin) s.pinned = pin.split('.').filter((id) => this.galaxy.companies.some((c) => c.id === id)).slice(0, 3);
    const cl = p.get('cl');
    if (cl !== null && +cl >= 0 && +cl < this.galaxy.clusters.length) s.focusCluster = +cl;
    const cam = p.get('cam')?.split(',').map(Number);
    if (cam && cam.length === 6 && cam.every((v) => isFinite(v))) s.cam = cam;
  }
}
