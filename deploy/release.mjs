// node deploy/release.mjs [--push] [--skip-build]
// Builds server + client and commits ONLY the runnable result to the `production` branch (history there = releases).
// Dependencies must already be installed (npm ci) in server/ and ClientApp/. The server then needs no build tools: `git pull`, `deploy/update.sh`. Run from a clean checkout of the commit you want to ship.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const push = process.argv.includes('--push');
const win = process.platform === 'win32';
const sh = (cmd, args, cwd = root, opts = {}) => execFileSync(cmd, args, { cwd, stdio: 'inherit', shell: win && cmd === 'npm', ...opts });
const out = (cmd, args, cwd = root) => execFileSync(cmd, args, { cwd, encoding: 'utf8' }).trim();

if (out('git', ['status', '--porcelain']) && !process.argv.includes('--allow-dirty')) {
  console.error('Working tree has uncommitted changes. Commit them (a release must match a commit) or pass --allow-dirty.');
  process.exit(1);
}
const sha = out('git', ['rev-parse', '--short', 'HEAD']);
const source = out('git', ['rev-parse', '--abbrev-ref', 'HEAD']);

if (!process.argv.includes('--skip-build')) {
  sh('npm', ['run', 'build'], join(root, 'server'));
  // No VITE_API_URL: the client calls its own origin, where the reverse proxy sends /api to the server.
  sh('npm', ['run', 'build'], join(root, 'ClientApp'), { env: { ...process.env, VITE_API_URL: '' } });
}
for (const p of ['server/dist/main.js', 'ClientApp/dist/index.html']) {
  if (!existsSync(join(root, p))) throw new Error(`${p} is missing: the build did not run`);
}

// The `production` branch lives in a temporary worktree so this checkout is never touched.
const wt = join(mkdtempSync(join(tmpdir(), 'release-')), 'wt');
const hasLocal = !!out('git', ['branch', '--list', 'production']);
const hasRemote = (() => {
  try {
    sh('git', ['fetch', 'origin', 'production'], root, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
if (hasLocal) sh('git', ['worktree', 'add', wt, 'production']);
else if (hasRemote) sh('git', ['worktree', 'add', '-b', 'production', wt, 'origin/production']);
else {
  sh('git', ['worktree', 'add', '--detach', wt, 'HEAD']);
  sh('git', ['checkout', '--orphan', 'production'], wt);
}

try {
  for (const e of readdirSync(wt)) if (e !== '.git') rmSync(join(wt, e), { recursive: true, force: true });
  const put = (from, to) => {
    mkdirSync(join(wt, to, '..'), { recursive: true });
    cpSync(join(root, from), join(wt, to), { recursive: true });
  };
  put('server/dist', 'server/dist');
  put('server/drizzle', 'server/drizzle');
  put('server/assets', 'server/assets'); // the logo on printed files
  put('server/package.json', 'server/package.json');
  put('server/package-lock.json', 'server/package-lock.json');
  for (const f of ['migrate.mjs', 'create-admin.mjs', 'support-reset.mjs', 'backup.mjs', 'telegram-webhook.mjs']) put(`server/scripts/${f}`, `server/scripts/${f}`);
  put('ClientApp/dist', 'web');
  put('deploy/template', '.');
  put('server/.env.example', '.env.example');
  writeFileSync(join(wt, 'RELEASE'), `${sha} (${source}) ${new Date().toISOString()}\n`);

  sh('git', ['add', '-A', '-f'], wt); // -f: dist is ignored on the source branches
  sh('git', ['update-index', '--chmod=+x', 'deploy/install.sh', 'deploy/update.sh'], wt); // written on Windows: no exec bit otherwise
  sh('git', ['commit', '-m', `release ${sha}`, '-m', `Built from ${source}@${sha}`], wt);
  if (push) sh('git', ['push', '-u', 'origin', 'production'], wt);
  console.log(`\nrelease ${sha} committed to branch "production"${push ? ' and pushed' : ' (not pushed: run with --push, or `git push origin production`)'}`);
} finally {
  sh('git', ['worktree', 'remove', '--force', wt]);
}
