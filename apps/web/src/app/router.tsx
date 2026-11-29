import { createBrowserRouter, Navigate, type RouteObject } from 'react-router';

import {
  KDS_ROLE_KEYS,
  landingPathFor,
  MANAGEMENT_ROLE_KEYS,
  WAITER_ROLE_KEYS,
} from '../features/auth/roles.js';
import { AuditPage } from '../surfaces/admin/audit/audit-page.js';
import { CatalogPage } from '../surfaces/admin/catalog/catalog-page.js';
import { CombosPage } from '../surfaces/admin/catalog/combo-builder/combos-page.js';
import { ItemEditorPage } from '../surfaces/admin/catalog/item-editor/item-editor-page.js';
import { ModifiersPage } from '../surfaces/admin/catalog/modifiers/modifiers-page.js';
import { AdminLayout } from '../surfaces/admin/layout/admin-layout.js';
import { ReportsPage } from '../surfaces/admin/reports/reports-page.js';
import { SettingsPage } from '../surfaces/admin/settings/settings-page.js';
import { UsersPage } from '../surfaces/admin/users/users-page.js';
import { Board } from '../surfaces/board/board.js';
import { Kds } from '../surfaces/kds/kds.js';
import { Login } from '../surfaces/login/login.js';
import { Pos } from '../surfaces/pos/pos.js';
import { Waiter } from '../surfaces/waiter/waiter.js';
import { RequireRoles } from './require-roles.js';
import { RequireSession } from './require-session.js';

/**
 * The routes of the foundation phase. `/` sends every signed-in user to the
 * screen their roles work from; the four skeletons sit behind the session
 * guard, and the dashboard and kitchen screens behind their roles as well.
 */
export function createRoutes(): RouteObject[] {
  return [
    { path: '/login', element: <Login /> },
    {
      path: '/',
      element: (
        <RequireSession>
          {(user) => <Navigate to={landingPathFor(user)} replace />}
        </RequireSession>
      ),
    },
    {
      path: '/pos',
      element: <RequireSession>{(user) => <Pos user={user} />}</RequireSession>,
    },
    {
      path: '/waiter',
      element: (
        <RequireSession>
          {(user) => (
            <RequireRoles user={user} allowed={WAITER_ROLE_KEYS}>
              <Waiter />
            </RequireRoles>
          )}
        </RequireSession>
      ),
    },
    {
      path: '/admin',
      element: (
        <RequireSession>
          {(user) => (
            <RequireRoles user={user} allowed={MANAGEMENT_ROLE_KEYS}>
              <AdminLayout user={user} />
            </RequireRoles>
          )}
        </RequireSession>
      ),
      // The sections of the dashboard, in menu order. Users and settings
      // arrive as their milestones land (M1-9, M1-10).
      children: [
        { index: true, element: <Navigate to="/admin/catalog" replace /> },
        { path: 'catalog', element: <CatalogPage /> },
        // The item editor of M1-7, beside its list.
        { path: 'catalog/items/:itemId', element: <ItemEditorPage /> },
        // The modifier groups and the combo builder of M1-8, beside their list.
        { path: 'catalog/modifiers', element: <ModifiersPage /> },
        { path: 'catalog/combos', element: <CombosPage /> },
        // The people of M1-9, beside the read-only roles display.
        { path: 'users', element: <UsersPage /> },
        // The branch's settings of M1-10: the last section of the dashboard.
        { path: 'settings', element: <SettingsPage /> },
        // The office reports of M3-7 and the movement ledger of M3-8.
        { path: 'reports', element: <ReportsPage /> },
        { path: 'audit', element: <AuditPage /> },
      ],
    },
    {
      path: '/kds/:deviceId',
      element: (
        <RequireSession>
          {(user) => (
            <RequireRoles user={user} allowed={KDS_ROLE_KEYS}>
              <Kds />
            </RequireRoles>
          )}
        </RequireSession>
      ),
    },
    {
      path: '/board',
      element: (
        <RequireSession>
          {(user) => (
            <RequireRoles user={user} allowed={KDS_ROLE_KEYS}>
              <Board />
            </RequireRoles>
          )}
        </RequireSession>
      ),
    },
  ];
}

export const router = createBrowserRouter(createRoutes());
