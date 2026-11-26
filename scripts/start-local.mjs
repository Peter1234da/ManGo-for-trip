import './sites-env.mjs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startAgentWorker } from './agent-worker.mjs';
import { startTravelPhotosServer } from './travel-photos-server.mjs';

const args = process.argv.slice(2);
const portIndex = args.indexOf('--port');
const port = portIndex >= 0 ? Number(args[portIndex + 1]) : 8787;
const configIndex = args.indexOf('--config');
const config = configIndex >= 0 ? args[configIndex + 1] : 'dist/server/wrangler.json';
const photoServer = await startTravelPhotosServer();
const child = spawn(process.execPath, ['./node_modules/wrangler/bin/wrangler.js', 'dev', '--config', config,
  '--env-file', fileURLToPath(new URL('../.dev.vars', import.meta.url)), '--var', `TRAVEL_PHOTOS_URL:${photoServer.url}`,
  '--local', '--persist-to', '.wrangler/state', '--ip', '127.0.0.1', '--port', String(port), '--inspector-port', '0'], { stdio: 'inherit' });
const worker = await startAgentWorker(`http://127.0.0.1:${port}`);
const cleanup = () => { worker.abort(); void photoServer.close(); };
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { cleanup(); child.kill(signal); });
child.on('error', error => { cleanup(); console.error(error.message); process.exitCode = 1; });
child.on('exit', code => { cleanup(); process.exitCode = code ?? 1; });
