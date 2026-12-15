# Galactic Brain MCP

Un serveur [MCP](https://modelcontextprotocol.io/) qui donne à Claude (Desktop ou Code) une mémoire persistante, en s'appuyant sur un vault Obsidian. Claude oublie tout entre deux sessions ; ici, mes notes, mes décisions, mes objectifs et l'état de mes repos GitHub restent lisibles en markdown, et Claude peut les chercher, les croiser et les mettre à jour.

![Galactic Brain MCP](screenshots/banner.png)

Le serveur expose 49 outils : recherche, lecture de notes et de repos, backlog d'améliorations, analyse, planification, synchronisation, et une famille « brain » qui fait du raisonnement sur le vault. Il est écrit en TypeScript, n'a que deux dépendances (`@modelcontextprotocol/sdk` et `zod`) et n'appelle aucune API payante.

## Exemples d'usage

| Je veux... | J'appelle |
|---|---|
| reprendre une session où je l'avais laissée | `brain_brief depth:full` : commits récents, décisions, échéances, sujets qui stagnent |
| savoir si une décision est cohérente avec les précédentes | `brain_advise decision:"..."` : verdict GO / CAUTION / NO-GO et contradictions repérées |
| une critique de mon plan | `brain_critic` : faiblesses, hypothèses cachées, alternatives écartées |
| voir ce qui arrive | `brain_foresee` : échéances à risque, fils qui s'éteignent, décisions en retard |
| savoir quoi faire dans une heure | `brain_now minutes:60` : pondère énergie, priorité, élan, échéance et effort |
| raisonner sur une question complexe | `brain_chain question:"..."` : contexte, analyse, synthèse, en étapes |

Les autres outils « brain » sont `brain_pack` (un paquet de contexte sur un sujet) et `brain_synthesize` (une synthèse sur plusieurs sources).

## Installer

Il faut Node 20, un vault Obsidian, Claude Desktop ou Claude Code, et le plugin Obsidian du dossier `plugin/`, qui écrit `_mcp_export.json` dans le vault.

```bash
git clone https://github.com/Abdoulrazack1/galactic-brain-mcp.git
cd galactic-brain-mcp
npm install
npm run build
```

Puis déclarer le serveur dans `claude_desktop_config.json` (`%APPDATA%\Claude\` sous Windows, `~/Library/Application Support/Claude/` sous macOS) :

```json
{
  "mcpServers": {
    "galactic-brain": {
      "command": "node",
      "args": ["C:\\chemin\\vers\\galactic-brain-mcp\\dist\\index.js"],
      "env": {
        "GALACTIC_VAULT_PATH": "C:\\chemin\\vers\\Obsidian Vault"
      }
    }
  }
}
```

Redémarrer Claude Desktop. Pour que l'outil `repo` (arborescence, fichier, grep, métadonnées) puisse parcourir mes projets locaux, `GALACTIC_REPOS_BASE` doit pointer vers le dossier qui les contient.

## Alimenter le vault automatiquement

Sans ça, le vault ne change que quand je le remplis. Deux éléments le font évoluer pendant mes sessions.

**Hooks Claude Code**, dans `~/.claude/settings.json` : après chaque édition, `gb-hook.mjs edit` ajoute une ligne à `_brain/events.jsonl` ; à la fin d'une session, `gb-hook.mjs stop` met à jour `_handoff.json` sans écraser un `next` posé avec `session_handoff save`.

```json
{
  "hooks": {
    "PostToolUse": [{
      "matcher": "Edit|Write|NotebookEdit|MultiEdit",
      "hooks": [{ "type": "command", "command": "node \"C:\\\\chemin\\\\vers\\\\dist\\\\hooks\\\\gb-hook.mjs\" edit", "timeout": 10 }]
    }],
    "Stop": [{
      "matcher": "",
      "hooks": [{ "type": "command", "command": "node \"C:\\\\chemin\\\\vers\\\\dist\\\\hooks\\\\gb-hook.mjs\" stop", "timeout": 15 }]
    }]
  }
}
```

**Tâche planifiée Windows**, pour pousser le vault vers un repo GitHub privé toutes les 30 minutes :

```powershell
& "C:\chemin\vers\dist\scripts\register-task.ps1"
```

En fin de journée, `gb_sync` fait l'ingestion, le commit et le push d'un coup.

## Comment c'est construit

```
src/
  core/        config, accès au vault, markdown (frontmatter, tokenizer), recherche BM25,
               décisions, événements, raisonnement, lecture de repos locaux, git
  render/      le rendu partagé des réponses (titres, tableaux, barres, badges)
  registry.ts  registre des outils ; permet à un outil d'en appeler un autre (gbCall)
  tools/       une famille d'outils par fichier
  index.ts     démarrage
dist/          résultat de `tsc`, c'est ce que Claude lance
plugin/        plugin Obsidian
```

La recherche est un BM25 écrit à la main (k1 = 1,5, b = 0,75, bonus pour les phrases exactes et les bigrammes). Le stockage, c'est le vault lui-même : du markdown, du JSON, et du JSONL en ajout seul. Je l'ai choisi parce que c'est lisible sans outil, versionnable avec git, et qu'Obsidian sert déjà d'éditeur.

Ce dépôt a eu jusqu'à 114 outils dans un seul fichier de près de 6000 lignes, avec beaucoup de doublons et une couche d'« apprentissage » que rien n'exploitait. La refonte l'a ramené à 49 outils, en modules TypeScript. Le raisonnement est dans [`REFONTE-AUDIT.md`](REFONTE-AUDIT.md).

## Contribuer

C'est un projet personnel, mais les issues et les pull requests sont les bienvenues. Voir [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

MIT.
