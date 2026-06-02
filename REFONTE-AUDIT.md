# 🌌 Galactic Brain — Audit de refonte (Phase 1)

> Audit des **114 outils** de `dist/index.js` (v14.1, 5961 lignes).
> Objectif : passer de **114 → ~38 outils**, plus malins, mieux nourris, au rendu cohérent.
> Date : 2026-06-02.

---

## 0. Méthode

Pour chaque outil j'ai croisé : **description**, **taille du handler** (proxy de logique réelle vs template), et **lecture du corps** pour les grappes critiques (raisonnement, reprise de session, learning). Verdict en 3 valeurs :

- **GARDER** — fait un vrai travail, pas de doublon proche.
- **FUSIONNER → X** — la logique est réelle mais doit devenir un *mode* d'un outil canonique.
- **TUER** — décoratif, périmé, ou subsumé sans perte.

---

## 1. Verdicts globaux

| Verdict | Nombre |
|---|---|
| GARDER | ~38 |
| FUSIONNER | ~55 |
| TUER | ~21 |

**Constat clé** : le code n'est **pas creux côté implémentation** — la majorité des outils opèrent sur de vraies données (improvements, goals, repos, décisions, satellites). Les 4 vrais maux sont :

1. **Redondance** — 4 outils « quoi faire », 4 « raisonner », 6 « reprise de session », 4 « recherche ». Ça dilue au lieu d'ajouter.
2. **Profondeur en trompe-l'œil** — `reason`/`brain_chain` enrobent du *keyword-overlap* d'emojis et appellent ça « raisonnement multi-hop ». Impressionnant à l'écran, mince en substance. **C'est ça le « creux » ressenti.**
3. **Boucle d'apprentissage morte** — `events.jsonl` (958 events) → `learned.json` n'est **jamais consolidé** (`brain_stats` confirme : 0 routing appris, 0 consolidation). Tout le sous-système `feedback`/`calibrate`/`adaptive_score`/`time_log`/`brain_consolidate`/`brain_learned` est aspirationnel.
4. **Zéro renderer partagé** — chaque handler bricole son Markdown (`parts.push(...)`) → 114 conventions d'emoji/titres différentes → incohérence visuelle.

---

## 2. Tableau complet par famille

### 🟢 Cœur lecture (garder presque tel quel)
| Outil | Lignes | Verdict | Note |
|---|---|---|---|
| `user_summary` | 12 | **GARDER** | Entrée cheap. |
| `list_repos` | 23 | **GARDER** | |
| `get_repo_summary` | 14 | **GARDER** | |
| `get_repo_section` | 18 | **GARDER** | |
| `get_repo_full` | 10 | **GARDER** | |
| `search_brain` | 13 | **GARDER** ⭐ | BM25 réel — le moteur de recherche canonique. |
| `get_stack` | 19 | **GARDER** | |
| `get_topics` | 15 | **GARDER** | |
| `read_note` | 14 | **GARDER** | |
| `outline` | 20 | FUSIONNER → `read_note` (mode `headings_only`) | |
| `micro_search` | 15 | FUSIONNER → `search_brain` | Doublon. |
| `semantic_recall` | 58 | FUSIONNER → `search_brain` (mode `semantic`) | |
| `concept_search` | 47 | FUSIONNER → `search_brain` (mode `concept`) | |

### 🟢 Accès repo profond
| Outil | Lignes | Verdict | Note |
|---|---|---|---|
| `repo_tree` | 35 | FUSIONNER → **`repo`** (mode `tree`) | |
| `repo_file` | 42 | FUSIONNER → **`repo`** (mode `file`) | |
| `repo_grep` | 72 | FUSIONNER → **`repo`** (mode `grep`) | |
| `repo_meta` | 100 | FUSIONNER → **`repo`** (mode `meta`) | Un seul outil `repo` à 4 modes. |
| `repo_health` | 37 | **GARDER** | Score de santé réel. |
| `compare_repos` | 36 | **GARDER** | Side-by-side 10 dimensions, utile. |
| `find_similar_repos` | 27 | **GARDER** | |
| `cross_repo_insights` | 28 | **GARDER** | Vue portfolio. |

