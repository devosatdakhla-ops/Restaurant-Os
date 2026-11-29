import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router';

/** The three pages of the menu section, in the manager's reading order. */
const TABS = [
  { to: '/admin/catalog', key: 'admin.catalog.tabs.items' },
  { to: '/admin/catalog/modifiers', key: 'admin.catalog.tabs.modifiers' },
  { to: '/admin/catalog/combos', key: 'admin.catalog.tabs.combos' },
] as const;

/** The tab bar every catalog page carries, so the section stays one place. */
export function CatalogTabs() {
  const { t } = useTranslation();
  return (
    <nav aria-label={t('admin.catalog.tabs.label')} className="flex gap-1">
      {TABS.map((tab) => (
        <NavLink
          key={tab.to}
          to={tab.to}
          className={({ isActive }) =>
            `rounded-md px-3 py-2 text-sm ${
              isActive
                ? 'bg-brand font-semibold text-on-brand'
                : 'text-fg-muted hover:bg-surface-sunken'
            }`
          }
        >
          {t(tab.key)}
        </NavLink>
      ))}
    </nav>
  );
}
