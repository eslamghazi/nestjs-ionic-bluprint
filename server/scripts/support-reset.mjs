// npm run support:reset   — new random password for the support account in SUPPORT_EMAIL (creates it if missing).
// Reads .env; prints the password once. Also re-enables the account, unlocks it and ends its sessions.
import bcrypt from 'bcrypt';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { refreshTokens, revokedTokenFamilies, users } from '../dist/db/schema.js'; // needs `npm run build` first

const email = process.env.SUPPORT_EMAIL?.toLowerCase();
if (!email || !process.env.DATABASE_URL) {
  console.error('SUPPORT_EMAIL and DATABASE_URL must be set (in .env or the environment)');
  process.exit(1);
}

const password = randomBytes(18).toString('base64url');
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  const db = drizzle({ client });
  const hash = await bcrypt.hash(password, 12);
  const [row] = await db
    .insert(users)
    .values({ email, passwordHash: hash, fullName: process.env.SUPPORT_NAME ?? 'Support', roles: ['support'], emailVerified: true })
    .onConflictDoUpdate({ target: users.email, set: { passwordHash: hash, roles: ['support'], disabledAt: null, failedAttempts: 0, lockedUntil: null } })
    .returning({ id: users.id });
  // Old refresh tokens must stop working: revoke every family the user has.
  const fams = await db.selectDistinct({ familyId: refreshTokens.familyId }).from(refreshTokens).where(eq(refreshTokens.userId, row.id));
  if (fams.length) await db.insert(revokedTokenFamilies).values(fams).onConflictDoNothing();
  console.log(`support ready: ${email}\npassword: ${password}\n(shown once)`);
} finally {
  await client.end();
}
