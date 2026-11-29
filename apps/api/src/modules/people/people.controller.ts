import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import {
  attendanceSchema,
  createCustomerSchema,
  createDeliverySchema,
  updateDeliverySchema,
} from '@ros/shared/schemas/people';

import { parseBody } from '../../common/http/parse-body.js';
import { type AuthUser } from '../auth/auth-user.js';
import { PermissionPolicy } from '../rbac/permission.policy.js';
import { PeopleService } from './people.service.js';

@Controller()
export class PeopleController {
  constructor(@Inject(PeopleService) private readonly people: PeopleService) {}

  @Can(PermissionPolicy, 'customers.read')
  @Get('customers')
  customers(@CurrentUser() user: AuthUser) {
    return this.people.listCustomers(user);
  }

  @Can(PermissionPolicy, 'customers.write')
  @Post('customers')
  createCustomer(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.people.createCustomer(
      user,
      parseBody(createCustomerSchema, body),
    );
  }

  @Can(PermissionPolicy, 'attendance.write')
  @Post('attendance')
  attendance(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.people.recordAttendance(
      user,
      parseBody(attendanceSchema, body),
    );
  }

  @Can(PermissionPolicy, 'delivery.read')
  @Get('deliveries')
  deliveries(@CurrentUser() user: AuthUser) {
    return this.people.listDeliveries(user);
  }

  @Can(PermissionPolicy, 'delivery.write')
  @Post('deliveries')
  createDelivery(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.people.createDelivery(
      user,
      parseBody(createDeliverySchema, body),
    );
  }

  @Can(PermissionPolicy, 'delivery.dispatch')
  @Patch('deliveries/:id')
  updateDelivery(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.people.updateDelivery(
      user,
      id,
      parseBody(updateDeliverySchema, body),
    );
  }
}
