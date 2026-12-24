import 'reflect-metadata';
import { join } from 'node:path';
import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AuthController, AuthGuard } from './auth.js';
import { Db, required } from './db.js';
import { CleanupController } from './cleanup.js';
import { ExamsController } from './exams.js';
import { McqController } from './mcq.js';
import { Storage } from './storage.js';
import { UsersController } from './users.js';

@Module({
  imports: [JwtModule.registerAsync({ useFactory: () => ({ secret: required('JWT_SECRET') }) })],
  controllers: [AuthController, UsersController, ExamsController, McqController, CleanupController],
  providers: [Db, Storage, { provide: APP_GUARD, useClass: AuthGuard }],
})
export class AppModule {}

export function configure(app: NestExpressApplication) {
  // Fits a full set of 100 long MCQs in any script.
  app.useBodyParser('json', { limit: '2mb' });
  app.enableShutdownHooks();
  app.disable('x-powered-by');
  // Behind Vercel's proxy the visitor's address is in a header, which Vercel sets itself.
  if (process.env.VERCEL) app.set('trust proxy', 1);
  app.use((_req: unknown, res: { setHeader(k: string, v: string): void }, next: () => void) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    next();
  });
  app.use('/api', (_req: unknown, res: { setHeader(k: string, v: string): void }, next: () => void) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.useStaticAssets(join(process.cwd(), 'public'));
}
