import * as fs from 'fs/promises';
import * as path from 'path';
import { VAULT_PATH, VAULT_RESOLVED, EXPORT_PATH } from './config.js';
import { notifyMutation } from './cache.js';
import type { ExportData } from './types.js';

// ── Path safety ──────────────────────────────────────────────
// Rejects absolute paths and anything escaping the vault root.
export function safeVaultPath(rel: string): string {
  if (typeof rel !== 'string' || rel.length === 0) {
    throw new Error('Chemin invalide : doit être une string non vide');
  }
  if (path.isAbsolute(rel)) {
    throw new Error(`Chemin absolu refusé : "${rel}"`);
  }
  const abs = path.resolve(VAULT_RESOLVED, rel);
  if (abs !== VAULT_RESOLVED && !abs.startsWith(VAULT_RESOLVED + path.sep)) {
    throw new Error(`Chemin sort du vault : "${rel}"`);
  }
  return abs;
}

// ── Export data (the GitHub-synced snapshot) ─────────────────
let dataCache: { mtime: number; data: ExportData } | null = null;

export async function loadData(): Promise<ExportData> {
  try {
    const stat = await fs.stat(EXPORT_PATH);
    if (dataCache && dataCache.mtime === stat.mtimeMs) return dataCache.data;
    const raw = await fs.readFile(EXPORT_PATH, 'utf-8');
    const data = JSON.parse(raw) as ExportData;
    dataCache = { mtime: stat.mtimeMs, data };
    return data;
  } catch (e) {
    throw new Error(
      `Cannot read export at ${EXPORT_PATH}: ${(e as Error).message}\n` +
      `Did you run "Sync" + "🧠 Claude" in Obsidian?`,
    );
  }
}

// ── Note IO ──────────────────────────────────────────────────
export async function readNote(notePath: string): Promise<string | null> {
  try { return await fs.readFile(safeVaultPath(notePath), 'utf-8'); }
  catch { return null; }
}

export async function writeNote(notePath: string, content: string): Promise<void> {
  const full = safeVaultPath(notePath);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, content, 'utf-8');
  notifyMutation();
}

export async function deleteFile(notePath: string): Promise<void> {
  await fs.unlink(safeVaultPath(notePath));
  notifyMutation();
}

export async function noteExists(notePath: string): Promise<boolean> {
  try { await fs.access(safeVaultPath(notePath)); return true; }
  catch { return false; }
}

// ── JSON helpers ─────────────────────────────────────────────
export async function readJson<T>(rel: string, fallback: T): Promise<T> {
  try {
    const raw = await fs.readFile(safeVaultPath(rel), 'utf-8');
    return JSON.parse(raw) as T;
  } catch { return fallback; }
}

export async function writeJson(rel: string, data: unknown): Promise<void> {
  await fs.writeFile(safeVaultPath(rel), JSON.stringify(data, null, 2), 'utf-8');
  notifyMutation();
}

// ── Write-conflict resolution ────────────────────────────────
export type ConflictStrategy = 'error' | 'overwrite' | 'append' | 'version';

export async function resolveWriteConflict(
  filePath: string,
  strategy: ConflictStrategy = 'error',
): Promise<{ finalPath: string; mode: 'create' | 'overwrite' | 'append'; existed: boolean }> {
  const existed = await noteExists(filePath);
  if (!existed) return { finalPath: filePath, mode: 'create', existed: false };
  if (strategy === 'overwrite') return { finalPath: filePath, mode: 'overwrite', existed: true };
  if (strategy === 'append') return { finalPath: filePath, mode: 'append', existed: true };
  if (strategy === 'version') {
    const parsed = path.parse(filePath);
    for (let i = 2; i < 100; i++) {
      const candidate = `${parsed.dir}/${parsed.name}-${i}${parsed.ext}`;
      if (!(await noteExists(candidate))) {
        return { finalPath: candidate, mode: 'create', existed: true };
      }
    }
    throw new Error('Trop de versions du même fichier (>100), abandon.');
  }
  const e = new Error(
    `Le fichier existe déjà : ${filePath}. ` +
    `Utilisez conflict_strategy: 'overwrite' | 'append' | 'version', ou update_satellite.`,
  );
  (e as Error & { code?: string }).code = 'EEXIST';
  throw e;
}

// ── Repo resolution ──────────────────────────────────────────
export interface RepoSettings {
  notesFolder: string;
  claudeFolder: string;
  improvementsFolder: string;
}

export async function resolveRepo(name: string): Promise<{ repo: import('./types.js').Repo; settings: RepoSettings }> {
  const data = await loadData();
  const repo = data.repos.find(r =>
    r.name === name || r.name.toLowerCase() === String(name).toLowerCase(),
  );
  if (!repo) {
    const closest = data.repos.slice(0, 10).map(r => r.name).join(', ');
    throw new Error(`Repo "${name}" introuvable. Premières options: ${closest}`);
  }
  const notesFolder = path.dirname(repo.note_path).split(path.sep).join('/');
  return {
    repo,
    settings: {
      notesFolder,
      claudeFolder: `${notesFolder}/_claude`,
      improvementsFolder: `${notesFolder}/_improvements`,
    },
  };
}

// Re-export so call sites can `import { VAULT_PATH } from './vault.js'` ergonomically.
export { VAULT_PATH };
