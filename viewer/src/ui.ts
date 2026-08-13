import type { GalaxyData } from './data';
import { sharedNeighbors } from './data';
import type { Store } from './state';
import type { Company, Source, Status } from './types';
import { subKey } from './types';
import { ALL_SOURCES } from './state';
import { ERAS, ERA_COLORS, ERA_IDS, NON_YC, SOURCE_LABELS, INDUSTRY_ORDER, INDUSTRY_COLORS, STATUS_COLORS, clusterColorCss, eraOf } from './palette';

type Attrs = Record<string, string | ((e: Event) => void)>;
function h(tag: string, attrs: Attrs = {}, ...children: (Node | string | null)[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (typeof v === 'function') el.addEventListener(k, v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v);
  }
  for (const c of children) if (c != null) el.append(c);
  return el;
}

export interface UIActions {
  flyToCompany(index: number): void;
  flyToCluster(clusterId: number): void;
  resetView(): void;
}

const STATUS_LABELS: Record<Status, string> = { active: 'Active', acquired: 'Acquired', public: 'Public', dead: 'Dead' };

export class UI {
  private store: Store;
  private data: GalaxyData;
  private act: UIActions;
  private root: HTMLElement;

  private filterPanel!: HTMLElement;
  private infoPanel!: HTMLElement;
  private compareTray!: HTMLElement;
  private legend!: HTMLElement;
  private tooltip!: HTMLElement;
  private searchResults!: HTMLElement;
  private searchInput!: HTMLInputElement;
  private countChip!: HTMLElement;
  private toggleChip!: HTMLElement;
  private qChip!: HTMLElement;
  private fpContent!: HTMLElement;
  private searchSel = -1;
  private topTags: string[] = [];
  private openSections = new Set<string>(['Industry']);
  private descOpen = false;
  private nbOpen = false;
  private lastInfoId: string | null = null;

  constructor(root: HTMLElement, store: Store, data: GalaxyData, act: UIActions) {
    this.root = root;
    this.store = store;
    this.data = data;
    this.act = act;
    const tagFreq = new Map<string, number>();
    for (const c of data.galaxy.companies) for (const t of c.tags) tagFreq.set(t, (tagFreq.get(t) || 0) + 1);
    this.topTags = [...tagFreq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([t]) => t);
    this.build();
    store.on((ev) => {
      if (ev === 'filters' || ev === 'color' || ev === 'focus') { this.refreshFilters(); this.refreshLegend(); }
      if (ev === 'selection' || ev === 'filters') this.refreshInfo();
      if (ev === 'pins') this.refreshCompare();
    });
    this.refreshFilters();
    this.refreshLegend();
    this.refreshInfo();
    this.refreshCompare();
  }

