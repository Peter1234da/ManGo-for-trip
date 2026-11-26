import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// This command intentionally has no remote mode. Its binding matches the
// portable Vite preview, and all tool state remains in the ignored .wrangler.
const root = fileURLToPath(new URL('../', import.meta.url));
const hosting = JSON.parse(await readFile(new URL('../.openai/hosting.json', import.meta.url), 'utf8'));
if (!hosting.d1) throw new Error('This project has no local D1 binding configured.');
const state = path.join(root, '.wrangler', 'state');
const work = path.join(root, '.wrangler', 'local-migrations');
const configPath = path.join(work, 'wrangler.json');
const databaseId = '00000000-0000-4000-8000-000000000000';
await mkdir(work, { recursive: true });

async function sqliteFiles(directory) {
  let entries;
  try { entries = await readdir(directory, { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  const files = [];
  for (const entry of entries) {
    const location = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await sqliteFiles(location));
    else if (entry.isFile() && entry.name.endsWith('.sqlite')) files.push(location);
  }
  return files;
}

const existing = await sqliteFiles(path.join(state, 'v3', 'd1'));
if (existing.length) {
  const backupRoot = path.join(work, 'backups', new Date().toISOString().replace(/[:.]/g, '-') + '-' + process.pid);
  for (const database of existing) {
    const backup = path.join(backupRoot, path.relative(state, database));
    await mkdir(path.dirname(backup), { recursive: true });
    // SQLite's backup command captures a consistent database including its WAL;
    // copying an active .sqlite file alone could miss recent saved itinerary data.
    const quoted = '"' + backup.replaceAll('\\', '\\\\').replaceAll('"', '\\"') + '"';
    const result = spawnSync('sqlite3', ['-cmd', '.timeout 5000', database, '.backup ' + quoted], { encoding: 'utf8' });
    if (result.error || result.status !== 0) {
      throw new Error('Local database backup could not be created. Install sqlite3 or close the local preview and retry; no migrations were started.');
    }
  }
  console.log('Local database backup: ' + backupRoot);
}

// Earlier local previews created trips directly, before recording migrations.
// Register that existing base schema only after checking its required columns.
for (const database of existing) {
  const inspected = spawnSync('sqlite3', [database, 'PRAGMA table_info(trips);'], { encoding: 'utf8' });
  if (inspected.status !== 0) throw new Error('Cannot inspect the existing local schema.');
  const columns = inspected.stdout.trim().split('\n').map(line => line.split('|')[1]).filter(Boolean);
  if (!columns.length) continue;
  if (!['id', 'owner', 'document', 'revision', 'created_at', 'updated_at', 'read_token', 'edit_token'].every(name => columns.includes(name))) throw new Error('Existing trips schema differs from the expected schema; no migration was applied.');
  const baseline = spawnSync('sqlite3', ['-cmd', '.timeout 5000', database,
    `CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL); INSERT OR IGNORE INTO d1_migrations (name) VALUES ('0000_spicy_gorilla_man.sql');`], { encoding: 'utf8' });
  if (baseline.status !== 0) throw new Error('Cannot register the existing trips schema.');
}

await writeFile(configPath, JSON.stringify({
  name: 'mango-local-migrations',
  compatibility_date: '2026-05-15',
  d1_databases: [{
    binding: hosting.d1,
    database_name: 'site-creator-d1',
    database_id: databaseId,
    migrations_dir: path.join(root, 'drizzle'),
  }],
}, null, 2) + '\n');

console.log('Applying local D1 migrations to ' + state);
const result = spawnSync(process.execPath, [
  path.join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js'),
  'd1', 'migrations', 'apply', hosting.d1,
  '--config', configPath, '--local', '--persist-to', state,
], {
  cwd: root,
  stdio: ['ignore', 'inherit', 'inherit'],
  env: {
    ...process.env,
    CI: '1',
    CLOUDFLARE_CF_FETCH_ENABLED: 'false',
    WRANGLER_SEND_METRICS: 'false',
    WRANGLER_WRITE_LOGS: 'false',
    WRANGLER_LOG_PATH: path.join(root, '.wrangler', 'logs'),
    WRANGLER_REGISTRY_PATH: path.join(root, '.wrangler', 'dev-registry'),
    MINIFLARE_REGISTRY_PATH: path.join(root, '.wrangler', 'registry'),
  },
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
