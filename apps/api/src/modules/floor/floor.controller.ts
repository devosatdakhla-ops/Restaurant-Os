import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { Body, Controller, Get, Inject, Param, Post } from '@nestjs/common';
import {
  createFloorTableSchema,
  createFloorZoneSchema,
  openTableSchema,
} from '@ros/shared/schemas/floor';

import { parseBody } from '../../common/http/parse-body.js';
import { type AuthUser } from '../auth/auth-user.js';
import { PermissionPolicy } from '../rbac/permission.policy.js';
import { FloorService } from './floor.service.js';

@Controller()
export class FloorController {
  constructor(@Inject(FloorService) private readonly floor: FloorService) {}

  @Can(PermissionPolicy, 'floor.read')
  @Get('floor')
  list(@CurrentUser() user: AuthUser) {
    return this.floor.list(user);
  }

  @Can(PermissionPolicy, 'floor.write')
  @Post('floor/zones')
  createZone(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.floor.createZone(user, parseBody(createFloorZoneSchema, body));
  }

  @Can(PermissionPolicy, 'floor.write')
  @Post('floor/tables')
  createTable(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.floor.createTable(
      user,
      parseBody(createFloorTableSchema, body),
    );
  }

  @Can(PermissionPolicy, 'waiter.serve')
  @Post('floor/tables/open')
  openTable(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.floor.openTable(user, parseBody(openTableSchema, body));
  }

  @Can(PermissionPolicy, 'waiter.serve')
  @Post('floor/tables/:id/close')
  closeTable(@CurrentUser() user: AuthUser, @Param('id') tableId: string) {
    return this.floor.closeTable(user, tableId);
  }
}
