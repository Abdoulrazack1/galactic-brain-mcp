import { copyFile, mkdir } from 'fs/promises';
import path from 'path';

const VAULT = process.env.GALACTIC_VAULT_PATH || 'C:/Users/PC/Documents/Obsidian Vault';
const DEST = path.join(VAULT, '.obsidian', 'plugins', 'galactic-brain');

await mkdir(DEST, { recursive: true });
for (const f of ['main.js', 'manifest.json', 'styles.css']) {
  await copyFile(f, path.join(DEST, f));
  console.log('→', path.join(DEST, f));
}
console.log('✓ déployé. Recharge le plugin dans Obsidian.');
