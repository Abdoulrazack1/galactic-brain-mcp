import * as fs from 'fs/promises';
import * as path from 'path';
// ── Local repo bases (real source trees on disk, NOT the vault) ──
export const REPO_BASES = [
    process.env.GALACTIC_REPOS_BASE,
    'C:\\laragon\\www',
    'C:\\Users\\PC\\Documents\\GitHub',
    'C:\\Users\\PC\\projects',
    'C:\\Users\\PC\\Documents\\projects',
    'C:\\Users\\PC',
].filter(Boolean);
export const EXCLUDE_DIRS = new Set([
    'node_modules', '.git', 'dist', 'build', 'out', '.next', '.nuxt',
    'target', 'vendor', '__pycache__', '.venv', 'venv', 'env',
    '.idea', '.vscode', '.cache', 'coverage', '.nyc_output', 'tmp',
    '.parcel-cache', '.svelte-kit', '.turbo', '.gradle', 'bin',
    'obj', '.terraform',
]);
export const BINARY_EXT = new Set([
    '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.svg', '.bmp',
    '.mp4', '.mp3', '.wav', '.mov', '.avi', '.webm',
    '.zip', '.tar', '.gz', '.7z', '.rar',
    '.exe', '.dll', '.so', '.dylib', '.bin',
    '.woff', '.woff2', '.ttf', '.otf', '.eot',
    '.pdf', '.docx', '.xlsx', '.pptx',
]);
const repoPathCache = new Map();
export async function resolveRepoPath(repoName) {
    if (repoPathCache.has(repoName))
        return repoPathCache.get(repoName);
    for (const base of REPO_BASES) {
        const candidate = path.join(base, repoName);
        try {
            const st = await fs.stat(candidate);
            if (st.isDirectory()) {
                repoPathCache.set(repoName, candidate);
                return candidate;
            }
        }
        catch { /* try next base */ }
    }
    repoPathCache.set(repoName, null);
    return null;
}
export async function walkRepo(rootAbs, opts = {}) {
    const maxDepth = opts.maxDepth ?? 3;
    const maxEntries = opts.maxEntries ?? 200;
    const out = [];
    async function walk(rel, depth) {
        if (depth > maxDepth || out.length >= maxEntries)
            return;
        let entries;
        try {
            entries = await fs.readdir(path.join(rootAbs, rel), { withFileTypes: true });
        }
        catch {
            return;
        }
        entries.sort((a, b) => {
            if (a.isDirectory() !== b.isDirectory())
                return a.isDirectory() ? -1 : 1;
            return a.name.localeCompare(b.name);
        });
        for (const e of entries) {
            if (out.length >= maxEntries)
                return;
            if (e.name.startsWith('.') && e.name !== '.env.example' && e.name !== '.gitignore' && e.name !== '.github')
                continue;
            if (EXCLUDE_DIRS.has(e.name))
                continue;
            const childRel = rel ? `${rel}/${e.name}` : e.name;
            out.push({ rel: childRel, isDir: e.isDirectory(), depth });
            if (e.isDirectory())
                await walk(childRel, depth + 1);
        }
    }
    await walk('', 0);
    return out;
}
export { fs as _fs };
