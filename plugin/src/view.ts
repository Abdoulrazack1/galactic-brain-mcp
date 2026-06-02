import { ItemView, WorkspaceLeaf, TFile, Notice } from 'obsidian';
import type { GalacticBrainPlugin } from './main';
import type { ExportData, GraphNode, NodeCategory } from './types';
import { buildGraph, COLORS, VaultExtras } from './graph';
import { GalaxyScene } from './scene';

export const VIEW_TYPE = 'galactic-brain-view';

const CHIPS: Array<{ key: NodeCategory | 'all'; label: string; color: number }> = [
  { key: 'all', label: 'Tout', color: 0xffffff },
  { key: 'repo', label: 'Repos', color: COLORS.repo },
  { key: 'stack', label: 'Stack', color: COLORS.stack },
  { key: 'topic', label: 'Topics', color: COLORS.topic },
  { key: 'claude', label: 'Claude', color: COLORS.claude },
];

const norm = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, '');

export class GalacticView extends ItemView {
  private scene: GalaxyScene | null = null;
  private host!: HTMLElement;
  private info!: HTMLElement;
  private resizeObs?: ResizeObserver;

  constructor(leaf: WorkspaceLeaf, private plugin: GalacticBrainPlugin) { super(leaf); }

  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return 'Galactic Brain'; }
  getIcon() { return 'sparkles'; }

  async onOpen() {
    const root = this.contentEl;
    root.empty();
    root.addClass('gb-root');

    this.host = root.createDiv({ cls: 'gb-canvas-host' });

    const data = await this.loadExport();
    if (!data) {
      root.createDiv({ cls: 'gb-empty', text: '⚠️ Export introuvable. Lance la synchro Galactic Brain dans Obsidian, puis rouvre cette vue.' });
      return;
    }

    const extras = this.scanClaudeSatellites(data);
    const graph = buildGraph(data, extras);
    this.scene = new GalaxyScene(this.host, graph, {
      onPick: (n) => this.onPick(n),
      onHover: (n) => this.showInfo(n, true),
    });

    this.buildChrome(root, data, graph.nodes.length);

    this.resizeObs = new ResizeObserver(() => this.scene?.resize());
    this.resizeObs.observe(this.host);
  }

  async onClose() {
    this.resizeObs?.disconnect();
    this.scene?.dispose();
    this.scene = null;
  }

  // ── Data ───────────────────────────────────────────────────
  private async loadExport(): Promise<ExportData | null> {
    const path = this.plugin.settings.mcpExportPath;
    try {
      if (!(await this.app.vault.adapter.exists(path))) return null;
      return JSON.parse(await this.app.vault.adapter.read(path)) as ExportData;
    } catch (e) {
      console.error('[Galactic Brain] export load failed', e);
      return null;
    }
  }

  /** Scan GalacticBrain/_claude/<repo>/*.md and attach to matching repos. */
  private scanClaudeSatellites(data: ExportData): VaultExtras {
    const byRepo = new Map<string, Array<{ label: string; path: string }>>();
    // Map normalised folder name → canonical repo name from the export.
    const repoByNorm = new Map<string, string>();
    for (const r of data.repos) repoByNorm.set(norm(r.name), r.name);

    for (const f of this.app.vault.getMarkdownFiles()) {
      const p = f.path.replace(/\\/g, '/');
      const m = p.match(/_claude\/([^/]+)\//);
      if (!m) continue;
      const repoName = repoByNorm.get(norm(m[1]));
      if (!repoName) continue; // orphan folder (e.g. "ordi") → skip
      const label = f.basename.replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/-/g, ' ').slice(0, 42);
      if (!byRepo.has(repoName)) byRepo.set(repoName, []);
      byRepo.get(repoName)!.push({ label: label || f.basename, path: f.path });
    }
    return { claudeByRepo: byRepo };
  }

  // ── Chrome (overlay UI) ────────────────────────────────────
  private buildChrome(root: HTMLElement, data: ExportData, nodeCount: number) {
    // Top bar : chips + search + count + reset
    const top = root.createDiv({ cls: 'gb-topbar' });
    const chipWrap = top.createDiv({ cls: 'gb-chips' });
    const chipEls: HTMLElement[] = [];
    CHIPS.forEach((c, i) => {
      const b = chipWrap.createEl('button', { cls: 'gb-chip', text: c.label });
      b.style.setProperty('--gb-chip', '#' + c.color.toString(16).padStart(6, '0'));
      if (i === 0) b.addClass('is-active');
      b.onclick = () => {
        chipEls.forEach(e => e.removeClass('is-active'));
        b.addClass('is-active');
        this.scene?.setFilter(c.key);
      };
      chipEls.push(b);
    });

    const search = top.createEl('input', { cls: 'gb-search', attr: { placeholder: 'Rechercher une étoile…' } });
    search.oninput = () => this.scene?.setSearch(search.value);

    const meta = top.createDiv({ cls: 'gb-count' });
    meta.setText(`${nodeCount} nœuds`);

    const reset = top.createEl('button', { cls: 'gb-reset', text: '⟲' });
    reset.setAttr('aria-label', 'Recentrer');
    reset.onclick = () => this.scene?.resetCamera();

    // Legend
    const legend = root.createDiv({ cls: 'gb-legend' });
    legend.createDiv({ cls: 'gb-legend-title', text: '✦ Galaxie' });
    const rows: Array<[number, string, string]> = [
      [COLORS.user, data.github_username, 'toi'],
      [COLORS.repo, 'Repos', 'tes projets'],
      [COLORS.stack, 'Stack', 'technos par repo'],
      [COLORS.topic, 'Topics', 'thèmes partagés'],
      [COLORS.claude, 'Claude', 'notes créées par l\'IA'],
    ];
    for (const [col, name, desc] of rows) {
      const r = legend.createDiv({ cls: 'gb-legend-row' });
      const dot = r.createSpan({ cls: 'gb-dot' });
      dot.style.background = '#' + col.toString(16).padStart(6, '0');
      r.createSpan({ cls: 'gb-legend-name', text: name });
      r.createSpan({ cls: 'gb-legend-desc', text: '— ' + desc });
    }
    legend.createDiv({ cls: 'gb-legend-hint', text: 'Glisser = orbiter · molette = zoom · clic = ouvrir' });

    // Info panel (hidden until hover/click)
    this.info = root.createDiv({ cls: 'gb-info' });
  }

  private showInfo(n: GraphNode | null, hover: boolean) {
    if (!this.info) return;
    if (!n) { if (hover) this.info.removeClass('is-visible'); return; }
    this.info.empty();
    this.info.addClass('is-visible');
    const head = this.info.createDiv({ cls: 'gb-info-head' });
    const dot = head.createSpan({ cls: 'gb-dot' });
    dot.style.background = '#' + n.color.toString(16).padStart(6, '0');
    head.createSpan({ cls: 'gb-info-title', text: n.label });
    if (n.meta) this.info.createDiv({ cls: 'gb-info-meta', text: n.meta });
    if (n.notePath) this.info.createDiv({ cls: 'gb-info-cta', text: 'Clic → ouvrir la note ↗' });
  }

  private async onPick(n: GraphNode | null) {
    this.showInfo(n, false);
    if (n?.notePath) {
      const f = this.app.vault.getAbstractFileByPath(n.notePath);
      if (f instanceof TFile) {
        await this.app.workspace.getLeaf('tab').openFile(f);
      } else {
        new Notice(`Note introuvable : ${n.notePath}`);
      }
    }
  }
}