  // ------------------------------------------------------------- scaffolding
  private build() {
    const g = this.data.galaxy;
    this.tooltip = h('div', { class: 'tooltip hidden' });

    this.searchInput = h('input', {
      class: 'search-input', type: 'search', placeholder: 'Search…  /',
      input: () => this.runSearch(),
      keydown: (e) => this.searchKeys(e as KeyboardEvent),
      blur: () => setTimeout(() => this.searchResults.classList.add('hidden'), 150),
    }) as HTMLInputElement;
    this.searchResults = h('div', { class: 'search-results hidden' });
    const search = h('div', { class: 'search glass' }, this.searchInput, this.searchResults);
    this.qChip = h('div', { class: 'q-chip glass hidden' });

    this.filterPanel = h('aside', { class: 'filter-panel glass' });
    this.countChip = h('span', { class: 'count-chip' }, '');
    this.fpContent = h('div', { class: 'fp-content' });
    this.filterPanel.append(
      h('div', { class: 'fp-header' },
        h('h1', {}, 'Company Star Map'),
        this.countChip,
        h('button', { class: 'close-btn', click: () => this.filterPanel.classList.remove('open') }, '×'),
      ),
      this.fpContent,
    );
    this.infoPanel = h('aside', { class: 'info-panel glass hidden' });
    this.compareTray = h('div', { class: 'compare-tray glass hidden' });
    this.legend = h('div', { class: 'legend glass' });

    const toolbar = h('div', { class: 'toolbar' },
      this.iconBtn('⌂', 'Reset view (R)', () => this.act.resetView()),
      this.iconBtn('⧉', 'Copy shareable link', (btn) => {
        navigator.clipboard.writeText(location.href).then(() => {
          btn.textContent = '✓';
          setTimeout(() => (btn.textContent = '⧉'), 1200);
        });
      }),
      this.iconBtn('?', 'Help', () => this.toggleHelp()),
    );

    this.toggleChip = h('span', { class: 'count-chip hidden' });
    const filtersToggle = h('button', {
      class: 'filters-toggle glass', click: () => this.filterPanel.classList.toggle('open'),
    }, '☰ Filters', this.toggleChip);

    this.root.append(search, this.qChip, this.filterPanel, this.infoPanel, this.compareTray, this.legend, toolbar, filtersToggle, this.tooltip, this.buildHelp());

    document.addEventListener('keydown', (e) => {
      if (e.key === '/' && document.activeElement !== this.searchInput) { e.preventDefault(); this.searchInput.focus(); }
      if (e.key === 'Escape') {
        if (!this.searchResults.classList.contains('hidden')) this.searchResults.classList.add('hidden');
        else if (this.filterPanel.classList.contains('open')) this.filterPanel.classList.remove('open');
        else if (this.store.state.selected) this.store.select(null);
        else if (this.store.state.focusCluster !== null) this.store.setFocusCluster(this.store.state.focusCluster);
      }
      if ((e.key === 'r' || e.key === 'R') && document.activeElement?.tagName !== 'INPUT') this.act.resetView();
    });
    void g;
  }

  private iconBtn(label: string, title: string, onClick: (btn: HTMLElement) => void): HTMLElement {
    const b = h('button', { class: 'icon-btn glass', title, click: () => onClick(b) }, label);
    return b;
  }

  private buildHelp(): HTMLElement {
    return h('div', { class: 'help-modal hidden', click: (e) => { if (e.target === e.currentTarget) this.toggleHelp(); } },
      h('div', { class: 'help-card glass' },
        h('h2', {}, 'Company Star Map'),
        h('p', {}, 'Every star is a company. Distance = semantic similarity of what they build, from text embeddings. Constellations are auto-discovered niches.'),
        h('ul', {},
          h('li', {}, 'Drag to orbit · scroll / pinch to zoom · right-drag / two-finger drag to pan'),
          h('li', {}, 'Click a star to focus it and see its most similar companies'),
          h('li', {}, 'Shift-click stars (or use “Pin to compare”) to compare 2–3 companies'),
          h('li', {}, 'Click a constellation label to focus that niche; Esc to back out'),
          h('li', {}, 'Similarity scores come from full embeddings, not 3D distance'),
          h('li', {}, 'The URL always encodes your filters, selection and camera — share it as-is'),
        ),
        h('button', { class: 'btn', click: () => this.toggleHelp() }, 'Close'),
        h('p', { class: 'help-foot' },
          `${this.data.galaxy.meta.companyCount} companies · ${this.data.galaxy.meta.clusterCount} niches · ${this.data.galaxy.meta.embeddingModel.split('/').pop()}`),
      ),
    );
  }
  private toggleHelp() { this.root.querySelector('.help-modal')!.classList.toggle('hidden'); }

