import { BadRequestException, Injectable, PayloadTooLargeException, UnsupportedMediaTypeException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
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
export class FilesService extends BaseService<typeof files, FilesRepository> {
  private readonly root: string;

  constructor(repo: FilesRepository, config: ConfigService<Env, true>) {
    super(repo, 'File');
    this.root = resolve(config.get('STORAGE_ROOT', { infer: true }));
  }

  /** Resolves a stored relative path and refuses anything that escapes the root. */
  private absolute(rel: string) {
    const abs = resolve(this.root, rel);
    if (!abs.startsWith(this.root + sep)) throw new BadRequestException('Invalid path');
    return abs;
  }

  async save(opts: { category: FileCategory; ownerId: string; name: string; mime: string; length?: number; body: Readable }) {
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
      return await this.repo.create({
        category: opts.category,
        originalName: opts.name.slice(0, 255),
        path: rel.split(sep).join('/'),
        mime,
        size,
        ownerId: opts.ownerId,
      });
    } catch (err) {
      await rm(abs, { force: true });
      throw err;
    }
  }

  open(file: FileRecord) {
    return createReadStream(this.absolute(file.path));
  }

  async removeWithData(file: FileRecord) {
    await this.remove(file.id);
    await rm(this.absolute(file.path), { force: true });
  }
}
