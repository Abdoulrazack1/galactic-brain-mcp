import { Plugin, WorkspaceLeaf, PluginSettingTab, Setting } from 'obsidian';
import { GalacticView, VIEW_TYPE } from './view';

export interface GalacticBrainSettings {
  mcpExportPath: string;
}

const DEFAULT_SETTINGS: GalacticBrainSettings = {
  mcpExportPath: 'GalacticBrain/_mcp_export.json',
};

export class GalacticBrainPlugin extends Plugin {
  settings: GalacticBrainSettings = DEFAULT_SETTINGS;

  async onload() {
    await this.loadSettings();

    this.registerView(VIEW_TYPE, (leaf: WorkspaceLeaf) => new GalacticView(leaf, this));

    this.addRibbonIcon('sparkles', 'Galactic Brain', () => this.activateView());
    this.addCommand({
      id: 'open-galactic-brain',
      name: 'Ouvrir la galaxie',
      callback: () => this.activateView(),
    });

    this.addSettingTab(new GalacticBrainSettingTab(this));
  }

  onunload() {
    this.app.workspace.detachLeavesOfType(VIEW_TYPE);
  }

  async activateView() {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = workspace.getLeaf('tab');
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    workspace.revealLeaf(leaf);
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }
}

class GalacticBrainSettingTab extends PluginSettingTab {
  constructor(private plug: GalacticBrainPlugin) { super(plug.app, plug); }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    new Setting(containerEl)
      .setName('Chemin de l\'export MCP')
      .setDesc('Fichier _mcp_export.json généré dans le vault (relatif à la racine du vault).')
      .addText(t => t
        .setPlaceholder('GalacticBrain/_mcp_export.json')
        .setValue(this.plug.settings.mcpExportPath)
        .onChange(async (v) => { this.plug.settings.mcpExportPath = v.trim() || DEFAULT_SETTINGS.mcpExportPath; await this.plug.saveSettings(); }));
  }
}

export default GalacticBrainPlugin;
