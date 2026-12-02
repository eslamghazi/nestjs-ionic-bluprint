import { Module } from '@nestjs/common';
import { FilePolicy } from './file.policy.js';
import { FilesController } from './files.controller.js';
import { FilesRepository } from './files.repository.js';
import { FilesService } from './files.service.js';

@Module({ controllers: [FilesController], providers: [FilesService, FilesRepository, FilePolicy], exports: [FilesService] })
export class FilesModule {}
