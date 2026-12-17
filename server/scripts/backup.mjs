// npm run db:backup            -> pg_dump to BACKUP_DIR/app-<timestamp>.dump, then delete dumps older than BACKUP_KEEP_DAYS
// npm run db:backup -- --loop  -> same, then repeat every BACKUP_EVERY_HOURS (default 24): what the docker-compose `backup` service runs
// Restore: pg_restore --clean --if-exists --no-owner -d "$DATABASE_URL" <file>
// Needs pg_dump on PATH (the postgres image has it). Reads .env.
import { spawn } from 'node:child_process';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

const url = process.env.DATABASE_URL;
const dir = process.env.BACKUP_DIR ?? './backups';
const keepDays = Number(process.env.BACKUP_KEEP_DAYS ?? 14);
const everyHours = Number(process.env.BACKUP_EVERY_HOURS ?? 24);
if (!url) {
  console.error('Set DATABASE_URL');
  process.exit(1);
}

const dump = (file) =>
  new Promise((ok, fail) => {
    // Custom format (-Fc): compressed and restorable selectively. The URL password goes to pg_dump via env, never argv or logs.
    const u = new URL(url);
    const env = { ...process.env, PGHOST: u.hostname, PGPORT: u.port || '5432', PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: u.pathname.slice(1) };
    const p = spawn('pg_dump', ['-Fc', '--no-owner', '-f', file], { env, stdio: ['ignore', 'inherit', 'inherit'] });
    p.on('error', fail);
    p.on('exit', (code) => (code === 0 ? ok() : fail(new Error(`pg_dump exited ${code}`))));
  });

async function once() {
  await mkdir(dir, { recursive: true });
  const name = `app-${new Date().toISOString().replace(/[:.]/g, '-')}.dump`;
  const tmp = join(dir, `${name}.part`);
  try {
    await dump(tmp);
    await rename(tmp, join(dir, name)); // a half-written dump never looks like a backup
    console.log(`backup written: ${name}`);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
  const cutoff = Date.now() - keepDays * 86_400_000;
  for (const f of await readdir(dir)) {
    if (!/^app-.*\.dump$/.test(f)) continue;
    if ((await stat(join(dir, f))).mtimeMs < cutoff) await rm(join(dir, f));
  }
}

if (process.argv.includes('--loop')) {
  for (;;) {
    await once().catch((e) => console.error(`backup FAILED: ${e.message}`));
    await new Promise((r) => setTimeout(r, everyHours * 3_600_000));
  }
} else {
  await once();
}
