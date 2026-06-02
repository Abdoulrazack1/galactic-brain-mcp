import { ItemView, WorkspaceLeaf, TFile, Notice } from 'obsidian';
import type { GalacticBrainPlugin } from './main';
import type { ExportData, GraphNode, NodeCategory } from './types';
import { buildGraph, COLORS } from './graph';
import { GalaxyScene } from './scene';

export const VIEW_TYPE = 'galactic-brain-view';

const CHIPS: Array<{ key: NodeCategory | 'all'; label: string; color: number }> = [
  { key: 'all', label: 'Tout', color: 0xffffff },
  { key: 'repo', label: 'Repos', color: COLORS.repo },
  { key: 'stack', label: 'Stack', color: COLORS.stack },
  { key: 'topic', label: 'Topics', color: COLORS.topic },
];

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

    const graph = buildGraph(data);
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
