# 🌌 Galactic Brain MCP

[![Galactic Brain MCP — persistent memory for Claude Desktop & Claude Code](screenshots/banner.png)](screenshots/banner.png)

> **Fatigué que Claude oublie le contexte entre deux sessions ?**
> Galactic Brain transforme ton vault Obsidian en **mémoire augmentée** pour Claude Desktop et Claude Code : **49 outils** de recherche, raisonnement, anticipation et synthèse, sur une base TypeScript modulaire.

[![Node](https://img.shields.io/badge/node-%E2%89%A520-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![MCP](https://img.shields.io/badge/MCP-%40modelcontextprotocol%2Fsdk-7c5cff)](https://modelcontextprotocol.io/)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Obsidian](https://img.shields.io/badge/Obsidian-7C3AED?logo=obsidian&logoColor=white)](https://obsidian.md/)
[![Claude](https://img.shields.io/badge/Claude-Desktop%20%2F%20Code-D97757)](https://claude.ai/)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

---

## 🚀 Ce que tu peux faire avec Galactic Brain MCP

| Avant | Avec Galactic Brain |
|---|---|
| « Claude, j'ai bossé sur X la semaine dernière, tu te souviens ? » | `brain_brief depth:full` → rapport de situation en 1 call : commits, décisions, deadlines, threads stalled |
| « Est-ce que cette décision est cohérente avec ce que j'ai dit avant ? » | `brain_advise decision:"..."` → verdict GO/CAUTION/NO-GO + contradictions détectées |
| « Aide-moi à planifier mon sprint à partir de mes notes » | `sprint_plan` ou `brain_chain` — raisonnement séquentiel multi-étapes sur ton vault |
| « Quels sont les risques que je n'ai pas vus ? » | `brain_critic` — avocat du diable adversarial sur ton plan |
| « Anticipe ma semaine » | `brain_foresee` — deadlines à risque, threads qui meurent, décisions overdue |

**Pas une démo.** Utilisé quotidiennement, sur une base de code refondue (v15) propre et testée.

---

## 🧠 Qu'est-ce que c'est

Galactic Brain MCP est un serveur [Model Context Protocol](https://modelcontextprotocol.io/) qui transforme un vault Obsidian en **mémoire augmentée** pour Claude. Il indexe tes repos GitHub, tes notes, tes décisions et tes objectifs, et expose tout ça via **49 outils** — recherche BM25, raisonnement multi-hop, anticipation, stress-test de décisions, synthèse multi-source, navigation du code source local, et plus.

> **v15 — refonte modulaire.** Les versions v5→v14.1 avaient accumulé 114 outils dans un monolithe de ~5900 lignes, avec beaucoup de redondance et une couche d'« apprentissage » jamais exploitée. La v15 ramène ça à **49 outils** ciblés, un **renderer partagé** (rendu visuel cohérent), une architecture **TypeScript modulaire**, et une couche de télémétrie honnête. Voir [`REFONTE-AUDIT.md`](REFONTE-AUDIT.md).

## 🏗️ Architecture

```
src/
├─ core/          Couche partagée (zéro logique d'outil)
│  ├─ config · vault (path-safety, IO) · markdown (frontmatter, BM25 tokenizer)
│  ├─ search (Okapi BM25) · improvements · satellites · decisions · events
│  ├─ reasoning (reason / deepReason) · repos-fs (code local) · git
├─ render/        LE renderer partagé — h1/h2/kpis/table/bar/sparkline/callout/badge
├─ registry.ts    Registre explicite des outils + gbCall (appels inter-outils)
├─ tools/         Une famille par fichier
│  ├─ read · repo · notes · improvements · analysis
│  └─ brain · planning · sync · meta
└─ index.ts       Bootstrap : enregistre les familles
```

**Familles d'outils (49)** : lecture (9) · repo & filesystem (5) · notes (7) · backlog (4) · analyse (5) · **brain flagship (8)** · planning (3) · auto-sync (5) · méta & hygiène (3).

### 🌟 Les 8 outils « flagship »

| Outil | Rôle |
|---|---|
| `brain_brief` | Situation report proactif (commits, urgences, action prioritaire, momentum) en 1 call |
| `brain_now` | Quoi faire dans X minutes — énergie × priorité × momentum × deadline / effort |
| `brain_pack` | Bundle de contexte dense sur un sujet : notes, décisions, improvements, warnings |
| `brain_foresee` | Anticipation N jours : deadlines à risque, threads qui meurent, décisions overdue |
| `brain_chain` | Raisonnement séquentiel : grounding → contexte → analyse → synthèse |
| `brain_advise` | Stress-test d'une décision → verdict GO / CAUTION / NO-GO + watchpoints |
| `brain_critic` | Avocat du diable : faiblesses, suppositions cachées, alternatives ignorées |
| `brain_synthesize` | Synthèse narrative multi-source sur un topic (état / évolution / décisions / risques) |

## 📦 Quick Start

### Prérequis

- Node.js ≥ 20
- [Obsidian](https://obsidian.md/) avec un vault
- [Claude Desktop](https://claude.ai/download) ou Claude Code
- Le plugin Obsidian Galactic Brain (génère `_mcp_export.json` dans le vault)

### Installation & build

```bash
git clone https://github.com/Abdoulrazack1/galactic-brain-mcp.git
cd galactic-brain-mcp
npm install
npm run build   # tsc : src/ → dist/
```

### Configurer Claude Desktop

Édite `%APPDATA%\Claude\claude_desktop_config.json` (Windows) ou
`~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) :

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

Redémarre Claude Desktop. Les **49 outils** apparaissent dans le menu MCP.

> Pour naviguer le code source de tes repos locaux (`repo mode:tree|file|grep|meta`), définis `GALACTIC_REPOS_BASE` vers le dossier qui contient tes projets.

## 🔁 Activer l'auto-sync

Le système de hooks + auto-push transforme Galactic Brain d'un brain **passif** en un brain **alimenté en continu** par tes sessions Claude.

### 1) Hooks Claude Code — `~/.claude/settings.json`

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

Le hook `Edit/Write` logge dans `_brain/events.jsonl` ; le hook `Stop` met à jour `_handoff.json` (en **préservant** un `next` posé via `session_handoff save`).

### 2) Task Scheduler (Windows)

```powershell
& "C:\chemin\vers\dist\scripts\register-task.ps1"
```

→ Push automatique du vault toutes les 30 min vers ton repo GitHub privé.

## 🚀 Utilisation

- **Reprise de session** : `brain_brief depth:full`
- **Avant une décision** : `brain_advise decision:"..."`
- **Question complexe** : `brain_chain question:"..."`
- **Quoi faire maintenant** : `brain_now minutes:60`
- **Fin de journée** : `gb_sync` (ingest + commit + push)

## 🗂️ Structure du repo

```
galactic-brain-mcp/
├── src/                      # Source TypeScript (canonique)
│   ├── core/ render/ tools/  # cf. Architecture
│   └── index.ts              # Bootstrap
├── dist/                     # Build (tsc) — pointé par la config MCP
│   ├── index.js
│   ├── hooks/gb-hook.mjs     # Hook handler Claude Code (edit + stop)
│   └── scripts/              # auto-push.ps1 + register-task.ps1
├── REFONTE-AUDIT.md          # Audit 114→49 (décisions de refonte)
├── package.json · tsconfig.json
└── README.md
```

## 🛠️ Stack

- **`@modelcontextprotocol/sdk`** — protocole MCP
- **`zod`** — validation des inputs des outils
- **BM25 custom** (Okapi, k1=1.5, b=0.75, phrase boost +4, bigram +1.5) — recherche
- **TypeScript strict + NodeNext**, build `tsc`, renderer partagé pour un rendu cohérent
- **Vault Obsidian** comme storage — markdown, JSON, JSONL append-only

## 📊 Stats

| Métrique | Valeur |
|---|---|
| Outils | **49** (depuis 114) |
| Modules source | core (12) · render · registry · tools (9 familles) |
| API payantes | **0** |
| Dépendances runtime | 2 (`@mcp/sdk`, `zod`) |

## 🆚 Pourquoi pas un autre serveur MCP ?

| Solution | Outils | Mémoire persistante | Code local | API payante |
|---|---|---|---|---|
| **Galactic Brain MCP** | **49** ciblés | ✅ Vault Obsidian git-versionné | ✅ tree/grep/meta | ❌ 0 |
| `mcp-server-memory` officiel | ~10 | ⚠️ JSON local | ❌ | ❌ |
| Mem0 / Letta | variable | ✅ | ❌ | ✅ payant |

Le choix d'Obsidian comme storage = **portabilité totale** (markdown), versioning gratuit (git), et un client de lecture/édition déjà excellent.

## 🤝 Contribuer

Voir [CONTRIBUTING.md](CONTRIBUTING.md). Projet personnel, mais issues et PRs bienvenues — ajout d'un outil, fix BM25, port macOS/Linux du Task Scheduler, etc.

## 📜 Licence

MIT.

## 🔗 Liens

- **Auteur** : [@Abdoulrazack1](https://github.com/Abdoulrazack1)
- **Liste de serveurs MCP** : [awesome-mcp-servers](https://github.com/wong2/awesome-mcp-servers)
