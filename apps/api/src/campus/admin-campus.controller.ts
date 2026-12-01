import { Body, Controller, Post } from '@nestjs/common';
import { type Campus, type CreateCampus, createCampusSchema } from '@pulse/contracts';
import { CurrentUser, Roles } from '../auth/auth.guard.js';
import type { SignedInUser } from '../auth/session.service.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { CampusService } from './campus.service.js';

// Platform-admin campus writes. The guard runs before the pipe, so anyone else gets 403 without
// learning the body rules
@Roles('platform_admin')
@Controller('admin/campuses')
export class AdminCampusController {
  constructor(private readonly campuses: CampusService) {}

  @Post()
  create(
    @CurrentUser() user: SignedInUser,
    @Body(new ZodValidationPipe(createCampusSchema)) body: CreateCampus,
  ): Promise<Campus> {
    return this.campuses.create(user, body);
  }
}
