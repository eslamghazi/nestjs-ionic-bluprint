import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/** A real Postgres (PGlite) behind a wire-protocol socket, with the project's migrations applied. */
export async function startPg(port: number) {
  const db = await PGlite.create({ extensions: { pg_trgm } });

  const dir = path.join(import.meta.dirname, '..', 'drizzle');
  const folders = readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  for (const f of folders) await db.exec(readFileSync(path.join(dir, f, 'migration.sql'), 'utf8'));

  const server = new PGLiteSocketServer({ db, port, host: '127.0.0.1', maxConnections: 10 });
  await server.start();

  return {
    db,
    url: `postgres://postgres:postgres@127.0.0.1:${port}/postgres`,
    stop: async () => {
      await server.stop();
      await db.close();
    },
  };
}
