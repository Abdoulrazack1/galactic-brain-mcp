import { spawn } from 'node:child_process';
import * as path from 'path';
import { VAULT_PATH } from './config.js';

export interface ExecResult { code: number; out: string; err: string }

/** Run a command in the vault's git repo (GalacticBrain/) by default. */
export function gitExec(cmd: string, args: string[], opts: { cwd?: string } = {}): Promise<ExecResult> {
  return new Promise((resolve) => {
    const cwd = opts.cwd || path.join(VAULT_PATH!, 'GalacticBrain');
    const child = spawn(cmd, args, { cwd, shell: false, windowsHide: true });
    let out = '', err = '';
    child.stdout.on('data', d => { out += d.toString(); });
    child.stderr.on('data', d => { err += d.toString(); });
    child.on('close', code => resolve({ code: code ?? -1, out: out.trim(), err: err.trim() }));
    child.on('error', e => resolve({ code: -1, out: '', err: e.message }));
  });
}
