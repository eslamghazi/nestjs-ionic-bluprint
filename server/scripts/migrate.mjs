// Applies the SQL in ./drizzle that the database has not seen yet. Used by deploy/update.sh, where
// drizzle-kit (a dev dependency) is not installed. Reads .env / the environment: DATABASE_URL.
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { fileURLToPath } from 'node:url';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('Set DATABASE_URL');
  process.exit(1);
}
const db = drizzle(url);
await migrate(db, { migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url)) });
await db.$client.end();
console.log('migrations applied');
