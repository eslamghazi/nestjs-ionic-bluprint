// npm run admin:create -- admin@example.com "Full Name"   (password prompt-free: set ADMIN_PASSWORD)
import bcrypt from 'bcrypt';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { users } from '../dist/db/schema.js'; // needs `npm run build` first

const [email, fullName = 'Admin'] = process.argv.slice(2);
const password = process.env.ADMIN_PASSWORD;

if (!email || !password || password.length < 12) {
  console.error('Usage: ADMIN_PASSWORD=<12+ chars> npm run admin:create -- <email> ["Full Name"]');
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  const db = drizzle({ client });
  const hash = await bcrypt.hash(password, 12);
  // Re-running resets the password and re-enables the account: the recovery path if you lock yourself out.
  const [row] = await db
    .insert(users)
    .values({ email: email.toLowerCase(), passwordHash: hash, fullName, roles: ['superadmin'], emailVerified: true })
    .onConflictDoUpdate({ target: users.email, set: { passwordHash: hash, roles: ['superadmin'], disabledAt: null } })
    .returning({ id: users.id });
  console.log(`superadmin ready: ${email} (${row.id})`);
} finally {
  await client.end();
}