### 🟡 Écriture & notes
| Outil | Lignes | Verdict | Note |
|---|---|---|---|
| `create_satellite_note` | 26 | **GARDER** | Écriture générique canonique. |
| `add_conversation` | 29 | FUSIONNER → `create_satellite_note` (kind=conversation) | |
| `add_reflection` | 30 | FUSIONNER → `create_satellite_note` (kind=reflection) | |
| `update_satellite` | 41 | **GARDER** | |
| `delete_satellite` | 36 | **GARDER** | Garde-fou _claude/ only. |
| `list_satellites` | 41 | **GARDER** | |
| `save_session` | 40 | **GARDER** | Double-write Suivi + satellite. |
| `quick_note` | 34 | **GARDER** | Capture rapide. |
| `bookmark` | 29 | FUSIONNER → `quick_note` (kind=bookmark) | |
| `vault_stats` | 50 | **GARDER** | |

### 🟡 Backlog / improvements
| Outil | Lignes | Verdict | Note |
|---|---|---|---|
| `add_improvement` | 32 | **GARDER** | |
| `check_improvement` | 24 | **GARDER** | |
| `bulk_check` | 57 | FUSIONNER → `check_improvement` (batch) | |
| `list_improvements` | 21 | **GARDER** | |
| `delete_improvement` | 22 | **GARDER** | |

### 🟡 Planning / todo (3 systèmes todo qui se chevauchent !)
| Outil | Lignes | Verdict | Note |
|---|---|---|---|
| `goals` | 44 | **GARDER** | Objectifs long-terme + deadline. |
| `task` | 54 | FUSIONNER → `goals` (type=multi-step) | `task` vs `goals` vs `improvements` = 3 todo. |
| `deadlines` | 22 | FUSIONNER → `brain_foresee` / `goals` | |
| `sprint_plan` | 58 | **GARDER** | Planif réelle. |
| `decision` | 29 | **GARDER** | Journal de décisions. |
| `estimate` | 25 | FUSIONNER → `add_improvement` (estim. auto) | |
| `time_log` | 32 | **TUER** | Boucle de calibration morte (voir §3). |

### 🔴 Reprise de session — 6→1 (la pire grappe)
| Outil | Lignes | Verdict | Note |
|---|---|---|---|
| `brain_brief` | 143 | **GARDER** ⭐ | Le vaisseau-amiral. Absorbe tout ci-dessous. |
| `daily_brief` | 28 | FUSIONNER → `brain_brief` | |
| `morning_routine` | 46 | FUSIONNER → `brain_brief` | |
| `wake_up` | 46 | FUSIONNER → `brain_brief` | |
| `since_last_visit` | 23 | FUSIONNER → `brain_brief` | |
| `whats_new` | 54 | FUSIONNER → `brain_brief` | |
| `gb_diff_since_last_session` | ~30 | FUSIONNER → `brain_brief` | |
| `pulse` | 20 | FUSIONNER → `brain_brief` | |
| `digest` | 28 | FUSIONNER → `brain_brief` (mode=period) | |
| `recall_thread` | 34 | FUSIONNER → `brain_brief` | |
| `heatmap` | 38 | FUSIONNER → `brain_brief` (section) | |
| `brain_momentum` | 80 | FUSIONNER → `brain_brief` (section momentum) | |
| `weekly_report` | 50 | FUSIONNER → `brain_brief` (mode=week) | |
| `get_recent_activity` | 19 | FUSIONNER → `brain_brief` | |

### 🔴 « Quoi faire » — 6→1
| Outil | Lignes | Verdict | Note |
|---|---|---|---|
| `brain_now` | 90 | **GARDER** ⭐ | Multi-facteur réel (énergie×prio×momentum×deadline/effort). |
| `prioritize` | 29 | FUSIONNER → `brain_now` | |
| `next_action` | 45 | FUSIONNER → `brain_now` | |
| `recommend` | 27 | FUSIONNER → `brain_now` | |
| `explain_score` | 65 | FUSIONNER → `brain_now` (mode verbose) | |
| `adaptive_score` | 36 | **TUER** | Dépend de la calibration morte. |
| `focus_session` | 52 | FUSIONNER → `brain_now` (mode focus) | |

