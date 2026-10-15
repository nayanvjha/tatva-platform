import './instrument';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './app.factory';
import { EnvError, loadEnv } from './config/env';

async function bootstrap(): Promise<void> {
  // Validate before anything connects, so a bad environment never half-starts.
  const env = loadEnv();
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(), {
    bodyParser: false,
    bufferLogs: true,
  });
  configureApp(app);
  // `::` is dual-stack: IPv4 locally and in CI, IPv6 on Railway's private network (D-RW-02).
  await app.listen(env.PORT, '::');
}

bootstrap().catch((err: unknown) => {
  if (err instanceof EnvError) {
    process.stderr.write(`${err.message}\n`);
  } else {
    process.stderr.write(
      `API failed to start: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`,
    );
  }
  process.exit(1);
});
