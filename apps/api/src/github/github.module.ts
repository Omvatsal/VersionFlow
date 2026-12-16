import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { RegistryModule } from '../registry/registry.module.js';
import { GithubController } from './github.controller.js';
import { GithubService } from './github.service.js';
import { GithubCodeScannerService } from './github-code-scanner.service.js';
import { GithubScanQueueService } from './github-scan-queue.service.js';
@Module({ imports: [AccessModule, AuthModule, RegistryModule], controllers: [GithubController], providers: [GithubService, GithubCodeScannerService, GithubScanQueueService] }) export class GithubModule {}
