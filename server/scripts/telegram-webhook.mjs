// npm run telegram:webhook            -> point the bot at TELEGRAM_WEBHOOK_URL/api/telegram/webhook
// npm run telegram:webhook -- --delete -> remove the webhook
// Reads .env. Run it once per environment (and again if the URL or secret changes).
const { TELEGRAM_BOT_TOKEN: token, TELEGRAM_WEBHOOK_SECRET: secret, TELEGRAM_WEBHOOK_URL: base } = process.env;
const remove = process.argv.includes('--delete');

if (!token || (!remove && (!secret || !base))) {
  console.error('Set TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET and TELEGRAM_WEBHOOK_URL (https://your-api-origin) in .env');
  process.exit(1);
}

const call = async (method, body) => {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!json.ok) throw new Error(`${method} failed: ${json.description ?? res.status}`); // never print the URL: it holds the token
  return json;
};

if (remove) {
  await call('deleteWebhook', {});
  console.log('webhook removed');
} else {
  const url = `${base.replace(/\/$/, '')}/api/telegram/webhook`;
  // Only plain messages are needed; fewer update types means less traffic to reject.
  await call('setWebhook', { url, secret_token: secret, allowed_updates: ['message'], drop_pending_updates: true });
  console.log(`webhook set: ${url}`);
}
