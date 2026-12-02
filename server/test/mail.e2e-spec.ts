import type { ConfigService } from '@nestjs/config';
import { SMTPServer } from 'smtp-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SmtpMailer } from '../src/common/mail/mailer.js';
import type { Env } from '../src/config/env.js';

/** A ConfigService stand-in that answers from a plain object. */
const cfg = (v: Partial<Record<keyof Env, unknown>>) =>
  ({
    get: (k: string) => (v as Record<string, unknown>)[k],
    getOrThrow: (k: string) => {
      const x = (v as Record<string, unknown>)[k];
      if (x === undefined) throw new Error(`missing ${k}`);
      return x;
    },
  }) as unknown as ConfigService<Env, true>;

describe('SmtpMailer (a real SMTP conversation)', () => {
  const received: { user?: string; from: string; to: string[]; raw: string }[] = [];
  let server: SMTPServer;

  beforeAll(async () => {
    server = new SMTPServer({
      authOptional: false,
      allowInsecureAuth: true,
      disabledCommands: ['STARTTLS'],
      logger: false,
      onAuth: (auth, _session, cb) => (auth.username === 'mailer' && auth.password === 'secret' ? cb(null, { user: auth.username }) : cb(new Error('Invalid login'))),
      onData(stream, session, cb) {
        const chunks: Buffer[] = [];
        stream.on('data', (c: Buffer) => chunks.push(c));
        stream.on('end', () => {
          received.push({
            user: (session.user as string | undefined) ?? undefined,
            from: session.envelope.mailFrom ? session.envelope.mailFrom.address : '',
            to: session.envelope.rcptTo.map((r) => r.address),
            raw: Buffer.concat(chunks).toString('utf8'),
          });
          cb();
        });
      },
    });
    await new Promise<void>((ok) => server.listen(2599, '127.0.0.1', ok));
  });
  afterAll(() => new Promise<void>((ok) => server.close(() => ok())));

  const base = { SMTP_HOST: '127.0.0.1', SMTP_PORT: 2599, SMTP_SECURE: false, MAIL_FROM: 'App <no-reply@example.com>' };

  it('logs in with SMTP_USER/SMTP_PASS and delivers From, To, subject and body', async () => {
    const mailer = new SmtpMailer(cfg({ ...base, SMTP_USER: 'mailer', SMTP_PASS: 'secret' }));
    await mailer.send({ to: 'person@example.org', subject: 'Reset your password', text: 'Open https://app.example/reset?token=abc' });
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ user: 'mailer', from: 'no-reply@example.com', to: ['person@example.org'] });
    expect(received[0].raw).toContain('Subject: Reset your password');
    expect(received[0].raw).toContain('From: App <no-reply@example.com>');
    expect(received[0].raw).toContain('https://app.example/reset?token=abc');
  });

  it('fails loudly when the server refuses the credentials', async () => {
    const mailer = new SmtpMailer(cfg({ ...base, SMTP_USER: 'mailer', SMTP_PASS: 'wrong' }));
    await expect(mailer.send({ to: 'a@b.co', subject: 's', text: 't' })).rejects.toThrow(/Invalid login|auth/i);
    expect(received).toHaveLength(1);
  });

  it('needs MAIL_FROM', () => {
    expect(() => new SmtpMailer(cfg({ SMTP_HOST: '127.0.0.1', SMTP_PORT: 2599 }))).toThrow(/MAIL_FROM/);
  });
});