### 🔴 Raisonnement — 9→3
| Outil | Lignes | Verdict | Note |
|---|---|---|---|
| `brain_chain` | 75 | **GARDER** ⭐ | Chaîne séquentielle (absorbe reason/deep_reason). |
| `reason` | 79 | FUSIONNER → `brain_chain` | Keyword-overlap maquillé. |
| `deep_reason` | 84 | FUSIONNER → `brain_chain` | |
| `understand` | 227 | FUSIONNER → `brain_chain` (router parallèle) | Gros, mais doublon de brain_chain/orchestrate. |
| `intent` | 58 | FUSIONNER → `brain_chain` / `brain_brief` | |
| `brain_orchestrate` | 68 | FUSIONNER → `brain_chain` (mode goal-driven) | |
| `brain_advise` | 94 | **GARDER** ⭐ | Aide à la décision. |
| `brain_critic` | 41 | **GARDER** | Défie une idée. |
| `brain_explain` | 51 | FUSIONNER → `brain_pack` | « Tout sur X » = pack. |

### 🔴 Synthèse / briefing
| Outil | Lignes | Verdict | Note |
|---|---|---|---|
| `brain_pack` | 99 | **GARDER** ⭐ | Bundle dense (absorbe compose_brief). |
| `compose_brief` | 34 | FUSIONNER → `brain_pack` | Sous-ensemble. |
| `brain_synthesize` | 61 | **GARDER** | |
| `insight_summary` | 119 | FUSIONNER → `brain_synthesize` | |
| `auto_summary` | 35 | FUSIONNER → `brain_synthesize` | |
| `brain_speak` | 51 | FUSIONNER → `brain_synthesize` (mode narratif) | Reformulation prose. |
| `brain_map` | 55 | **GARDER** | Vue graphe (distinct). |

### 🔴 Anticipation / analyse
| Outil | Lignes | Verdict | Note |
|---|---|---|---|
| `brain_foresee` | 95 | **GARDER** ⭐ | Risques à 7j, réel. |
| `anomaly` | 29 | FUSIONNER → `brain_foresee` | |
| `what_if` | 41 | **GARDER** | Simulation backlog, distinct. |
| `pattern_learn` | 41 | **GARDER** | Biais comportementaux, réel. |
| `hypothesis` | 43 | **GARDER** | Prédictions vérifiables. |
| `contradiction_check` | 128 | **GARDER** | Pour/contre réel. |
| `extract_claims` | 230 | FUSIONNER → `contradiction_check` | Brique interne. |
| `assert` | 30 | FUSIONNER → `contradiction_check` (verdict 1-claim) | |
| `brain_resolve` | 50 | FUSIONNER → `contradiction_check` | |

### 🔴 Hygiène vault — 7→1
| Outil | Lignes | Verdict | Note |
|---|---|---|---|
| **`vault_hygiene`** (nouveau) | — | **GARDER** | Un outil, plusieurs checks. |
| `find_duplicates` | 105 | FUSIONNER → `vault_hygiene` | |
| `dedup_check` | 42 | FUSIONNER → `vault_hygiene` | |
| `cluster_improvements` | 55 | FUSIONNER → `vault_hygiene` | |
| `link_satellites` | 25 | FUSIONNER → `vault_hygiene` | |
| `auto_link` | 30 | FUSIONNER → `vault_hygiene` | |
| `tag_suggest` | 22 | FUSIONNER → `vault_hygiene` | |
| `consolidation_audit` | 52 | FUSIONNER → `vault_hygiene` | |
| `auto_fix` | 44 | FUSIONNER → `vault_hygiene` (propose improvements) | |

### 🔵 Sync (garder le noyau)
| Outil | Lignes | Verdict | Note |
|---|---|---|---|
| `gb_sync` | 15 | **GARDER** | |
| `gb_push` | 31 | **GARDER** | |
| `gb_pull` | 17 | **GARDER** | |
| `gb_session_ingest` | 151 | **GARDER** | |
| `session_handoff` | 31 | **GARDER** | Pointeur de fil (à muscler — voir §4). |

