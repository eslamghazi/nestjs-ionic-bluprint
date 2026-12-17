import { UnitOfWork } from '../../common/unit-of-work.js';
import { BadRequestException, Injectable, Logger, type OnModuleInit, PayloadTooLargeException, UnsupportedMediaTypeException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { fileTypeFromFile } from 'file-type';
import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ListQuery } from '../../common/crud/paginate.js';
import type { Env } from '../../config/env.js';
import { BaseService } from '../../common/crud/base.service.js';
import { files, type FileRecord } from '../../db/schema.js';
import { EXT_BY_MIME, FILE_CATEGORIES, type FileCategory } from './file-categories.js';
import { FilesRepository } from './files.repository.js';

/**
 * Local-disk storage: `<STORAGE_ROOT>/<category>/<yyyy>/<mm>/<uuid><ext>`.
 * shortcut: one disk, one instance. For several instances or S3, put an object store behind
 * `absolute()` / `save()` / `open()` (@nestjs/storage) and keep the table as is.
 */
@Injectable()
export class FilesService extends BaseService<typeof files, FilesRepository> implements OnModuleInit {
  private readonly root: string;

  constructor(repo: FilesRepository, config: ConfigService<Env, true>, private readonly uow: UnitOfWork) {
    super(repo, 'File');
    this.root = resolve(config.get('STORAGE_ROOT', { infer: true }));
  }

  /** The root must exist before the first upload and before the health probe checks it is writable. */
  async onModuleInit() {
    await mkdir(this.root, { recursive: true });
  }

  /** Resolves a stored relative path and refuses anything that escapes the root. */
  private absolute(rel: string) {
    const abs = resolve(this.root, rel);
    if (!abs.startsWith(this.root + sep)) throw new BadRequestException('Invalid path');
    return abs;
  }

  async save(opts: { category: FileCategory; ownerId: string; name: string; mime: string; length?: number; body: Readable; onSaved?: (row: FileRecord) => Promise<void> }) {
    const rules = FILE_CATEGORIES[opts.category];
    const mime = opts.mime.split(';')[0].trim().toLowerCase();
    if (!(rules.mimes as readonly string[]).includes(mime)) {
      throw new UnsupportedMediaTypeException(`${mime || 'unknown'} is not allowed in ${opts.category}`);
    }
    if (opts.length && opts.length > rules.maxBytes) throw new PayloadTooLargeException();

    const now = new Date();
    const rel = join(
      opts.category,
      String(now.getUTCFullYear()),
      String(now.getUTCMonth() + 1).padStart(2, '0'),
      `${randomUUID()}${EXT_BY_MIME[mime]}`,
    );
    const abs = this.absolute(rel);
    await mkdir(dirname(abs), { recursive: true });

    // Content-Length can lie or be absent, so the cap is enforced on the bytes actually received.
    let size = 0;
    const limiter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        size += chunk.length;
        cb(size > rules.maxBytes ? new PayloadTooLargeException() : null, chunk);
      },
    });
    try {
      await pipeline(opts.body, limiter, createWriteStream(abs, { flags: 'wx' }));
      if (size === 0) throw new BadRequestException('Empty file');
      // The declared Content-Type is the client's word: check the bytes. Text has no signature, so it must have none.
      const detected = await fileTypeFromFile(abs);
      if (mime.startsWith('text/') ? detected : detected?.mime !== mime) {
        throw new UnsupportedMediaTypeException('The file content does not match its declared type');
      }
      // Row and `onSaved` (the audit entry) commit together; if either fails the catch below also deletes the bytes.
      return await this.uow.run(async () => {
        const row = await this.repo.create({
          category: opts.category,
          originalName: opts.name.slice(0, 255),
          path: rel.split(sep).join('/'),
          mime,
          size,
          ownerId: opts.ownerId,
        });
        await opts.onSaved?.(row);
        return row;
      });
    } catch (err) {
      await rm(abs, { force: true });
      throw err;
    }
  }

  /**
   * Deletes files on disk that have no row (a crash between writing the bytes and inserting the row).
   * Files younger than `minAgeMs` are left alone: an upload in flight has no row yet.
   */
  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async sweepOrphans(minAgeMs = 60 * 60 * 1000): Promise<number> {
    const rels = (await readdir(this.root, { recursive: true, withFileTypes: true }).catch(() => []))
      .filter((e) => e.isFile())
      .map((e) => relative(this.root, join(e.parentPath, e.name)).split(sep).join('/'));
    let removed = 0;
    for (let i = 0; i < rels.length; i += 500) {
      const batch = rels.slice(i, i + 500);
      const known = await this.repo.knownPaths(batch);
      for (const rel of batch.filter((p) => !known.has(p))) {
        const abs = this.absolute(rel);
        if (Date.now() - (await stat(abs)).mtimeMs < minAgeMs) continue;
        await rm(abs, { force: true });
        removed++;
      }
    }
    if (removed) new Logger(FilesService.name).warn(`removed ${removed} orphan file(s)`);
    return removed;
  }

  listFor(q: ListQuery, ownerId?: string) {
    return this.repo.listFor(q, ownerId);
  }

  open(file: FileRecord) {
    return createReadStream(this.absolute(file.path));
  }

  /** Row and `onRemoved` (the audit entry) go together; the bytes are deleted only after that committed, since a file cannot be un-deleted. */
  async removeWithData(file: FileRecord, onRemoved?: () => Promise<void>) {
    await this.uow.run(async () => {
      await this.remove(file.id);
      await onRemoved?.();
    });
    await rm(this.absolute(file.path), { force: true });
  }
}
