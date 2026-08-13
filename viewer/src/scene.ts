import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { ColorMode, Galaxy } from './types';
import { clusterColor, ERA_COLORS, eraOf, hexToRgb, INDUSTRY_COLORS } from './palette';

const STAR_VERT = /* glsl */ `
attribute float aSize;
attribute vec3 aColor;
attribute float aPhase;
attribute float aDim;
attribute float aBoost;
attribute float aHidden;
uniform float uTime;
uniform float uPixelRatio;
varying vec3 vColor;
varying float vDim;
varying float vBoost;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float twinkle = 0.84 + 0.16 * sin(uTime * (0.9 + fract(aPhase * 7.31) * 1.4) + aPhase * 6.2831);
  float size = aSize * twinkle * (1.0 + aBoost * 1.1) * mix(1.0, 0.55, aDim);
  gl_PointSize = aHidden > 0.5 ? 0.0 : clamp(size * uPixelRatio * (520.0 / -mv.z), 2.0, 90.0);
  gl_Position = projectionMatrix * mv;
  vColor = aColor;
  vDim = aDim;
  vBoost = aBoost;
}`;

const STAR_FRAG = /* glsl */ `
precision highp float;
varying vec3 vColor;
varying float vDim;
varying float vBoost;
void main() {
  vec2 uv = gl_PointCoord * 2.0 - 1.0;
  float r = length(uv);
  if (r > 1.0) discard;
  float core = smoothstep(0.55, 0.0, r);
  float halo = pow(max(0.0, 1.0 - r), 1.8) * 0.7;
  float lum = dot(vColor, vec3(0.299, 0.587, 0.114));
  vec3 col = mix(vColor, vec3(lum), vDim * 0.8);          // desaturate embers
  col *= mix(1.55, 0.22, vDim);                            // luminous, embers fade
  col += vec3(1.0) * core * 0.32 * (1.0 - vDim);           // hot white core
  col *= 1.0 + vBoost * 0.9;
  float m = max(col.r, max(col.g, col.b));
  if (m > 1.0) col *= (1.0 + (m - 1.0) * 0.3) / m; // soft-clip, keep hue
  float alpha = min(1.0, core * 1.2 + halo) * mix(1.0, 0.4, vDim);
  gl_FragColor = vec4(col, alpha);
}`;

