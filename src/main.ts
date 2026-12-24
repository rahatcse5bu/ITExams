// Vercel finds the server by this file name and its NestJS import, so keep both.
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule, configure } from './app.module.js';

// Not awaited at the top level: Vercel starts the server only after this file has loaded, so waiting here would hang.
async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ['error', 'warn'] });
  configure(app);
  const port = Number(process.env.PORT) || 3000;
  await app.listen(port);
  console.log(`ITExams is running at http://localhost:${port}`);
}
void bootstrap();
