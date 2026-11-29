import { resolve } from 'node:path';

import {
  createDatabase,
  createDemoRestaurant,
  isPostgresUrl,
  runMigrations,
  type SeedInput,
  type SeedResult,
  type SeedStaffMember,
} from '@ros/db';
import type { RoleKey } from '@ros/shared/permissions';

import { findMigrationsFolder } from '../db/migrations-folder.js';
import {
  loadOrCreateKeyFile,
  pinLookupDigest,
} from '../modules/auth/pin-lookup.js';
import { hashPassword, hashPin } from '../modules/auth/secrets.js';

/**
 * `npm run seed` — a demo restaurant with known sign-ins, for development:
 *
 *   npm run seed                      branch: PGlite under ./data
 *   DATABASE_URL=postgres://... npm run seed    cloud: a PostgreSQL server
 *
 * The restaurant is the one `createDemoRestaurant` builds (tenant, branch,
 * the five roles, one user per role), and the sign-ins are printed at the
 * end. Running it again changes nothing: the server is already bound.
 */

const STAFF: {
  roleKey: Exclude<RoleKey, 'owner'>;
  displayName: string;
  pin: string;
}[] = [
  { roleKey: 'global_manager', displayName: 'أمين المدير العام', pin: '2345' },
  { roleKey: 'branch_manager', displayName: 'رشيد مدير الفرع', pin: '3456' },
  { roleKey: 'cashier', displayName: 'هدى الكاشير', pin: '1234' },
  { roleKey: 'kitchen', displayName: 'كمال المطبخ', pin: '4567' },
];

const OWNER = {
  displayName: 'سليم المالك',
  email: 'owner@demo.local',
  password: 'owner-password-1',
};

async function buildInput(dataDir: string): Promise<SeedInput> {
  const key = await loadOrCreateKeyFile(dataDir);
  const staff: SeedStaffMember[] = [];
  for (const member of STAFF) {
    staff.push({
      roleKey: member.roleKey,
      displayName: member.displayName,
      pinLookup: pinLookupDigest(member.pin, key),
      pinHash: await hashPin(member.pin),
    });
  }
  return {
    tenantName: 'مطاعم الأصالة',
    branchName: 'الفرع الرئيسي',
    branchCode: 'A1',
    owner: {
      displayName: OWNER.displayName,
      email: OWNER.email,
      passwordHash: await hashPassword(OWNER.password),
    },
    staff,
  };
}

function print(result: SeedResult): void {
  const lines = [
    '',
    'المطعم التجريبي جاهز. طريقة الدخول:',
    '',
    '  الإدارة (بريد وكلمة مرور):',
    `    ${OWNER.displayName}  ${OWNER.email}  /  ${OWNER.password}`,
    '',
    '  الشاشات (رمز PIN):',
  ];
  for (const member of STAFF) {
    lines.push(`    ${member.pin}  ${member.displayName}  (${member.roleKey})`);
  }
  lines.push(
    '',
    `tenant: ${result.tenantId}`,
    `branch: ${result.branchId}`,
    '',
  );
  console.log(lines.join('\n'));
}

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  const dataDir = resolve(process.env.DATA_DIR ?? './data');
  const database =
    url && isPostgresUrl(url)
      ? await createDatabase({ kind: 'pg', url })
      : await createDatabase({
          kind: 'pglite',
          dataDir: resolve(dataDir, 'pglite'),
        });

  await runMigrations(database, {
    migrationsFolder: findMigrationsFolder(import.meta.url),
  });
  const result = await createDemoRestaurant(
    database.db,
    await buildInput(dataDir),
  );
  await database.close();

  if (result === null) {
    console.log('المطعم التجريبي موجود أصلاً: لم يتغير شيء.');
  } else {
    print(result);
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