  // ------------------------------------------------------------------ search
  private runSearch() {
    const q = this.searchInput.value.trim().toLowerCase();
    this.searchSel = -1;
    if (!q) { this.searchResults.classList.add('hidden'); return; }
    const cs = this.data.galaxy.companies;
    const starts: number[] = [], contains: number[] = [], desc: number[] = [];
    cs.forEach((c, i) => {
      const name = c.name.toLowerCase();
      if (name.startsWith(q)) starts.push(i);
      else if (name.includes(q)) contains.push(i);
      else if (`${c.tagline} ${c.description} ${c.tags.join(' ')} ${c.batch || ''}`.toLowerCase().includes(q)) desc.push(i);
    });
    const hits = [...starts, ...contains, ...desc].slice(0, 10);
    const rawQ = this.searchInput.value.trim();
    this.searchResults.replaceChildren(
      ...hits.map((i, k) =>
        h('div', {
          class: 'search-hit', 'data-k': String(k),
          mousedown: () => this.chooseSearch(i),
        },
          h('span', { class: 'hit-name' }, cs[i].name),
          h('span', { class: 'hit-tag' }, cs[i].tagline),
        ),
      ),
      // footer action: apply the query as a map-wide filter instead of jumping to one hit
      h('div', {
        class: 'search-hit search-filter-row',
        mousedown: () => {
          this.store.update({ q: rawQ });
          this.searchResults.classList.add('hidden');
          this.searchInput.value = '';
          this.searchInput.blur();
        },
      }, h('span', { class: 'hit-name' }, `Filter map to “${rawQ}”`)),
    );
    this.searchResults.classList.remove('hidden');
    (this.searchResults as HTMLElement).dataset.hits = JSON.stringify(hits);
  }

