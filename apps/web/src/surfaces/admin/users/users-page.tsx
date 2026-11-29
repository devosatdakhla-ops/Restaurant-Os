import { BUILT_IN_ROLE_KEYS } from '@ros/shared/permissions';
import type { RoleDto, UserDto } from '@ros/shared/schemas/users';
import { type UserRoleKeysInput } from '@ros/shared/schemas/users';
import { Button, Dialog, Input } from '@ros/ui';
import type { TFunction } from 'i18next';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  useCreateUser,
  useResetPin,
  useRoles,
  useUpdateUser,
  useUsers,
} from '../../../features/users/users-data.js';
import { describeUsersErrorKey } from '../../../features/users/users-errors.js';

/** What the page says under the toolbar after the last action, until the next one. */
type PageStatus = { tone: 'success' | 'error'; text: string };

/** The sign-in way a new floor or office member gets, per the create dialog's radio. */
type SignInWay = 'pin' | 'password';

/**
 * The people of the branch (M1-9): the list with each member's roles and
 * state, the create dialog with one way to sign in, the edit dialog with its
 * roles, the PIN reset, and the built-in roles' permission keys for the
 * read-only display. No screen ever shows a PIN or a password: the fields
 * take them once, the API answers without them, and the schemas would refuse
 * a secret that tried to ride back.
 */
