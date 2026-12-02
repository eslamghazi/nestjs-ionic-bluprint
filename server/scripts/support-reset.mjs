// npm run support:reset   — new random password for the support account in SUPPORT_EMAIL (creates it if missing).
// Reads .env; prints the password once. Also re-enables the account, unlocks it and ends its sessions.
import bcrypt from 'bcrypt';
import { randomBytes } from 'node:crypto';
import pg from 'pg';

const email = process.env.SUPPORT_EMAIL?.toLowerCase();
if (!email || !process.env.DATABASE_URL) {
  console.error('SUPPORT_EMAIL and DATABASE_URL must be set (in .env or the environment)');
  process.exit(1);
}

const password = randomBytes(18).toString('base64url');
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  const hash = await bcrypt.hash(password, 12);
  const { rows } = await client.query(
    `insert into users (email, password_hash, full_name, roles, email_verified)
     values ($1, $2, $3, '["support"]', true)
     on conflict (email) do update
       set password_hash = excluded.password_hash, roles = '["support"]', disabled_at = null,
           failed_attempts = 0, locked_until = null
     returning id`,
    [email, hash, process.env.SUPPORT_NAME ?? 'Support'],
  );
  // Old refresh tokens must stop working: revoke every family the user has.
  await client.query(
    `insert into revoked_token_families (family_id)
     select distinct family_id from refresh_tokens where user_id = $1 on conflict do nothing`,
    [rows[0].id],
  );
  console.log(`support ready: ${email}\npassword: ${password}\n(shown once)`);
} finally {
  await client.end();
}