  private searchKeys(e: KeyboardEvent) {
    const hits: number[] = JSON.parse(this.searchResults.dataset.hits || '[]');
    if (!hits.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      this.searchSel = (this.searchSel + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length;
      this.searchResults.querySelectorAll('.search-hit').forEach((el, k) =>
        el.classList.toggle('active', k === this.searchSel));
    } else if (e.key === 'Enter') {
      this.chooseSearch(hits[this.searchSel >= 0 ? this.searchSel : 0]);
    }
  }

  private chooseSearch(index: number) {
    this.searchResults.classList.add('hidden');
    this.searchInput.blur();
    this.store.select(this.data.galaxy.companies[index].id);
    this.act.flyToCompany(index);
  }

  // ----------------------------------------------------------- filter panel
  private refreshFilters() {
    const g = this.data.galaxy;
    const s = this.store.state;

    // facet counts: all filters except industry selection
    const counts = new Map<string, number>();
    g.companies.forEach((c) => {
      if (!this.store.companyPasses(c, 'subs')) return;
      const k = subKey(c.industry, c.subIndustry);
      counts.set(k, (counts.get(k) || 0) + 1);
    });

    this.countChip.textContent = `${this.store.visibleCount()} / ${g.companies.length}`;

    // color mode
    const colorSeg = h('div', { class: 'seg' },
      h('button', { class: `seg-btn ${s.colorBy === 'cluster' ? 'on' : ''}`, click: () => this.store.update({ colorBy: 'cluster' }, 'color') }, 'Niche'),
      h('button', { class: `seg-btn ${s.colorBy === 'industry' ? 'on' : ''}`, click: () => this.store.update({ colorBy: 'industry' }, 'color') }, 'Industry'),
      h('button', { class: `seg-btn ${s.colorBy === 'era' ? 'on' : ''}`, click: () => this.store.update({ colorBy: 'era' }, 'color') }, 'Era'),
    );

    // source chips (facet counts ignore the source filter itself)
    const sourceCounts = new Map<Source, number>();
    g.companies.forEach((c) => {
      if (this.store.companyPasses(c, 'sources')) sourceCounts.set(c.source, (sourceCounts.get(c.source) || 0) + 1);
    });
    const sources = h('div', { class: 'status-chips' }, ...ALL_SOURCES.map((src) => {
      const on = s.sources.has(src);
      return h('button', {
        class: `chip ${on ? 'on' : ''}`,
        click: () => {
          if (on) s.sources.delete(src); else s.sources.add(src);
          this.store.update({}, 'filters');
        },
      }, SOURCE_LABELS[src], h('span', { class: 'cnt' }, String(sourceCounts.get(src) || 0)));
    }));

    // YC era chips
    const eraCounts = new Map<string, number>();
    g.companies.forEach((c) => {
      if (this.store.companyPasses(c, 'eras')) {
        const e = eraOf(c.batch);
        eraCounts.set(e, (eraCounts.get(e) || 0) + 1);
      }
    });
    const eraDefs = [...ERAS.map((e) => ({ id: e.id, label: e.label })), { id: NON_YC, label: 'Not YC' }];
    const eras = h('div', { class: 'status-chips' }, ...eraDefs.map(({ id, label }) => {
      const on = s.eras.has(id);
      return h('button', {
        class: `chip ${on ? 'on' : ''}`,
        click: () => {
          if (on) s.eras.delete(id); else s.eras.add(id);
          this.store.update({}, 'filters');
        },
      }, h('span', { class: 'dot', style: `background:${ERA_COLORS[id]}` }), label, h('span', { class: 'cnt' }, String(eraCounts.get(id) || 0)));
    }));

    // tag chips (top tags by frequency; empty selection = no tag filter)
    const tagCounts = new Map<string, number>();
    g.companies.forEach((c) => {
      if (!this.store.companyPasses(c, 'tags')) return;
      for (const t of c.tags) tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
    });
    const tags = h('div', { class: 'status-chips' }, ...this.topTags.map((t) => {
      const on = s.tags.has(t);
      return h('button', {
        class: `chip ${on ? 'on' : ''}`,
        click: () => {
          if (on) s.tags.delete(t); else s.tags.add(t);
          this.store.update({}, 'filters');
        },
      }, t, h('span', { class: 'cnt' }, String(tagCounts.get(t) || 0)));
    }));
    const tagClear = s.tags.size
      ? h('button', { class: 'btn small', click: () => { s.tags = new Set(); this.store.update({}, 'filters'); } }, 'Clear tags')
      : null;

    // industries tree
    const tree = h('div', { class: 'ind-tree' });
    for (const ind of INDUSTRY_ORDER) {
      const subs = g.industries[ind];
      if (!subs) continue;
      const keys = subs.map((x) => subKey(ind, x));
      const selCount = keys.filter((k) => s.subs.has(k)).length;
      const indCount = keys.reduce((a, k) => a + (counts.get(k) || 0), 0);
      const box = h('input', {
        type: 'checkbox',
        change: () => {
          if (selCount === keys.length) keys.forEach((k) => s.subs.delete(k));
          else keys.forEach((k) => s.subs.add(k));
          this.store.update({}, 'filters');
        },
      }) as HTMLInputElement;
      box.checked = selCount === keys.length;
      box.indeterminate = selCount > 0 && selCount < keys.length;

      const subList = h('div', { class: 'sub-list' }, ...subs.map((sub) => {
        const k = subKey(ind, sub);
        const cb = h('input', {
          type: 'checkbox',
          change: () => {
            if (s.subs.has(k)) s.subs.delete(k); else s.subs.add(k);
            this.store.update({}, 'filters');
          },
        }) as HTMLInputElement;
        cb.checked = s.subs.has(k);
        return h('label', { class: 'sub-row' }, cb,
          h('span', { class: 'sub-name' }, sub),
          h('span', { class: 'sub-count' }, String(counts.get(k) || 0)));
      }));

      const chev = h('button', { class: 'chev', click: () => {
        subList.classList.toggle('open');
        chev.classList.toggle('open');
      } }, '▸');
      const row = h('div', { class: 'ind-group' },
        h('div', { class: 'ind-row' },
          chev, box,
          h('span', { class: 'ind-dot', style: `background:${INDUSTRY_COLORS[ind]}` }),
          h('span', { class: 'ind-name', click: () => { subList.classList.toggle('open'); chev.classList.toggle('open'); } }, ind),
          h('span', { class: 'sub-count' }, String(indCount)),
        ),
        subList,
      );
      tree.append(row);
    }
    const selectBtns = h('div', { class: 'row-btns' },
      h('button', { class: 'btn', click: () => { this.store.state.subs = new Set(this.store.allSubs); this.store.update({}, 'filters'); } }, 'Select all'),
      h('button', { class: 'btn', click: () => { this.store.state.subs = new Set(); this.store.update({}, 'filters'); } }, 'Clear all'),
    );

    // year range
    const yearLab = h('div', { class: 'year-lab' }, `${s.yearMin} – ${s.yearMax}`);
    const mkRange = (val: number, on: (v: number) => void) => {
      const r = h('input', { type: 'range', min: String(this.store.yearLo), max: String(this.store.yearHi), value: String(val),
        input: (e) => on(+(e.target as HTMLInputElement).value) }) as HTMLInputElement;
      return r;
    };
    const rMin = mkRange(s.yearMin, (v) => { this.store.update({ yearMin: Math.min(v, this.store.state.yearMax) }); });
    const rMax = mkRange(s.yearMax, (v) => { this.store.update({ yearMax: Math.max(v, this.store.state.yearMin) }); });
    const yearRange = h('div', { class: 'dual-range' }, rMin, rMax);

    // status chips
    const statuses = h('div', { class: 'status-chips' }, ...(Object.keys(STATUS_LABELS) as Status[]).map((st) => {
      const on = s.statuses.has(st);
      return h('button', {
        class: `chip ${on ? 'on' : ''}`,
        click: () => {
          if (on) s.statuses.delete(st); else s.statuses.add(st);
          this.store.update({}, 'filters');
        },
      }, h('span', { class: 'dot', style: `background:${STATUS_COLORS[st]}` }), STATUS_LABELS[st]);
    }));

    // toggles
    const toggles = h('div', { class: 'toggles' },
      this.toggle('Hide filtered-out stars', s.hideFiltered, (v) => this.store.update({ hideFiltered: v })),
      this.toggle('Older companies shine larger', s.sizeByAge, (v) => this.store.update({ sizeByAge: v }, 'color')),
    );

    const active = this.anyFilterActive();
    this.toggleChip.textContent = `${this.store.visibleCount()} / ${g.companies.length}`;
    this.toggleChip.classList.toggle('hidden', !active);
    this.refreshQChip();

    const reset = active ? h('button', {
      class: 'btn wide', click: () => {
        this.store.state.subs = new Set(this.store.allSubs);
        this.store.update({
          yearMin: this.store.yearLo, yearMax: this.store.yearHi,
          statuses: new Set(['active', 'acquired', 'public', 'dead'] as Status[]),
          sources: new Set(ALL_SOURCES),
          eras: new Set([...ERAS.map((e) => e.id), NON_YC]),
          tags: new Set(),
          q: '', hideFiltered: false,
        });
      },
    }, 'Reset filters') : null;

    const nSubs = this.store.allSubs.length;
    const nStatuses = Object.keys(STATUS_LABELS).length;
    const openSubs = new Set([...this.fpContent.querySelectorAll('.sub-list.open')].map((el) =>
      (el.previousSibling as HTMLElement)?.querySelector('.ind-name')?.textContent || ''));
    this.fpContent.replaceChildren(...[
      h('div', { class: 'section' }, h('h3', {}, 'Color by'), colorSeg),
      this.section('Industry', s.subs.size !== nSubs ? `${s.subs.size}/${nSubs}` : null, tree, selectBtns),
      this.section('Source', s.sources.size !== ALL_SOURCES.length ? `${s.sources.size}/${ALL_SOURCES.length}` : null, sources),
      this.section('YC era', s.eras.size !== ERA_IDS.length ? `${s.eras.size}/${ERA_IDS.length}` : null, eras),
      this.section('Founded', s.yearMin !== this.store.yearLo || s.yearMax !== this.store.yearHi ? `${s.yearMin}–${s.yearMax}` : null, yearLab, yearRange),
      this.section('Status', s.statuses.size !== nStatuses ? `${s.statuses.size}/${nStatuses}` : null, statuses),
      this.section('Tags', s.tags.size ? `${s.tags.size} selected` : null, tags, tagClear),
      this.section('Display', s.hideFiltered || !s.sizeByAge ? '•' : null, toggles),
      reset,
    ].filter((x): x is HTMLElement => x !== null));
    // restore expanded groups
    this.fpContent.querySelectorAll('.ind-group').forEach((grp) => {
      const name = grp.querySelector('.ind-name')?.textContent || '';
      if (openSubs.has(name)) {
        grp.querySelector('.sub-list')?.classList.add('open');
        grp.querySelector('.chev')?.classList.add('open');
      }
    });
  }

  private toggle(label: string, value: boolean, on: (v: boolean) => void): HTMLElement {
    const cb = h('input', { type: 'checkbox', change: (e) => on((e.target as HTMLInputElement).checked) }) as HTMLInputElement;
    cb.checked = value;
    return h('label', { class: 'toggle-row' }, cb, h('span', {}, label));
  }

  /** Collapsible filter section; open state lives on the class so it survives re-renders. */
  private section(title: string, summary: string | null, ...kids: (Node | string | null)[]): HTMLElement {
    const open = this.openSections.has(title);
    const head = h('div', {
      class: 'sec-head',
      click: () => {
        if (open) this.openSections.delete(title); else this.openSections.add(title);
        this.refreshFilters();
      },
    },
      h('span', { class: `chev ${open ? 'open' : ''}` }, '▸'),
      h('h3', {}, title),
      summary ? h('span', { class: 'sec-summary' }, summary) : null,
    );
    return h('div', { class: 'section' }, head, open ? h('div', { class: 'sec-body' }, ...kids) : null);
  }

  private anyFilterActive(): boolean {
    const s = this.store.state;
    return s.subs.size !== this.store.allSubs.length
      || s.yearMin !== this.store.yearLo || s.yearMax !== this.store.yearHi
      || s.statuses.size !== Object.keys(STATUS_LABELS).length
      || s.sources.size !== ALL_SOURCES.length
      || s.eras.size !== ERA_IDS.length
      || s.tags.size > 0
      || s.q !== ''
      || s.hideFiltered;
  }

  private refreshQChip() {
    const q = this.store.state.q;
    if (!q) { this.qChip.classList.add('hidden'); return; }
    this.qChip.replaceChildren(
      h('span', {}, `Filtering: “${q}”`),
      h('button', { class: 'pin-x', click: () => this.store.update({ q: '' }) }, '×'),
    );
    this.qChip.classList.remove('hidden');
  }

  // ------------------------------------------------------------- info panel
  private refreshInfo() {
    const id = this.store.state.selected;
    if (!id) { this.infoPanel.classList.add('hidden'); return; }
    const i = this.data.indexOf.get(id);
    if (i === undefined) { this.infoPanel.classList.add('hidden'); return; }
    const g = this.data.galaxy;
    const c = g.companies[i];
    const cl = g.clusters[c.cluster];

    if (id !== this.lastInfoId) { this.descOpen = false; this.nbOpen = false; this.lastInfoId = id; }

    const shownNbs = this.nbOpen ? c.neighbors : c.neighbors.slice(0, 5);
    const neighborRows = shownNbs.map(([j, sim]) => {
      const nc = g.companies[j];
      return h('div', { class: 'nb-row', click: () => { this.store.select(nc.id); this.act.flyToCompany(j); } },
        h('span', { class: 'nb-dot', style: `background:${clusterColorCss(nc.cluster)}` }),
        h('span', { class: 'nb-name' }, nc.name),
        h('span', { class: 'nb-bar' }, h('span', { class: 'nb-fill', style: `width:${Math.round(sim * 100)}%` })),
        h('span', { class: 'nb-sim' }, `${Math.round(sim * 100)}%`),
      );
    });

    const pinned = this.store.state.pinned.includes(c.id);
    this.infoPanel.replaceChildren(
      h('button', { class: 'close-btn', click: () => this.store.select(null) }, '×'),
      h('h2', {}, c.name),
      h('div', { class: 'meta-row' },
        h('span', { class: 'chip static' }, h('span', { class: 'dot', style: `background:${STATUS_COLORS[c.status]}` }), STATUS_LABELS[c.status]),
        c.batch ? h('span', { class: 'chip static' }, h('span', { class: 'dot', style: `background:${ERA_COLORS[eraOf(c.batch)]}` }), `YC ${c.batch}`) : null,
        h('span', { class: 'meta' }, `Founded ${c.founded}`),
        c.headcount ? h('span', { class: 'meta' }, `${c.headcount} people`) : null,
      ),
      h('div', { class: 'meta-row' },
        h('span', { class: 'meta' },
          h('span', { class: 'ind-dot', style: `background:${INDUSTRY_COLORS[c.industry]}` }),
          ` ${c.industry} › ${c.subIndustry}`),
      ),
      c.location ? h('div', { class: 'meta-row' }, h('span', { class: 'meta' }, c.location)) : document.createTextNode(''),
      h('p', { class: 'tagline' }, c.tagline),
      h('p', { class: `desc ${c.description.length > 220 && !this.descOpen ? 'clamped' : ''}` }, c.description),
      c.description.length > 220
        ? h('button', { class: 'text-btn', click: () => { this.descOpen = !this.descOpen; this.refreshInfo(); } }, this.descOpen ? 'Less' : 'More')
        : document.createTextNode(''),
      c.tags.length
        ? h('div', { class: 'status-chips' }, ...c.tags.map((t) =>
            h('button', {
              class: `chip ${this.store.state.tags.has(t) ? 'on' : ''}`,
              title: 'Toggle tag filter',
              click: () => {
                const st = this.store.state.tags;
                if (st.has(t)) st.delete(t); else st.add(t);
                this.store.update({}, 'filters');
              },
            }, t)))
        : document.createTextNode(''),
      h('div', { class: 'row-btns' },
        h('a', { class: 'btn', href: c.url, target: '_blank', rel: 'noopener' }, 'Website ↗'),
        h('button', { class: `btn ${pinned ? 'on' : ''}`, click: () => this.store.togglePin(c.id) },
          pinned ? 'Unpin' : 'Pin to compare'),
      ),
      h('div', { class: 'constellation', click: () => { this.store.setFocusCluster(c.cluster); this.act.flyToCluster(c.cluster); } },
        h('span', { class: 'nb-dot', style: `background:${clusterColorCss(c.cluster)}` }),
        h('span', {}, `Constellation: ${cl.label}`),
      ),
      h('h3', {}, 'Similar companies'),
      h('div', { class: 'nb-list' }, ...neighborRows),
      c.neighbors.length > 5
        ? h('button', { class: 'btn small', click: () => { this.nbOpen = !this.nbOpen; this.refreshInfo(); } },
            this.nbOpen ? 'Show fewer' : `Show all ${c.neighbors.length}`)
        : document.createTextNode(''),
    );
    this.infoPanel.classList.remove('hidden');
  }

  // ------------------------------------------------------------ compare tray
  private refreshCompare() {
    const ids = this.store.state.pinned;
    if (ids.length === 0) { this.compareTray.classList.add('hidden'); return; }
    const g = this.data.galaxy;
    const idxs = ids.map((id) => this.data.indexOf.get(id)!).filter((x) => x !== undefined);

    const chips = idxs.map((i) => h('span', { class: 'pin-chip' },
      h('span', { class: 'pin-name', click: () => { this.store.select(g.companies[i].id); this.act.flyToCompany(i); } }, g.companies[i].name),
      h('button', { class: 'pin-x', click: () => this.store.togglePin(g.companies[i].id) }, '×'),
    ));

    const pairs: HTMLElement[] = [];
    for (let a = 0; a < idxs.length; a++) {
      for (let b = a + 1; b < idxs.length; b++) {
        const sim = this.data.sim(idxs[a], idxs[b]);
        pairs.push(h('div', { class: 'pair-row' },
          h('span', { class: 'pair-names' }, `${g.companies[idxs[a]].name} ↔ ${g.companies[idxs[b]].name}`),
          h('span', { class: 'nb-bar' }, h('span', { class: 'nb-fill', style: `width:${Math.max(0, Math.round(sim * 100))}%` })),
          h('span', { class: 'nb-sim' }, `${Math.round(sim * 100)}%`),
        ));
      }
    }

    let shared: number[] = [];
    if (idxs.length >= 2) {
      shared = sharedNeighbors(g, idxs[0], idxs[1]);
      for (let k = 2; k < idxs.length; k++) {
        const s2 = new Set(sharedNeighbors(g, idxs[0], idxs[k]));
        shared = shared.filter((x) => s2.has(x));
      }
      shared = shared.filter((x) => !idxs.includes(x));
    }

    this.compareTray.replaceChildren(
      h('div', { class: 'tray-head' },
        h('span', { class: 'tray-title' }, 'Compare'),
        ...chips,
        h('button', { class: 'btn small', click: () => { this.store.state.pinned = []; this.store.update({}, 'pins'); } }, 'Clear'),
      ),
      ...(pairs.length ? pairs : [h('div', { class: 'meta' }, 'Shift-click another star to compare')]),
      shared.length
        ? h('div', { class: 'shared-row' }, h('span', { class: 'meta' }, 'Shared neighbors: '),
            ...shared.slice(0, 6).map((j) => h('button', {
              class: 'shared-chip', click: () => { this.store.select(g.companies[j].id); this.act.flyToCompany(j); },
            }, g.companies[j].name)))
        : document.createTextNode(''),
    );
    this.compareTray.classList.remove('hidden');
  }

  // ---------------------------------------------------------------- legend
  private refreshLegend() {
    const s = this.store.state;
    if (s.colorBy === 'industry') {
      this.legend.replaceChildren(
        ...INDUSTRY_ORDER.filter((ind) => this.data.galaxy.industries[ind]).map((ind) =>
          h('span', { class: 'leg-item' }, h('span', { class: 'ind-dot', style: `background:${INDUSTRY_COLORS[ind]}` }), ind)),
      );
      this.legend.classList.remove('hidden');
    } else if (s.colorBy === 'era') {
      this.legend.replaceChildren(
        ...ERAS.map((e) =>
          h('span', { class: 'leg-item' }, h('span', { class: 'ind-dot', style: `background:${ERA_COLORS[e.id]}` }), `YC ${e.label}`)),
        h('span', { class: 'leg-item' }, h('span', { class: 'ind-dot', style: `background:${ERA_COLORS[NON_YC]}` }), 'Not YC'),
      );
      this.legend.classList.remove('hidden');
    } else if (s.focusCluster !== null) {
      const cl = this.data.galaxy.clusters[s.focusCluster];
      this.legend.replaceChildren(
        h('span', { class: 'leg-item' },
          h('span', { class: 'nb-dot', style: `background:${clusterColorCss(cl.id)}` }),
          `Focused: ${cl.label}`),
        h('button', { class: 'btn small', click: () => this.store.setFocusCluster(s.focusCluster) }, 'Unfocus'),
      );
      this.legend.classList.remove('hidden');
    } else {
      // default niche mode: no legend chrome (explanation lives in the help modal)
      this.legend.classList.add('hidden');
    }
  }

  // ---------------------------------------------------------------- tooltip
  showTooltip(index: number | null, x: number, y: number) {
    if (index === null) { this.tooltip.classList.add('hidden'); return; }
    const c = this.data.galaxy.companies[index];
    this.tooltip.replaceChildren(
      h('div', { class: 'tt-name' }, c.name),
      h('div', { class: 'tt-tag' }, c.tagline),
    );
    const pad = 14;
    this.tooltip.style.left = `${Math.min(x + pad, innerWidth - 280)}px`;
    this.tooltip.style.top = `${Math.min(y + pad, innerHeight - 80)}px`;
    this.tooltip.classList.remove('hidden');
  }
}
