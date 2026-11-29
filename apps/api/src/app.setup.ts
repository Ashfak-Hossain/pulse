import { BadRequestException, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ExpressAdapter } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import type { Env } from './config/env.js';

export function configureApp(app: INestApplication): void {
  app.use(helmet());
  app.use(cookieParser());
  app.use(noStore);

  // Install the same JSON parser before the sanitizer so Nest skips its duplicate.
  // Its default error mapping would expose excerpts from malformed request bodies.
  const adapter = app.getHttpAdapter();
  if (adapter instanceof ExpressAdapter) {
    adapter.useBodyParser('json', false);
    app.use(redactMalformedJson);

    // Behind Caddy or the Next proxy, req.ip is the proxy unless we trust its X-Forwarded-For
    const config = app.get<ConfigService<Env, true>>(ConfigService);
    adapter.set('trust proxy', config.get('TRUST_PROXY', { infer: true }));
  }
}

function noStore(_request: Request, response: Response, next: NextFunction): void {
  response.setHeader('Cache-Control', 'no-store');
  next();
}

function redactMalformedJson(
  error: unknown,
  _request: Request,
  _response: Response,
  next: NextFunction,
): void {
  if (error instanceof SyntaxError && 'type' in error && error.type === 'entity.parse.failed') {
    next(new BadRequestException('Malformed JSON body'));
    return;
  }
  next(error);
}
