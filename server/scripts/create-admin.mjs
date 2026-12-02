// npm run admin:create -- admin@example.com "Full Name"   (password prompt-free: set ADMIN_PASSWORD)
import bcrypt from 'bcrypt';
import pg from 'pg';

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
  const hash = await bcrypt.hash(password, 12);
  // Re-running resets the password and re-enables the account: the recovery path if you lock yourself out.
  const { rows } = await client.query(
    `insert into users (email, password_hash, full_name, roles, email_verified)
     values ($1, $2, $3, '["superadmin"]', true)
     on conflict (email) do update
       set password_hash = excluded.password_hash, roles = '["superadmin"]', disabled_at = null
     returning id`,
    [email.toLowerCase(), hash, fullName],
  );
  console.log(`superadmin ready: ${email} (${rows[0].id})`);
} finally {
  await client.end();
}
