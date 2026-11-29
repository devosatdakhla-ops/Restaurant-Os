import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { AppError, ERROR_CODES } from '@ros/shared/errors';
import {
  type PinResetInput,
  pinResetSchema,
  type RoleDto,
  roleListSchema,
  type UserCreateInput,
  userCreateSchema,
  type UserDto,
  userListSchema,
  userSchema,
  type UserUpdateInput,
  userUpdateSchema,
} from '@ros/shared/schemas/users';

import { parseBody } from '../../common/http/parse-body.js';
import { UUID_PATTERN } from '../../common/http/uuid.js';
import { type AuthUser } from '../auth/auth-user.js';
import { PermissionPolicy } from '../rbac/permission.policy.js';
import { UsersService } from './users.service.js';

function parseId(id: string): string {
  // A malformed id is not a row that exists: it is a request the client got
  // wrong, and the validation code says so before the database is asked.
  if (!UUID_PATTERN.test(id)) {
    throw new AppError(ERROR_CODES.validationFailed, 'The id is not a UUID', {
      details: { id },
    });
  }
  return id;
}

/**
 * The people of the branch (M1-9), per the route map (plan §5.7): the list,
 * the creation, the edit, and the PIN reset — all behind `users.write`, and
 * the roles read behind `roles.write` for the read-only display of what each
 * built-in role may do. Every handler parses its body with the shared schema
 * and answers through the response schema, and no answer carries a secret.
 */
@Controller()
export class UsersController {
  constructor(@Inject(UsersService) private readonly users: UsersService) {}

  @Can(PermissionPolicy, 'users.write')
  @Get('users')
  async listUsers(@CurrentUser() user: AuthUser): Promise<UserDto[]> {
    return userListSchema.parse(await this.users.listUsers(user));
  }

  @Can(PermissionPolicy, 'users.write')
  @Post('users')
  async createUser(
    @CurrentUser() user: AuthUser,
    @Body() body: unknown,
  ): Promise<UserDto> {
    const input: UserCreateInput = parseBody(userCreateSchema, body);
    return userSchema.parse(await this.users.createUser(user, input));
  }

  @Can(PermissionPolicy, 'users.write')
  @Patch('users/:id')
  async updateUser(
    @CurrentUser() user: AuthUser,
    @Param('id') rawId: string,
    @Body() body: unknown,
  ): Promise<UserDto> {
    const id = parseId(rawId);
    const input: UserUpdateInput = parseBody(userUpdateSchema, body);
    return userSchema.parse(await this.users.updateUser(user, id, input));
  }

  @Can(PermissionPolicy, 'users.write')
  @HttpCode(HttpStatus.OK)
  @Post('users/:id/pin/reset')
  async resetPin(
    @CurrentUser() user: AuthUser,
    @Param('id') rawId: string,
    @Body() body: unknown,
  ): Promise<UserDto> {
    const id = parseId(rawId);
    const input: PinResetInput = parseBody(pinResetSchema, body);
    return userSchema.parse(await this.users.resetPin(user, id, input));
  }

  /** The roles of the tenant with their permission keys, for the read-only display. */
  @Can(PermissionPolicy, 'roles.write')
  @Get('roles')
  async listRoles(@CurrentUser() user: AuthUser): Promise<RoleDto[]> {
    return roleListSchema.parse(await this.users.listRoles(user));
  }
}
