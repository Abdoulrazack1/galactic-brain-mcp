import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type { Graph, GraphNode, NodeCategory } from './types';

function glowTexture(): THREE.Texture {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0.0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.85)');
  g.addColorStop(0.55, 'rgba(255,255,255,0.25)');
  g.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const t = new THREE.Texture(c);
  t.needsUpdate = true;
  return t;
}

export interface SceneCallbacks {
  onPick: (node: GraphNode | null) => void;
  onHover: (node: GraphNode | null) => void;
}

export class GalaxyScene {
  private renderer: THREE.WebGLRenderer;
  private composer!: EffectComposer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private sprites: THREE.Sprite[] = [];
  private edgesMesh!: THREE.LineSegments;
  private starfield!: THREE.Points;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2(-2, -2);
  private glow = glowTexture();
  private raf = 0;

  // camera orbit state
  private dist = 220; private targetDist = 220;
  private az = 0.6; private pol = 1.15;
  private autoRotate = true;
  private dragging = false; private lastX = 0; private lastY = 0;

  private filter: NodeCategory | 'all' = 'all';
  private query = '';
  private hovered = -1;

  constructor(private container: HTMLElement, private graph: Graph, private cb: SceneCallbacks) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.scene.fog = new THREE.FogExp2(0x04060f, 0.0011);
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.1, 5000);

    this.buildStarfield();
    this.buildNebula();
    this.buildNodes();
    this.buildEdges();

    container.appendChild(this.renderer.domElement);
    Object.assign(this.renderer.domElement.style, { display: 'block', width: '100%', height: '100%' });

    // Cinematic bloom pipeline.
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.9, 0.55, 0.12);
    this.composer.addPass(bloom);
    this.composer.addPass(new OutputPass());

    this.bindEvents();
    this.resize();
    this.loop();
  }

  // ── Build ──────────────────────────────────────────────────
  private buildStarfield() {
    const N = 1400, pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const r = 800 + Math.random() * 1600;
      const u = Math.random() * 2 - 1, t = Math.random() * Math.PI * 2, s = Math.sqrt(1 - u * u);
      pos[i * 3] = r * s * Math.cos(t); pos[i * 3 + 1] = r * u; pos[i * 3 + 2] = r * s * Math.sin(t);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const m = new THREE.PointsMaterial({ color: 0x9aa3c8, size: 2.0, map: this.glow, sizeAttenuation: true, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending });
    this.starfield = new THREE.Points(g, m);
    this.scene.add(this.starfield);
  }

  /** Soft coloured haze far behind the galaxy → depth + atmosphere. */
  private buildNebula() {
    const clouds: Array<[number, number, number, number, number]> = [
      // x, y, z, scale, color
      [-260, 120, -420, 900, 0x3a2a7a],
      [340, -90, -520, 1050, 0x153a5e],
      [60, 220, -640, 1200, 0x5e1f48],
      [-180, -200, -360, 760, 0x232a55],
    ];
    for (const [x, y, z, s, col] of clouds) {
      const mat = new THREE.SpriteMaterial({ map: this.glow, color: col, transparent: true, opacity: 0.10, blending: THREE.AdditiveBlending, depthWrite: false });
      const sp = new THREE.Sprite(mat);
      sp.position.set(x, y, z);
      sp.scale.set(s, s, 1);
      this.scene.add(sp);
    }
  }

  private buildNodes() {
    for (const n of this.graph.nodes) {
      const mat = new THREE.SpriteMaterial({
        map: this.glow, color: n.color, transparent: true,
        blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.95,
      });
      const sp = new THREE.Sprite(mat);
      sp.position.set(n.x, n.y, n.z);
      const sc = n.size * 3.4;
      sp.scale.set(sc, sc, 1);
      sp.userData.index = this.sprites.length;
      sp.userData.baseScale = sc;
      this.scene.add(sp);
      this.sprites.push(sp);
    }
  }

  private buildEdges() {
    const visible = this.graph.edges.filter(e => this.nodeVisible(this.graph.nodes[e.a]) && this.nodeVisible(this.graph.nodes[e.b]));
    const pos = new Float32Array(visible.length * 6);
    const col = new Float32Array(visible.length * 6);
    const c = new THREE.Color();
    visible.forEach((e, i) => {
      const a = this.graph.nodes[e.a], b = this.graph.nodes[e.b];
      pos.set([a.x, a.y, a.z, b.x, b.y, b.z], i * 6);
      c.set(e.color);
      col.set([c.r, c.g, c.b, c.r, c.g, c.b], i * 6);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    if (this.edgesMesh) { this.scene.remove(this.edgesMesh); this.edgesMesh.geometry.dispose(); }
    else {
      const m = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.32, depthWrite: false });
      this.edgesMesh = new THREE.LineSegments(g, m);
      this.scene.add(this.edgesMesh);
      return;
    }
    this.edgesMesh.geometry = g;
  }

  // ── Filtering / search ─────────────────────────────────────
  private nodeVisible(n: GraphNode): boolean {
    if (this.filter !== 'all' && n.category !== this.filter && n.category !== 'user') return false;
    if (this.query && !n.label.toLowerCase().includes(this.query)) return false;
    return true;
  }

  setFilter(cat: NodeCategory | 'all') { this.filter = cat; this.applyVisibility(); }
  setSearch(q: string) { this.query = q.trim().toLowerCase(); this.applyVisibility(); }

  private applyVisibility() {
    this.graph.nodes.forEach((n, i) => {
      const vis = this.nodeVisible(n);
      const sp = this.sprites[i];
      sp.visible = vis;
      (sp.material as THREE.SpriteMaterial).opacity = vis ? 0.95 : 0;
    });
    this.buildEdges();
  }

  // ── Interaction ────────────────────────────────────────────
  private bindEvents() {
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', (e) => { this.dragging = true; this.autoRotate = false; this.lastX = e.clientX; this.lastY = e.clientY; });
    window.addEventListener('pointerup', () => { this.dragging = false; });
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      if (this.dragging) {
        this.az -= (e.clientX - this.lastX) * 0.005;
        this.pol = Math.max(0.15, Math.min(Math.PI - 0.15, this.pol - (e.clientY - this.lastY) * 0.005));
        this.lastX = e.clientX; this.lastY = e.clientY;
      }
    });
    el.addEventListener('wheel', (e) => { e.preventDefault(); this.targetDist = Math.max(50, Math.min(900, this.targetDist + e.deltaY * 0.25)); }, { passive: false });
    el.addEventListener('click', () => { const n = this.pick(); this.cb.onPick(n); });
    el.addEventListener('dblclick', () => { const n = this.pick(); if (n?.notePath) this.cb.onPick(n); });
  }

  private pick(): GraphNode | null {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.sprites.filter(s => s.visible), false);
    if (!hits.length) return null;
    return this.graph.nodes[(hits[0].object as THREE.Sprite).userData.index];
  }

  // ── Loop ───────────────────────────────────────────────────
  private updateCamera() {
    this.dist += (this.targetDist - this.dist) * 0.08;
    if (this.autoRotate) this.az += 0.0009;
    const x = this.dist * Math.sin(this.pol) * Math.sin(this.az);
    const y = this.dist * Math.cos(this.pol);
    const z = this.dist * Math.sin(this.pol) * Math.cos(this.az);
    this.camera.position.set(x, y, z);
    this.camera.lookAt(0, 0, 0);
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    this.updateCamera();
    // living background : slow parallax drift + gentle twinkle
    const t = performance.now();
    if (this.starfield) {
      this.starfield.rotation.y = t * 0.000012;
      (this.starfield.material as THREE.PointsMaterial).opacity = 0.45 + Math.sin(t * 0.0009) * 0.12;
    }
    // hover highlight
    if (!this.dragging) {
      const n = this.pick();
      const idx = n ? this.sprites.findIndex(s => s.userData.index === this.graph.nodes.indexOf(n)) : -1;
      if (idx !== this.hovered) {
        if (this.hovered >= 0) { const s = this.sprites[this.hovered]; s.scale.setScalar(s.userData.baseScale); }
        this.hovered = idx;
        this.cb.onHover(n);
        document.body.style.cursor = n ? 'pointer' : '';
      }
      if (idx >= 0) { const s = this.sprites[idx]; const b = s.userData.baseScale as number; const p = b * (1.25 + Math.sin(t * 0.006) * 0.08); s.scale.set(p, p, 1); }
    }
    this.composer.render();
  };

  resize() {
    const w = this.container.clientWidth || 800, h = this.container.clientHeight || 600;
    this.renderer.setSize(w, h, false);
    this.composer?.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  resetCamera() { this.targetDist = 220; this.az = 0.6; this.pol = 1.15; this.autoRotate = true; }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.composer?.dispose();
    this.renderer.dispose();
    this.glow.dispose();
    this.renderer.domElement.remove();
    document.body.style.cursor = '';
  }
}
