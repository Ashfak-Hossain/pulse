import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import {
  appointAdminSchema,
  campusAdminIdParamsSchema,
  campusIdParamsSchema,
  type AppointAdmin,
  type CampusAdmin,
  type CampusAdminList,
  type CampusAdminIdParams,
  type CampusIdParams,
} from '@pulse/contracts';
import { CurrentUser, Roles } from '../auth/auth.guard.js';
import type { SignedInUser } from '../auth/session.service.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { AdminsService } from './admins.service.js';

const campusParams = new ZodValidationPipe(campusIdParamsSchema);

// Platform admins appoint, list and revoke the admins of any campus, naming it in the path. The
// guard runs before the pipes, so anyone else gets 403 without learning the body rules
@Roles('platform_admin')
@Controller('admin/campuses/:id/admins')
export class AdminsController {
  constructor(private readonly admins: AdminsService) {}

  @Get()
  list(@Param(campusParams) { id }: CampusIdParams): Promise<CampusAdminList> {
    return this.admins.list(id);
  }

  // 200, not 201: often an existing account only gains a role
  @Post()
  @HttpCode(200)
  appoint(
    @CurrentUser() user: SignedInUser,
    @Param(campusParams) { id }: CampusIdParams,
    @Body(new ZodValidationPipe(appointAdminSchema)) body: AppointAdmin,
  ): Promise<CampusAdmin> {
    return this.admins.appoint(user, id, body);
  }

  @Delete(':userId')
  @HttpCode(204)
  async revoke(
    @CurrentUser() user: SignedInUser,
    @Param(new ZodValidationPipe(campusAdminIdParamsSchema)) { id, userId }: CampusAdminIdParams,
  ): Promise<void> {
    if (!(await this.admins.revoke(user, id, userId))) {
      throw new NotFoundException('No admin with that id on this campus');
    }
  }
}