function radialTexture(inner: string, outer = 'rgba(0,0,0,0)'): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, inner);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function ringTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.strokeStyle = 'rgba(255,255,255,0.95)';
  ctx.lineWidth = 4;
  ctx.shadowColor = 'rgba(160,200,255,0.9)';
  ctx.shadowBlur = 10;
  ctx.beginPath();
  ctx.arc(64, 64, 46, 0, Math.PI * 2);
  ctx.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function labelSprite(text: string, colorCss: string): THREE.Sprite {
  const pad = 28;
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d')!;
  const font = `600 30px system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(text.toUpperCase()).width) + pad * 2;
  c.width = w;
  c.height = 72;
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = colorCss;
  ctx.shadowBlur = 16;
  ctx.fillStyle = 'rgba(235,240,255,0.95)';
  ctx.fillText(text.toUpperCase(), w / 2, 36);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  const scale = 0.055;
  sprite.scale.set(w * scale, 72 * scale, 1);
  sprite.renderOrder = 10;
  return sprite;
}

export interface SceneCallbacks {
  onHover(index: number | null, x: number, y: number): void;
  onPick(index: number, shift: boolean): void;
  onLabelPick(clusterId: number): void;
  onBackgroundPick(): void;
  onCameraRest(cam: number[]): void;
}

const DEFAULT_CAM = { pos: new THREE.Vector3(0, 48, 205), target: new THREE.Vector3(0, 0, 0) };

export class GalaxyScene {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  private galaxy: Galaxy;
  private cb: SceneCallbacks;

  private stars!: THREE.Points;
  private aColor!: THREE.BufferAttribute;
  private aSize!: THREE.BufferAttribute;
  private aDim!: THREE.BufferAttribute;
  private aBoost!: THREE.BufferAttribute;
  private aHidden!: THREE.BufferAttribute;
  private uniforms = { uTime: { value: 0 }, uPixelRatio: { value: 1 } };

  private labels: THREE.Sprite[] = [];
  private labelVis: number[] = [];
  private nebulae: THREE.Sprite[] = [];
  private lines: THREE.LineSegments | null = null;
  private ring: THREE.Sprite;
  private ringTarget = -1;

  private baseSizes!: Float32Array;
  private n: number;
  private positions: Float32Array;

  private pointer = new THREE.Vector2(-1e3, -1e3);
  private pointerMoved = false;
  private downPos = new THREE.Vector2();
  hoverIndex = -1;

  private fly: { t: number; dur: number; p0: THREE.Vector3; p1: THREE.Vector3; t0: THREE.Vector3; t1: THREE.Vector3 } | null = null;
  private idleTimer = 0;
  private clock = new THREE.Clock();

  constructor(container: HTMLElement, galaxy: Galaxy, cb: SceneCallbacks) {
    this.galaxy = galaxy;
    this.cb = cb;
    this.n = galaxy.companies.length;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setClearColor('#0a0e1a');
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(55, 1, 0.1, 4000);
    this.camera.position.copy(DEFAULT_CAM.pos);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 6;
    this.controls.maxDistance = 900;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 0.25;
    this.controls.addEventListener('start', () => {
      this.fly = null;
      this.controls.autoRotate = false;
      this.idleTimer = 0;
    });
    this.controls.addEventListener('end', () => this.cb.onCameraRest(this.camState()));

    this.positions = new Float32Array(this.n * 3);
    galaxy.companies.forEach((c, i) => this.positions.set(c.position, i * 3));

    this.buildStars();
    this.buildStarfield();
    this.buildNebulae();
    this.buildLabels();

    this.ring = new THREE.Sprite(new THREE.SpriteMaterial({
      map: ringTexture(), transparent: true, depthWrite: false, depthTest: false,
    }));
    this.ring.visible = false;
    this.ring.renderOrder = 20;
    this.scene.add(this.ring);

    const el = this.renderer.domElement;
    el.addEventListener('pointermove', (e) => {
      this.pointer.set(e.clientX, e.clientY);
      this.pointerMoved = true;
    });
    el.addEventListener('pointerdown', (e) => this.downPos.set(e.clientX, e.clientY));
    el.addEventListener('pointerup', (e) => {
      if (this.downPos.distanceTo(new THREE.Vector2(e.clientX, e.clientY)) > 6) return;
      const star = this.pick(e.clientX, e.clientY);
      if (star >= 0) { this.cb.onPick(star, e.shiftKey); return; }
      const label = this.pickLabel(e.clientX, e.clientY);
      if (label >= 0) { this.cb.onLabelPick(label); return; }
      this.cb.onBackgroundPick();
    });
    el.addEventListener('pointerleave', () => {
      this.pointer.set(-1e3, -1e3);
      this.pointerMoved = true;
    });

    window.addEventListener('resize', () => this.resize(container));
    this.resize(container);
    this.renderer.setAnimationLoop(() => this.tick());
  }

  private resize(container: HTMLElement) {
    const w = container.clientWidth, h = container.clientHeight;
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.uniforms.uPixelRatio.value = Math.min(devicePixelRatio, 2);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private buildStars() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    const colors = new Float32Array(this.n * 3);
    const sizes = new Float32Array(this.n);
    const phases = new Float32Array(this.n);
    for (let i = 0; i < this.n; i++) {
      sizes[i] = 2.6;
      phases[i] = (i * 0.6180339887) % 1;
    }
    this.baseSizes = sizes.slice();
    this.aColor = new THREE.BufferAttribute(colors, 3);
    this.aSize = new THREE.BufferAttribute(sizes, 1);
    this.aDim = new THREE.BufferAttribute(new Float32Array(this.n), 1);
    this.aBoost = new THREE.BufferAttribute(new Float32Array(this.n), 1);
    this.aHidden = new THREE.BufferAttribute(new Float32Array(this.n), 1);
    geo.setAttribute('aColor', this.aColor);
    geo.setAttribute('aSize', this.aSize);
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aDim', this.aDim);
    geo.setAttribute('aBoost', this.aBoost);
    geo.setAttribute('aHidden', this.aHidden);
    const mat = new THREE.ShaderMaterial({
      vertexShader: STAR_VERT,
      fragmentShader: STAR_FRAG,
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.stars = new THREE.Points(geo, mat);
    this.stars.frustumCulled = false;
    this.scene.add(this.stars);
  }

  private buildStarfield() {
    const N = 2600;
    const pos = new Float32Array(N * 3);
    const col = new Float32Array(N * 3);
    const rand = (() => { let s = 9; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; })();
    for (let i = 0; i < N; i++) {
      const r = 700 + rand() * 700;
      const theta = rand() * Math.PI * 2;
      const phi = Math.acos(2 * rand() - 1);
      pos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      pos[i * 3 + 1] = r * Math.cos(phi);
      pos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
      const b = 0.25 + rand() * 0.5;
      const blue = 0.9 + rand() * 0.1;
      col[i * 3] = b * (0.85 + rand() * 0.1);
      col[i * 3 + 1] = b * 0.9;
      col[i * 3 + 2] = b * blue;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mat = new THREE.PointsMaterial({
      size: 1.3, sizeAttenuation: false, vertexColors: true,
      transparent: true, opacity: 0.55, depthWrite: false,
    });
    const field = new THREE.Points(geo, mat);
    field.frustumCulled = false;
    this.scene.add(field);
  }

  private clusterSpread(ci: number): number {
    const c = this.galaxy.clusters[ci];
    let sum = 0, count = 0;
    this.galaxy.companies.forEach((co) => {
      if (co.cluster !== ci) return;
      sum += Math.hypot(
        co.position[0] - c.centroid[0],
        co.position[1] - c.centroid[1],
        co.position[2] - c.centroid[2],
      );
      count++;
    });
    return count ? sum / count : 10;
  }

  private buildNebulae() {
    for (const cl of this.galaxy.clusters) {
      const [r, g, b] = clusterColor(cl.id);
      const tex = radialTexture(`rgba(${r * 255 | 0},${g * 255 | 0},${b * 255 | 0},0.55)`);
      const mat = new THREE.SpriteMaterial({
        map: tex, transparent: true, opacity: 0.17,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const sp = new THREE.Sprite(mat);
      const s = Math.max(14, this.clusterSpread(cl.id) * 3.4);
      sp.scale.set(s, s, 1);
      sp.position.set(...cl.centroid);
      sp.renderOrder = -1;
      this.scene.add(sp);
      this.nebulae.push(sp);
    }
  }

  private buildLabels() {
    this.galaxy.clusters.forEach((cl) => {
      const sp = labelSprite(cl.label, `hsl(${(cl.id * 137.5 + 210) % 360} 70% 70%)`);
      const spread = this.clusterSpread(cl.id);
      const lift = cl.id % 2 === 0 ? 1.1 : 1.6; // stagger to reduce label collisions
      sp.position.set(cl.centroid[0], cl.centroid[1] + spread * lift + 3.5, cl.centroid[2]);
      sp.userData.cluster = cl.id;
      sp.userData.baseScale = sp.scale.clone();
      this.scene.add(sp);
      this.labels.push(sp);
      this.labelVis.push(1);
    });
  }

  /** per-cluster visibility factor (0..1) driven by filters */
  setLabelVisibility(perCluster: number[]) {
    this.labelVis = perCluster;
  }

  setColors(mode: ColorMode) {
    const arr = this.aColor.array as Float32Array;
    this.galaxy.companies.forEach((c, i) => {
      const rgb = mode === 'cluster' ? clusterColor(c.cluster)
        : mode === 'era' ? hexToRgb(ERA_COLORS[eraOf(c.batch)])
        : hexToRgb(INDUSTRY_COLORS[c.industry] || '#888888');
      arr[i * 3] = rgb[0]; arr[i * 3 + 1] = rgb[1]; arr[i * 3 + 2] = rgb[2];
    });
    this.aColor.needsUpdate = true;
    this.nebulae.forEach((sp, ci) => {
      sp.visible = mode === 'cluster';
      void ci;
    });
  }

  setSizes(byAge: boolean) {
    const arr = this.aSize.array as Float32Array;
    const lo = Math.min(...this.galaxy.companies.map((c) => c.founded));
    const hi = Math.max(...this.galaxy.companies.map((c) => c.founded));
    this.galaxy.companies.forEach((c, i) => {
      const t = hi === lo ? 0.5 : (c.founded - lo) / (hi - lo);
      arr[i] = byAge ? 2.2 + (1 - t) * 1.8 : this.baseSizes[i];
    });
    this.aSize.needsUpdate = true;
  }

  setVisual(dim: Float32Array, hidden: Float32Array, boost: Float32Array) {
    (this.aDim.array as Float32Array).set(dim);
    (this.aHidden.array as Float32Array).set(hidden);
    (this.aBoost.array as Float32Array).set(boost);
    this.aDim.needsUpdate = true;
    this.aHidden.needsUpdate = true;
    this.aBoost.needsUpdate = true;
  }

  setHoverBoost(index: number | null) {
    const arr = this.aBoost.array as Float32Array;
    if (this.hoverIndex >= 0 && arr[this.hoverIndex] === 2) arr[this.hoverIndex] = 0;
    if (index !== null && arr[index] < 1) arr[index] = 2;
    this.aBoost.needsUpdate = true;
  }

  showRing(index: number | null) {
    this.ringTarget = index ?? -1;
    this.ring.visible = index !== null;
    if (index !== null) {
      this.ring.position.set(this.positions[index * 3], this.positions[index * 3 + 1], this.positions[index * 3 + 2]);
    }
  }

  drawNeighborLines(index: number | null) {
    if (this.lines) {
      this.scene.remove(this.lines);
      this.lines.geometry.dispose();
      (this.lines.material as THREE.Material).dispose();
      this.lines = null;
    }
    if (index === null) return;
    const c = this.galaxy.companies[index];
    const pts: number[] = [];
    const cols: number[] = [];
    const colArr = this.aColor.array as Float32Array;
    for (const [j] of c.neighbors) {
      pts.push(
        this.positions[index * 3], this.positions[index * 3 + 1], this.positions[index * 3 + 2],
        this.positions[j * 3], this.positions[j * 3 + 1], this.positions[j * 3 + 2],
      );
      cols.push(0.95, 0.97, 1.0, colArr[j * 3], colArr[j * 3 + 1], colArr[j * 3 + 2]);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    const mat = new THREE.LineBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0.38,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.lines = new THREE.LineSegments(geo, mat);
    this.lines.renderOrder = 5;
    this.scene.add(this.lines);
  }

  starPosition(i: number): THREE.Vector3 {
    return new THREE.Vector3(this.positions[i * 3], this.positions[i * 3 + 1], this.positions[i * 3 + 2]);
  }

  flyTo(target: THREE.Vector3, distance = 17) {
    const dir = this.camera.position.clone().sub(target);
    if (dir.lengthSq() < 1e-6) dir.set(0, 0.3, 1);
    dir.normalize().multiplyScalar(distance);
    this.startFly(target.clone().add(dir), target, 1.4);
  }

  flyToCluster(clusterId: number) {
    const cl = this.galaxy.clusters[clusterId];
    const target = new THREE.Vector3(...cl.centroid);
    this.flyTo(target, Math.max(34, this.clusterSpread(clusterId) * 4.2));
  }

  resetView() {
    this.startFly(DEFAULT_CAM.pos.clone(), DEFAULT_CAM.target.clone(), 1.6);
  }

  applyCam(cam: number[]) {
    this.camera.position.set(cam[0], cam[1], cam[2]);
    this.controls.target.set(cam[3], cam[4], cam[5]);
    this.controls.autoRotate = false;
    this.controls.update();
  }

  camState(): number[] {
    const p = this.camera.position, t = this.controls.target;
    return [p.x, p.y, p.z, t.x, t.y, t.z];
  }

  private startFly(p1: THREE.Vector3, t1: THREE.Vector3, dur: number) {
    this.controls.autoRotate = false;
    this.fly = { t: 0, dur, p0: this.camera.position.clone(), p1, t0: this.controls.target.clone(), t1 };
  }

  private project(i: number, out: THREE.Vector3, m: THREE.Matrix4): boolean {
    out.set(this.positions[i * 3], this.positions[i * 3 + 1], this.positions[i * 3 + 2]).applyMatrix4(m);
    return out.z > -1 && out.z < 1;
  }

  private pick(px: number, py: number): number {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const m = new THREE.Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    const v = new THREE.Vector3();
    const hidden = this.aHidden.array as Float32Array;
    const thr2 = 14 * 14;
    let best = -1, bestScore = Infinity;
    for (let i = 0; i < this.n; i++) {
      if (hidden[i] > 0.5) continue;
      if (!this.project(i, v, m)) continue;
      const sx = ((v.x + 1) / 2) * rect.width + rect.left;
      const sy = ((1 - v.y) / 2) * rect.height + rect.top;
      const d2 = (sx - px) ** 2 + (sy - py) ** 2;
      if (d2 < thr2) {
        const score = d2 + v.z * 100; // prefer closer stars on ties
        if (score < bestScore) { bestScore = score; best = i; }
      }
    }
    return best;
  }

  private pickLabel(px: number, py: number): number {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((px - rect.left) / rect.width) * 2 - 1,
      -((py - rect.top) / rect.height) * 2 + 1,
    );
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hits = ray.intersectObjects(this.labels.filter((l) => l.material.opacity > 0.1));
    return hits.length ? (hits[0].object.userData.cluster as number) : -1;
  }

  private tick() {
    const dt = this.clock.getDelta();
    this.uniforms.uTime.value += dt;

    if (this.fly) {
      this.fly.t += dt / this.fly.dur;
      const k = Math.min(1, this.fly.t);
      const e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2; // easeInOutCubic
      this.camera.position.lerpVectors(this.fly.p0, this.fly.p1, e);
      this.controls.target.lerpVectors(this.fly.t0, this.fly.t1, e);
      if (k >= 1) {
        this.fly = null;
        this.cb.onCameraRest(this.camState());
      }
    } else {
      this.idleTimer += dt;
      if (this.idleTimer > 90) this.controls.autoRotate = true;
    }
    this.controls.update();

    // constellation labels: fade by camera distance and filter visibility
    const camPos = this.camera.position;
    for (let i = 0; i < this.labels.length; i++) {
      const sp = this.labels[i];
      const d = camPos.distanceTo(sp.position);
      const near = THREE.MathUtils.smoothstep(d, 12, 30);
      const far = 1 - THREE.MathUtils.smoothstep(d, 260, 620);
      sp.material.opacity = near * far * (0.25 + 0.75 * this.labelVis[i]);
      const grow = THREE.MathUtils.clamp(d / 110, 0.55, 2.4);
      const base = sp.userData.baseScale as THREE.Vector3;
      sp.scale.set(base.x * grow, base.y * grow, 1);
    }

    // selection ring pulse
    if (this.ring.visible && this.ringTarget >= 0) {
      const d = camPos.distanceTo(this.ring.position);
      const pulse = 1 + Math.sin(this.uniforms.uTime.value * 2.4) * 0.08;
      const s = Math.max(1.6, d * 0.02) * pulse;
      this.ring.scale.set(s, s, 1);
    }

    // hover picking (throttled to frames where the pointer moved)
    if (this.pointerMoved) {
      this.pointerMoved = false;
      const idx = this.pointer.x < -100 ? -1 : this.pick(this.pointer.x, this.pointer.y);
      if (idx !== this.hoverIndex) {
        this.setHoverBoost(idx >= 0 ? idx : null);
        this.hoverIndex = idx;
      }
      this.cb.onHover(idx >= 0 ? idx : null, this.pointer.x, this.pointer.y);
      this.renderer.domElement.style.cursor = idx >= 0 ? 'pointer' : 'grab';
    }

    this.renderer.render(this.scene, this.camera);
  }
}
