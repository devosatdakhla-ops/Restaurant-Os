import { Module, type Type } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';

import { AppConfig } from './config/app-config.js';
import { ConfigModule } from './config/config.module.js';
import { pinoHttpOptions } from './config/logging.js';
import { DbModule } from './db/db.module.js';
import { AccountingModule } from './modules/accounting/accounting.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { CatalogModule } from './modules/catalog/catalog.module.js';
import { FloorModule } from './modules/floor/floor.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { InventoryModule } from './modules/inventory/inventory.module.js';
import { KdsModule } from './modules/kds/kds.module.js';
import { OrdersModule } from './modules/orders/orders.module.js';
import { PeopleModule } from './modules/people/people.module.js';
import { PrintingModule } from './modules/printing/printing.module.js';
import { RbacModule } from './modules/rbac/rbac.module.js';
import { RealtimeGateway } from './modules/realtime/realtime.gateway.js';
import { RealtimeModule } from './modules/realtime/realtime.module.js';
import { ReportsModule } from './modules/reports/reports.module.js';
import { SettingsModule } from './modules/settings/settings.module.js';
import { SetupModule } from './modules/setup/setup.module.js';
import { ShiftsModule } from './modules/shifts/shifts.module.js';
import { UsersModule } from './modules/users/users.module.js';

/**
 * The server composes by role (plan §5.2, M4-1):
 *
 * - **branch** — every module. The floor runs inside the restaurant: the
 *   cashier's sales, the kitchen queue and the customer board over the
 *   branch LAN, the printers, and the office. The realtime gateway is a
 *   provider of the composition itself, so a role without the floor never
 *   opens a socket server.
 * - **cloud** — the modules many tenants share: authentication, the people,
 *   the catalog that branches adopt (M4-6), the settings that flow down
 *   (M4-3), the reports that aggregate (M4-8), and the first-run setup that
 *   creates a tenant and an owner — plus the pairing of M4-2, the door the
 *   branch servers walk through once. The floor's modules are absent: sales
 *   reach the cloud through the sync of M4-4, not through POS routes, and
 *   there is no kitchen, board or printer to serve.
 *
 * A factory, not a static class: decorators evaluate at import time, and the
 * tests boot both compositions in one process. Offline product builds omit
 * the branch's cloud client module entirely.
 */
export function createAppModule(): Type<unknown> {
  const floorModules = [
    // The realtime layer first: modules below import its service, and the
    // branch composition registers the socket gateway as its own provider.
    RealtimeModule,
    // The orders of M2-4: the same rule, its routes carry `orders.create`
    // and `orders.read`.
    OrdersModule,
    // The kitchen screens and the board of M2-7: their routes carry
    // `kds.read`, and they read through the orders service.
    KdsModule,
    FloorModule,
    InventoryModule,
    AccountingModule,
    PeopleModule,
    // The shifts of M3-2: their routes carry `shifts.open`, `shifts.close`,
    // `shifts.force_close` and `reports.read`, and the orders module reads
    // the selling shift through their service.
    ShiftsModule,
    // The printing of M2-12: its routes carry `orders.reprint` and
    // `branch.write`, and its worker follows the orders module's sales.
    PrintingModule,
  ];

  @Module({
    imports: [
      // Registered exactly once, here. Async so the log level is read when the app
      // is created, not when this class is defined.
      LoggerModule.forRootAsync({
        imports: [ConfigModule],
        inject: [AppConfig],
        useFactory: (config: AppConfig) => ({
          pinoHttp: pinoHttpOptions(config.logLevel),
        }),
      }),
      ConfigModule,
      DbModule,
      // The nudge of M4-5: one voice for the composition — the cloud's
      // gateway holds the socket server, the settings writes speak through it.
      AuthModule,
      // After AuthModule: global guards run in module import order, and the
      // permission guard must see the user the session guard put on the request.
      RbacModule,
      SetupModule,
      // The catalog of M1-2: its routes carry `@Can` keys, so it comes after
      // RbacModule like every module with guarded routes does. Both roles:
      // the cloud holds the catalog the branches adopt (M4-6).
      CatalogModule,
      // The settings of M1-5: the same rule, its routes carry `branch.write`.
      // Both roles: the cloud is the source the branches pull from (M4-3).
      SettingsModule,
      // The office reports of M3-4: their routes carry `reports.read` and
      // `audit.read`. Both roles: the cloud aggregates what branches push.
      ReportsModule,
      // The people of M1-9: the same rule, its routes carry `users.write`.
      // Both roles: the cloud manages the people of every tenant of its own.
      UsersModule,
      // The pairing of M4-2, one side per role: the cloud mints the branches
      // and their one-time codes and holds the links; the branch asks to be
      // married and carries the token from then on. The routes carry
      // `pairing.manage`, and the exchange on the cloud is public by code.
      ...floorModules,
      HealthModule,
    ],
    // The one socket gateway per composition: the branch's LAN screens ride
    // the realtime gateway, and the cloud's branches ride the sync gateway
    // whose nudge makes a settings change cross the wire (M4-5).
    providers: [RealtimeGateway],
  })
  class AppModule {}

  return AppModule;
}
