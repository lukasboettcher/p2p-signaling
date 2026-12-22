import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('.', import.meta.url));
const children = [];
let stopping = false;

function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) {
    if (!child.pid) continue;
    try { process.kill(-child.pid, 'SIGTERM'); }
    catch (error) { if (error.code !== 'ESRCH') throw error; }
  }
}

function start(command, args) {
  const child = spawn(command, args, { cwd, stdio: 'inherit', detached: true });
  children.push(child);
  child.once('error', error => {
    console.error(error.message);
    stop(1);
  });
  child.once('exit', code => stop(code ?? 1));
}

process.once('SIGINT', () => stop(0));
process.once('SIGTERM', () => stop(0));
start(process.execPath, ['local.mjs']);
start('npx', ['--yes', 'wrangler@4.54.0', 'dev', '--ip', 'localhost', '--port', '8787', '--var', 'LOCAL:1', '--show-interactive-dev-session', 'false']);