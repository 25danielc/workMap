import './style.css';
import { loadGalaxy } from './data';
import { Store } from './state';
import { GalaxyScene } from './scene';
import { UI } from './ui';

async function boot() {
  const app = document.getElementById('app')!;
  const data = await loadGalaxy();
  const g = data.galaxy;
  const store = new Store(g);

  const scene = new GalaxyScene(document.getElementById('canvas-wrap')!, g, {
    onHover: (i, x, y) => ui.showTooltip(i, x, y),
    onPick: (i, shift) => {
      const id = g.companies[i].id;
      if (shift) {
        store.togglePin(id);
        return;
      }
      store.select(id);
      scene.flyTo(scene.starPosition(i));
    },
    onLabelPick: (clusterId) => {
      store.setFocusCluster(clusterId);
      if (store.state.focusCluster !== null) scene.flyToCluster(clusterId);
    },
    onBackgroundPick: () => {
      if (store.state.selected) store.select(null);
    },
    onCameraRest: (cam) => store.setCam(cam),
  });

  const ui = new UI(app, store, data, {
    flyToCompany: (i) => scene.flyTo(scene.starPosition(i)),
    flyToCluster: (ci) => scene.flyToCluster(ci),
    resetView: () => scene.resetView(),
  });

  const n = g.companies.length;
  const dim = new Float32Array(n);
  const hidden = new Float32Array(n);
  const boost = new Float32Array(n);

  function applyVisual() {
    const s = store.state;
    const selIdx = s.selected != null ? data.indexOf.get(s.selected) ?? -1 : -1;
    const neighborSet = new Set<number>();
    if (selIdx >= 0) g.companies[selIdx].neighbors.forEach(([j]) => neighborSet.add(j));
    const pinSet = new Set(s.pinned.map((id) => data.indexOf.get(id) ?? -1));

    const clusterVisible = g.clusters.map(() => 0);
    const clusterTotal = g.clusters.map(() => 0);

    for (let i = 0; i < n; i++) {
      const c = g.companies[i];
      const passes = store.passes[i];
      let d = passes ? 0 : 1;
      if (passes && s.focusCluster !== null && c.cluster !== s.focusCluster) d = Math.max(d, 0.72);
      if (passes && selIdx >= 0 && i !== selIdx && !neighborSet.has(i) && !pinSet.has(i)) d = Math.max(d, 0.5);
      dim[i] = d;
      hidden[i] = !passes && s.hideFiltered ? 1 : 0;
      boost[i] = i === selIdx ? 1 : neighborSet.has(i) || pinSet.has(i) ? 0.55 : 0;
      clusterTotal[c.cluster]++;
      if (passes) clusterVisible[c.cluster]++;
    }
    scene.setVisual(dim, hidden, boost);
    scene.setLabelVisibility(g.clusters.map((cl) =>
      s.focusCluster !== null && cl.id !== s.focusCluster
        ? 0.15
        : clusterTotal[cl.id] ? clusterVisible[cl.id] / clusterTotal[cl.id] : 0,
    ));
  }

  function applySelectionVisuals() {
    const selIdx = store.state.selected != null ? data.indexOf.get(store.state.selected) ?? -1 : -1;
    scene.showRing(selIdx >= 0 ? selIdx : null);
    scene.drawNeighborLines(selIdx >= 0 ? selIdx : null);
  }

  store.on((ev) => {
    if (ev === 'filters' || ev === 'focus' || ev === 'pins') applyVisual();
    if (ev === 'selection') { applyVisual(); applySelectionVisuals(); }
    if (ev === 'color') {
      scene.setColors(store.state.colorBy);
      scene.setSizes(store.state.sizeByAge);
      applySelectionVisuals(); // line colors follow star colors
    }
  });

  // initial paint
  scene.setColors(store.state.colorBy);
  scene.setSizes(store.state.sizeByAge);
  applyVisual();
  applySelectionVisuals();
  if (store.state.cam) scene.applyCam(store.state.cam);
  else if (store.state.selected) {
    const i = data.indexOf.get(store.state.selected);
    if (i !== undefined) scene.flyTo(scene.starPosition(i));
  }

  document.getElementById('loading')?.remove();
}

boot().catch((e) => {
  const el = document.getElementById('loading');
  if (el) el.textContent = `Failed to load galaxy: ${e.message}. Run \`npm run pipeline\` first.`;
  console.error(e);
});
