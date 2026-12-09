import { spawn } from 'node:child_process';

const children = [];

function launch(name, cmd, args) {
  const child = spawn(cmd, args, {
    stdio: 'inherit',
    env: process.env,
  });
  child.on('exit', (code) => {
    if (code && code !== 0) {
      console.error(`[${name}] exited with code ${code}`);
    }
  });
  children.push(child);
  return child;
}

// Launch authoritative WebSocket room server + Vite dev server together in one command
launch('room-server', process.execPath, ['--experimental-strip-types', 'server/roomServer.ts']);
launch('vite', 'npx', ['vite', ...process.argv.slice(2)]);

const shutdown = () => {
  for (const child of children) {
    if (!child.killed) child.kill('SIGTERM');
  }
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
