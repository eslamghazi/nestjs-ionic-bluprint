import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer, { type Transporter } from 'nodemailer';
import type { Env } from '../../config/env.js';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

/** What the app needs to send an email. Swap the provider by binding another class to MAILER. */
export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

export const MAILER = Symbol('MAILER');

/** Real delivery over SMTP, configured only through the environment (SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, MAIL_FROM). */
export class SmtpMailer implements Mailer {
  private readonly transport: Transporter;
  private readonly from: string;

  constructor(config: ConfigService<Env, true>) {
    const user = config.get('SMTP_USER', { infer: true });
    this.from = config.getOrThrow('MAIL_FROM', { infer: true });
    this.transport = nodemailer.createTransport({
      host: config.getOrThrow('SMTP_HOST', { infer: true }),
      port: config.get('SMTP_PORT', { infer: true }),
      // true = TLS from the first byte (usually port 465); false = plain connection upgraded with STARTTLS when offered.
      secure: config.get('SMTP_SECURE', { infer: true }),
      auth: user ? { user, pass: config.get('SMTP_PASS', { infer: true }) } : undefined,
      connectionTimeout: 10_000,
      socketTimeout: 20_000,
    });
  }

  async send(message: MailMessage) {
    await this.transport.sendMail({ from: this.from, to: message.to, subject: message.subject, text: message.text });
  }
}

/**
 * Used when SMTP_HOST is not set: writes the message to the log instead of sending it.
 * Bodies carry reset links (credentials), so they never reach production logs. In production this transport
 * delivers nothing, which is loud on purpose: set SMTP_HOST.
 */
@Injectable()
export class LogMailer implements Mailer {
  private readonly logger = new Logger('mail');

  async send(message: MailMessage) {
    if (process.env.NODE_ENV === 'production') {
      this.logger.warn(`NOT SENT (SMTP_HOST is not set): to=${message.to} subject="${message.subject}"`);
      return;
    }
    this.logger.log(`to=${message.to} subject="${message.subject}"\n${message.text}`);
  }
}

@Global()
@Module({
  providers: [
    {
      provide: MAILER,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): Mailer => (config.get('SMTP_HOST', { infer: true }) ? new SmtpMailer(config) : new LogMailer()),
    },
  ],
  exports: [MAILER],
})
export class MailModule {}