export function UsersPage() {
  const { t } = useTranslation();
  const people = useUsers();
  const roles = useRoles();
  const deactivate = useUpdateUser();

  const [status, setStatus] = useState<PageStatus | null>(null);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<UserDto | null>(null);
  const [resettingPinOf, setResettingPinOf] = useState<UserDto | null>(null);

  const loading = people.isPending || roles.isPending;
  // The convention of the catalog pages: only a query that actually errored
  // names the failure. A pending query's `error` is null, not undefined.
  const failed =
    (people.isError ? people.error : undefined) ??
    (roles.isError ? roles.error : undefined);

  const roleRows = useMemo(
    () => orderRolesCanonically(roles.data ?? []),
    [roles.data],
  );

  if (failed !== undefined) {
    return (
      <section className="flex flex-col gap-3">
        <h1 className="text-2xl font-bold text-fg">{t('admin.users.title')}</h1>
        <div
          role="alert"
          className="flex items-center gap-3 rounded-md bg-surface-raised p-4 text-fg"
        >
          <span>
            {t('admin.users.loadFailed')} — {t(describeUsersErrorKey(failed))}
          </span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              void people.refetch();
              void roles.refetch();
            }}
          >
            {t('admin.users.retry')}
          </Button>
        </div>
      </section>
    );
  }

  if (loading) {
    return (
      <section className="flex flex-col gap-3">
        <h1 className="text-2xl font-bold text-fg">{t('admin.users.title')}</h1>
        <p role="status" className="text-fg-muted">
          {t('admin.users.loading')}
        </p>
      </section>
    );
  }

  const members = people.data ?? [];

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-fg">{t('admin.users.title')}</h1>
        <Button size="sm" onClick={() => setCreating(true)}>
          {t('admin.users.add')}
        </Button>
      </div>

      {status !== null ? (
        <p
          role="status"
          className={`rounded-md p-3 ${status.tone === 'success' ? 'bg-surface-raised text-fg' : 'bg-surface-raised text-danger'}`}
        >
          {status.text}
        </p>
      ) : null}

      {members.length === 0 ? (
        <p className="text-fg-muted">{t('admin.users.empty')}</p>
      ) : (
        <ul className="flex flex-col gap-2" aria-label={t('admin.users.title')}>
          {members.map((member) => (
            <li
              key={member.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-surface-raised p-4"
            >
              <div className="flex min-w-0 flex-col gap-1">
                <p className="font-semibold text-fg">
                  {member.displayName}
                  {!member.isActive ? (
                    <span className="ms-2 rounded bg-surface-sunken px-2 py-0.5 text-sm text-fg-muted">
                      {t('admin.users.statusInactive')}
                    </span>
                  ) : null}
                </p>
                <p className="text-sm text-fg-muted">
                  {member.email ?? t('admin.users.byPin')}
                </p>
                <p className="flex flex-wrap gap-1 text-sm">
                  {member.roleKeys.map((key) => (
                    <span
                      key={key}
                      className="rounded bg-surface-sunken px-2 py-0.5 text-fg-muted"
                    >
                      {roleDisplayName(key, t)}
                    </span>
                  ))}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setEditing(member)}
                >
                  {t('admin.users.edit')}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setResettingPinOf(member)}
                >
                  {t('admin.users.resetPin')}
                </Button>
                <Button
                  variant={member.isActive ? 'danger' : 'secondary'}
                  size="sm"
                  loading={deactivate.isPending}
                  onClick={() => {
                    setStatus(null);
                    deactivate.mutate(
                      { id: member.id, input: { isActive: !member.isActive } },
                      {
                        onSuccess: (updated) => {
                          setStatus({
                            tone: 'success',
                            text: t(
                              updated.isActive
                                ? 'admin.users.activated'
                                : 'admin.users.deactivated',
                              { name: updated.displayName },
                            ),
                          });
                        },
                        onError: (error) => {
                          setStatus({
                            tone: 'error',
                            text: t(describeUsersErrorKey(error)),
                          });
                        },
                      },
                    );
                  }}
                >
                  {t(
                    member.isActive
                      ? 'admin.users.deactivate'
                      : 'admin.users.activate',
                  )}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <section
        className="mt-4 flex flex-col gap-2"
        aria-label={t('admin.users.rolesHeading')}
      >
        <h2 className="text-lg font-bold text-fg">
          {t('admin.users.rolesHeading')}
        </h2>
        <p className="text-sm text-fg-muted">{t('admin.users.rolesHint')}</p>
        <ul className="grid gap-2 md:grid-cols-2">
          {roleRows.map((role) => (
            <li key={role.key} className="rounded-md bg-surface-raised p-4">
              <p className="font-semibold text-fg">
                {roleDisplayName(role.key, t)}
                {role.isSystem ? (
                  <span className="ms-2 text-sm font-normal text-fg-muted">
                    {t('admin.users.systemRole')}
                  </span>
                ) : null}
              </p>
              <ul className="mt-2 flex flex-wrap gap-1">
                {role.permissions.map((permission) => (
                  <li
                    key={permission}
                    className="rounded bg-surface-sunken px-2 py-0.5 font-mono text-xs text-fg-muted"
                  >
                    {permission}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </section>

      <CreateUserDialog
        open={creating}
        roles={roleRows}
        onClose={() => setCreating(false)}
        onCreated={(created) => {
          setCreating(false);
          setStatus({
            tone: 'success',
            text: t('admin.users.created', { name: created.displayName }),
          });
        }}
        onError={(error) =>
          setStatus({ tone: 'error', text: t(describeUsersErrorKey(error)) })
        }
      />

      {editing !== null ? (
        <EditUserDialog
          user={editing}
          roles={roleRows}
          onClose={() => setEditing(null)}
          onSaved={(saved) => {
            setEditing(null);
            setStatus({
              tone: 'success',
              text: t('admin.users.updated', { name: saved.displayName }),
            });
          }}
          onError={(error) =>
            setStatus({ tone: 'error', text: t(describeUsersErrorKey(error)) })
          }
        />
      ) : null}

      {resettingPinOf !== null ? (
        <ResetPinDialog
          user={resettingPinOf}
          onClose={() => setResettingPinOf(null)}
          onReset={(reset) => {
            setResettingPinOf(null);
            setStatus({
              tone: 'success',
              text: t('admin.users.pinReset', { name: reset.displayName }),
            });
          }}
          onError={(error) =>
            setStatus({ tone: 'error', text: t(describeUsersErrorKey(error)) })
          }
        />
      ) : null}
    </section>
  );
}

interface RoleChoiceProps {
  roles: RoleDto[];
  onClose: () => void;
  onCreated: (user: UserDto) => void;
  onError: (error: unknown) => void;
}

/** The checkboxes of the roles dialog, in the built-in order, custom roles last. */
function RoleCheckboxes({
  roles,
  chosen,
  onToggle,
}: {
  roles: RoleDto[];
  chosen: string[];
  onToggle: (key: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-sm font-medium text-fg">
        {t('admin.users.roles')}
      </legend>
      {roles.map((role) => (
        <label key={role.key} className="flex items-center gap-2 text-fg">
          <input
            type="checkbox"
            checked={chosen.includes(role.key)}
            onChange={() => onToggle(role.key)}
          />
          {roleDisplayName(role.key, t)}
        </label>
      ))}
    </fieldset>
  );
}

/** The create dialog of M1-9: a name, one way to sign in, and the roles. */
function CreateUserDialog({
  open,
  roles,
  onClose,
  onCreated,
  onError,
}: RoleChoiceProps & {
  open: boolean;
  onCreated: (user: UserDto) => void;
}) {
  const { t } = useTranslation();
  const create = useCreateUser();
  const [displayName, setDisplayName] = useState('');
  const [way, setWay] = useState<SignInWay>('pin');
  const [pin, setPin] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [chosen, setChosen] = useState<string[]>(['cashier']);
  const [fieldError, setFieldError] = useState<string | null>(null);

  const reset = (): void => {
    setDisplayName('');
    setWay('pin');
    setPin('');
    setEmail('');
    setPassword('');
    setChosen(['cashier']);
    setFieldError(null);
  };

  const submit = (): void => {
    const name = displayName.trim();
    if (name.length === 0) {
      setFieldError(t('admin.users.createDialog.nameRequired'));
      return;
    }
    if (chosen.length === 0) {
      setFieldError(t('admin.users.createDialog.rolesRequired'));
      return;
    }
    if (way === 'pin' && !/^\d{4,8}$/.test(pin)) {
      setFieldError(t('admin.users.createDialog.pinInvalid'));
      return;
    }
    if (way === 'password') {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        setFieldError(t('admin.users.createDialog.emailInvalid'));
        return;
      }
      if (password.length < 8) {
        setFieldError(t('admin.users.createDialog.passwordInvalid'));
        return;
      }
    }

    create.mutate(
      way === 'pin'
        ? { displayName: name, pin, roleKeys: toRoleKeysInput(chosen) }
        : {
            displayName: name,
            email,
            password,
            roleKeys: toRoleKeysInput(chosen),
          },
      {
        onSuccess: (user) => {
          reset();
          onCreated(user);
        },
        onError,
      },
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          reset();
          onClose();
        }
      }}
      title={t('admin.users.createDialog.title')}
    >
      <div className="flex flex-col gap-4">
        <Input
          label={t('admin.users.createDialog.name')}
          value={displayName}
          onChange={(event) => setDisplayName(event.target.value)}
        />

        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-medium text-fg">
            {t('admin.users.createDialog.signInWay')}
          </legend>
          <label className="flex items-center gap-2 text-fg">
            <input
              type="radio"
              name="sign-in-way"
              checked={way === 'pin'}
              onChange={() => setWay('pin')}
            />
            {t('admin.users.byPin')}
          </label>
          <label className="flex items-center gap-2 text-fg">
            <input
              type="radio"
              name="sign-in-way"
              checked={way === 'password'}
              onChange={() => setWay('password')}
            />
            {t('admin.users.byEmail')}
          </label>
        </fieldset>

        {way === 'pin' ? (
          <Input
            label={t('admin.users.createDialog.pin')}
            inputMode="numeric"
            autoComplete="off"
            value={pin}
            onChange={(event) => setPin(event.target.value)}
          />
        ) : (
          <>
            <Input
              label={t('admin.users.createDialog.email')}
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
            <Input
              label={t('admin.users.createDialog.password')}
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </>
        )}

        <RoleCheckboxes
          roles={roles}
          chosen={chosen}
          onToggle={(key) =>
            setChosen((current) =>
              current.includes(key)
                ? current.filter((row) => row !== key)
                : [...current, key],
            )
          }
        />

        {fieldError !== null ? (
          <p role="alert" className="text-sm text-danger">
            {fieldError}
          </p>
        ) : null}

        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {t('admin.users.cancel')}
          </Button>
          <Button type="submit" loading={create.isPending} onClick={submit}>
            {t('admin.users.createDialog.create')}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

interface EditUserDialogProps {
  user: UserDto;
  roles: RoleDto[];
  onClose: () => void;
  onSaved: (user: UserDto) => void;
  onError: (error: unknown) => void;
}

/** The edit dialog: the name and the roles. The state toggles from the row. */
function EditUserDialog({
  user,
  roles,
  onClose,
  onSaved,
  onError,
}: EditUserDialogProps) {
  const { t } = useTranslation();
  const update = useUpdateUser();
  const [displayName, setDisplayName] = useState(user.displayName);
  const [chosen, setChosen] = useState<string[]>(user.roleKeys);
  const [fieldError, setFieldError] = useState<string | null>(null);

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t('admin.users.editDialog.title')}
    >
      <div className="flex flex-col gap-4">
        <Input
          label={t('admin.users.createDialog.name')}
          value={displayName}
          onChange={(event) => setDisplayName(event.target.value)}
        />
        <RoleCheckboxes
          roles={roles}
          chosen={chosen}
          onToggle={(key) =>
            setChosen((current) =>
              current.includes(key)
                ? current.filter((row) => row !== key)
                : [...current, key],
            )
          }
        />
        {fieldError !== null ? (
          <p role="alert" className="text-sm text-danger">
            {fieldError}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {t('admin.users.cancel')}
          </Button>
          <Button
            loading={update.isPending}
            onClick={() => {
              const name = displayName.trim();
              if (name.length === 0) {
                setFieldError(t('admin.users.createDialog.nameRequired'));
                return;
              }
              if (chosen.length === 0) {
                setFieldError(t('admin.users.createDialog.rolesRequired'));
                return;
              }
              update.mutate(
                {
                  id: user.id,
                  input: {
                    displayName: name,
                    roleKeys: toRoleKeysInput(chosen),
                  },
                },
                { onSuccess: onSaved, onError },
              );
            }}
          >
            {t('admin.users.editDialog.save')}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

interface ResetPinDialogProps {
  user: UserDto;
  onClose: () => void;
  onReset: (user: UserDto) => void;
  onError: (error: unknown) => void;
}

/** The PIN reset dialog: the new PIN once, and nothing of it comes back. */
function ResetPinDialog({
  user,
  onClose,
  onReset,
  onError,
}: ResetPinDialogProps) {
  const { t } = useTranslation();
  const resetPin = useResetPin();
  const [pin, setPin] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t('admin.users.pinDialog.title', { name: user.displayName })}
      description={t('admin.users.pinDialog.hint')}
    >
      <div className="flex flex-col gap-4">
        <Input
          label={t('admin.users.pinDialog.pin')}
          inputMode="numeric"
          autoComplete="off"
          value={pin}
          onChange={(event) => setPin(event.target.value)}
        />
        {fieldError !== null ? (
          <p role="alert" className="text-sm text-danger">
            {fieldError}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {t('admin.users.cancel')}
          </Button>
          <Button
            loading={resetPin.isPending}
            onClick={() => {
              if (!/^\d{4,8}$/.test(pin)) {
                setFieldError(t('admin.users.pinDialog.pinInvalid'));
                return;
              }
              resetPin.mutate(
                { id: user.id, input: { pin } },
                {
                  onSuccess: (reset) => {
                    setPin('');
                    setFieldError(null);
                    onReset(reset);
                  },
                  onError,
                },
              );
            }}
          >
            {t('admin.users.pinDialog.save')}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

/** The roles in the built-in order; a custom role keeps its place at the end. */
function orderRolesCanonically(roles: RoleDto[]): RoleDto[] {
  const rank: Map<string, number> = new Map(
    BUILT_IN_ROLE_KEYS.map((key, index) => [key, index] as const),
  );
  return [...roles].sort(
    (a, b) => (rank.get(a.key) ?? rank.size) - (rank.get(b.key) ?? rank.size),
  );
}

/** The role's name in the manager's language; an unknown key says itself. */
function roleDisplayName(key: string, t: TFunction): string {
  return t(`admin.users.roleNames.${key}`, { defaultValue: key });
}

/** The keys the schema accepts: the built-in ones, until custom roles land. */
const ROLE_KEY_SET = new Set<string>(BUILT_IN_ROLE_KEYS);

const toRoleKeysInput = (keys: string[]): UserRoleKeysInput =>
  keys.filter((key) => ROLE_KEY_SET.has(key)) as UserRoleKeysInput;
