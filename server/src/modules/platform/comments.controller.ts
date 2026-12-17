import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { InjectDrizzle } from '@nestjs/drizzle';
import { ApiTags } from '@nestjs/swagger';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { z } from 'zod';
import { can } from '../../common/permissions.js';
import { listQuerySchema, paginate, type ListQuery } from '../../common/crud/paginate.js';
import { attachments, comments, files, users, type User } from '../../db/schema.js';
import { assertTarget } from './comment-targets.js';
import { NotificationsService } from '../notifications/notifications.service.js';

const idParam = z.string().uuid();
const target = z.object({ entity: z.string().regex(/^[a-z][a-z0-9_-]{0,40}$/), entityId: z.string().min(1).max(100) });
const createSchema = target.extend({ body: z.string().trim().min(1).max(5000), url: z.string().max(500).optional() });
const editSchema = z.object({ body: z.string().trim().min(1).max(5000) });
const attachSchema = target.extend({ fileId: z.string().uuid() });
const MENTION = /@\[([0-9a-f-]{36})\]/gi;

/**
 * Comments and attachments on any record, addressed by (entity, entityId).
 * Only entities registered with registerCommentTarget() are allowed; each can require permissions and a per-record rule.
 */
@ApiTags('comments')
@Controller()
export class CommentsController {
  constructor(
    @InjectDrizzle() private readonly db: NodePgDatabase,
    private readonly notifications: NotificationsService,
  ) {}

  @Get('comments')
  @Can.Anyone()
  async list(@CurrentUser() u: User, @Query({ schema: listQuerySchema }) q: ListQuery, @Query({ schema: target }) t: z.infer<typeof target>) {
    await assertTarget(u, t.entity, t.entityId, 'read');
    const page = await paginate(this.db, comments, q, { where: and(eq(comments.entity, t.entity), eq(comments.entityId, t.entityId), isNull(comments.deletedAt)), sortable: ['createdAt'], defaultSort: { field: 'createdAt', dir: 'asc' } });
    const authors = page.items.length ? await this.db.select({ id: users.id, fullName: users.fullName }).from(users).where(inArray(users.id, [...new Set(page.items.map((c) => c.authorId))])) : [];
    const name = new Map(authors.map((a) => [a.id, a.fullName]));
    return { ...page, items: page.items.map((c) => ({ id: c.id, body: c.body, author: { id: c.authorId, fullName: name.get(c.authorId) ?? '' }, createdAt: c.createdAt.toISOString(), edited: c.editedAt !== null })) };
  }

  @Post('comments')
  @Can.Anyone()
  async create(@CurrentUser() u: User, @Body({ schema: createSchema }) b: z.infer<typeof createSchema>) {
    await assertTarget(u, b.entity, b.entityId, 'write');
    const [row] = await this.db.insert(comments).values({ entity: b.entity, entityId: b.entityId, authorId: u.id, body: b.body }).returning();
    // `@[<user id>]` in the text notifies that user (never the author themself).
    const ids = [...new Set([...b.body.matchAll(MENTION)].map((m) => m[1].toLowerCase()))].filter((id) => id !== u.id);
    if (ids.length) {
      const known = await this.db.select({ id: users.id }).from(users).where(inArray(users.id, ids));
      await this.notifications.notify(known.map((k) => k.id), { title: `${u.fullName} mentioned you`, body: b.body.replace(MENTION, '@user').slice(0, 200), url: b.url });
    }
    return { id: row.id, body: row.body, author: { id: u.id, fullName: u.fullName }, createdAt: row.createdAt.toISOString(), edited: false };
  }

  @Patch('comments/:id')
  @Can.Anyone()
  async edit(@CurrentUser() u: User, @Param('id', { schema: idParam }) id: string, @Body({ schema: editSchema }) b: z.infer<typeof editSchema>) {
    const [row] = await this.db.update(comments).set({ body: b.body, editedAt: new Date() }).where(and(eq(comments.id, id), eq(comments.authorId, u.id), isNull(comments.deletedAt))).returning();
    if (!row) throw new NotFoundException('Comment not found');
    return { id: row.id, body: row.body, edited: true };
  }

  @Delete('comments/:id')
  @Can.Anyone()
  @HttpCode(204)
  async remove(@CurrentUser() u: User, @Param('id', { schema: idParam }) id: string) {
    const mine = and(eq(comments.id, id), isNull(comments.deletedAt));
    const rows = await this.db.update(comments).set({ deletedAt: new Date() }).where(can(u, 'comments.moderate') ? mine : and(mine, eq(comments.authorId, u.id))).returning({ id: comments.id });
    if (!rows.length) throw new NotFoundException('Comment not found');
  }

  @Get('attachments')
  @Can.Anyone()
  async attachments(@CurrentUser() u: User, @Query({ schema: target }) t: z.infer<typeof target>) {
    await assertTarget(u, t.entity, t.entityId, 'read');
    const rows = await this.db.select({ id: attachments.id, createdAt: attachments.createdAt, fileId: files.id, name: files.originalName, mime: files.mime, size: files.size }).from(attachments).innerJoin(files, eq(files.id, attachments.fileId)).where(and(eq(attachments.entity, t.entity), eq(attachments.entityId, t.entityId))).orderBy(asc(attachments.createdAt));
    return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
  }

  /** Upload with POST /files/<category> first, then attach the returned id. You can attach your own files. */
  @Post('attachments')
  @Can.Anyone()
  async attach(@CurrentUser() u: User, @Body({ schema: attachSchema }) b: z.infer<typeof attachSchema>) {
    await assertTarget(u, b.entity, b.entityId, 'write');
    const [file] = await this.db.select({ id: files.id }).from(files).where(and(eq(files.id, b.fileId), eq(files.ownerId, u.id)));
    if (!file) throw new ForbiddenException('You can only attach your own files');
    const [row] = await this.db.insert(attachments).values({ entity: b.entity, entityId: b.entityId, fileId: b.fileId, createdBy: u.id }).returning({ id: attachments.id });
    return row;
  }

  @Delete('attachments/:id')
  @Can.Anyone()
  @HttpCode(204)
  async detach(@CurrentUser() u: User, @Param('id', { schema: idParam }) id: string) {
    const mine = eq(attachments.id, id);
    const rows = await this.db.delete(attachments).where(can(u, 'comments.moderate') ? mine : and(mine, eq(attachments.createdBy, u.id))).returning({ id: attachments.id });
    if (!rows.length) throw new NotFoundException('Attachment not found');
  }
}