### ⚫ Diagnostic / méta
| Outil | Lignes | Verdict | Note |
|---|---|---|---|
| `brain_stats` | 51 | **GARDER** | Diagnostic. |
| `introspect` | 42 | FUSIONNER → `brain_stats` | Catalogue (périmé : dit « 77 outils »). |
| `cache_status` | 20 | **TUER** | Debug interne. |
| `dry_run` | 31 | **TUER** | Méta peu utilisé. |
| `pref` | 23 | **GARDER** | Préférences. |

### ⚫ Boucle d'apprentissage morte (cf §3)
| Outil | Lignes | Verdict |
|---|---|---|
| `feedback` | 29 | **TUER** (ou reconstruire) |
| `calibrate` | 45 | **TUER** |
| `adaptive_score` | 36 | **TUER** |
| `brain_consolidate` | 112 | **TUER** (ou reconstruire) |
| `brain_learned` | 92 | **TUER** |
| `time_log` | 32 | **TUER** |

---

## 3. Le cas de la boucle d'apprentissage

Conçue ainsi : `time_log` (heures réelles) → `calibrate` (ratios) → `adaptive_score` (priorités ajustées) ; en parallèle `feedback` → `brain_consolidate` → `learned.json` → fast-path dans `understand`.

**Pourquoi c'est mort** : la boucle exige une **discipline manuelle** (loguer son temps, donner du feedback de routing) que personne ne tient. Résultat : `brain_stats` = 0 routing appris, 0 consolidation, lexique vide, 958 events jamais distillés.

**Recommandation** : **tuer la boucle manuelle**. Si on veut de l'adaptatif en Phase 3, le reconstruire sur un signal **passif** déjà présent (les `_logEvent` automatiques + l'historique git/commits), sans rien demander à l'utilisateur.

---

## 4. Ce qu'il faut rendre VRAIMENT intelligent (Phase 3)

- **`brain_brief`** : aujourd'hui le « fil laissé » est codé en dur `_(à définir par la prochaine session)_`. → `session_handoff` doit écrire un vrai résumé exploitable, et `brain_brief` le lire.
- **`brain_chain`/`reason`** : remplacer le keyword-overlap par un vrai pipeline (recherche → extraction de faits → synthèse argumentée), ou assumer que c'est un *assembleur de contexte* et arrêter de le vendre comme du raisonnement.
- **Priorisation (`brain_now`)** : déjà la plus solide — la garder comme modèle de référence pour les autres.

---

## 5. Liste cible (~38 outils)

**Lecture (9)** : `user_summary` · `list_repos` · `get_repo_summary` · `get_repo_section` · `get_repo_full` · `search_brain` · `get_stack` · `get_topics` · `read_note`
**Repo (4)** : `repo` (tree/file/grep/meta) · `repo_health` · `compare_repos` · `find_similar_repos`
**Portfolio (1)** : `cross_repo_insights`
**Notes (7)** : `create_satellite_note` · `update_satellite` · `delete_satellite` · `list_satellites` · `save_session` · `quick_note` · `vault_stats`
**Backlog (4)** : `add_improvement` · `check_improvement` · `list_improvements` · `delete_improvement`
**Planning (3)** : `goals` · `sprint_plan` · `decision`
**Flagship brain (8)** : `brain_brief` · `brain_now` · `brain_pack` · `brain_foresee` · `brain_chain` · `brain_advise` · `brain_critic` · `brain_synthesize`
**Analyse (5)** : `what_if` · `pattern_learn` · `hypothesis` · `contradiction_check` · `brain_map`
**Hygiène (1)** : `vault_hygiene`
**Sync (5)** : `gb_sync` · `gb_push` · `gb_pull` · `gb_session_ingest` · `session_handoff`
**Méta (2)** : `brain_stats` · `pref`

---

## 6. Prochaines étapes (Phase 0 → 2)

1. **Phase 0** — promouvoir `dist/index.js` en source : découpe en modules `src/core/`, `src/tools/<famille>.ts`, `src/render/`, build `tsc`, suppression du `src/index.ts` v2 mort.
2. **Phase 2** — `src/render/` : composants partagés (header, ligne KPI, barre/sparkline, table, carte, badge priorité) ; tous les outils rendent à travers.
3. **Phase 1 (exéc)** — appliquer les fusions/kills de ce tableau au fil du découpage.
4. **Phase 3** — muscler `brain_brief`/`session_handoff` et trancher le sort de l'adaptatif passif.
