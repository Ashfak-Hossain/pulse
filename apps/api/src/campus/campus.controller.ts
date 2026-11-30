import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import {
  campusLookupBodySchema,
  type CampusLookupBody,
  type CampusLookupResult,
  type Campus,
  type CampusList,
  type CampusParams,
  campusParamsSchema,
} from '@pulse/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { CampusService } from './campus.service.js';
import { Public } from '../auth/auth.guard.js';

// HTTP only: validate the request, call the service, return its answer.
// Public (no sign-in): the app needs campus facts before anyone has signed in
@Public()
@Controller('campuses')
export class CampusController {
  constructor(private readonly campuses: CampusService) {}

  @Get()
  list(): Promise<CampusList> {
    return this.campuses.list();
  }

  // POST keeps the email out of URLs and logs. A GET /campuses/lookup reaches :slug and is a 404
  @Post('lookup')
  @HttpCode(200)
  lookup(
    @Body(new ZodValidationPipe(campusLookupBodySchema)) body: CampusLookupBody,
  ): Promise<CampusLookupResult> {
    return this.campuses.lookup(body.email);
  }

  // The pipe answers 400 for a malformed slug before the database is asked
  @Get(':slug')
  get(@Param(new ZodValidationPipe(campusParamsSchema)) params: CampusParams): Promise<Campus> {
    return this.campuses.getBySlug(params.slug);
  }
}
