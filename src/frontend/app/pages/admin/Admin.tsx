import { useAppValt } from '@/frontend/app/appValt';
import { AdminValt, AdminValtContext } from '@/frontend/app/pages/admin/adminValt';
import { useMemo, type ReactNode } from 'react';
import { useSnapshot } from 'valtio';

// The admin page's sections. Each has its own route in App.tsx; pages inside a section (an event's page) keep
// its tab active. Event admins see only the sections not marked superAdminOnly (#89).
const TABS: { id: string; href: string; label: string; superAdminOnly?: boolean }[] = [
  { id: 'connections', href: '/app/admin', label: 'Live connections' },
  { id: 'events', href: '/app/admin/events', label: 'Events', superAdminOnly: true },
  { id: 'users', href: '/app/admin/users', label: 'Users', superAdminOnly: true },
  { id: 'health', href: '/app/admin/health', label: 'Health', superAdminOnly: true },
  { id: 'announcement', href: '/app/admin/announcement', label: 'Announcement', superAdminOnly: true },
  { id: 'audit-log', href: '/app/admin/audit-log', label: 'Audit log', superAdminOnly: true }
];

export type AdminTab = 'connections' | 'events' | 'users' | 'health' | 'announcement' | 'audit-log';

const init = () => new AdminValt();

// The admin page's frame: tabs and the section's content. Super admins and event admins get past it.
export function AdminLayout({ tab, children }: { tab: AdminTab; children: ReactNode }) {
  const superAdminOnly = TABS.find((t) => t.id === tab)?.superAdminOnly;
  const appValt = useAppValt();
  const appSnap = useSnapshot(appValt.store);
  const valt = useMemo(init, []);

  if (!appSnap.user.isEventAdmin) {
    return (
      <div className='bg-base-100/95 flex-1 overflow-auto p-8'>
        <div role='status' className='alert max-w-xl'>
          You’re not an admin of any event. This page shows the live connections of the events you own or are an admin
          of.
        </div>
      </div>
    );
  }

  // The tabs bar matches the event workspace's (EventLayout).
  return (
    <AdminValtContext.Provider value={valt}>
      <div className='flex-1 min-h-0 flex flex-col'>
        <nav aria-label='Admin' className='flex-none bg-base-200 px-8 border-b border-base-300'>
          <div role='tablist' className='tabs tabs-border flex-nowrap overflow-x-auto -ml-3'>
            {TABS.filter((t) => appSnap.user.isSuperAdmin || !t.superAdminOnly).map((t) => (
              <a
                key={t.id}
                role='tab'
                href={t.href}
                aria-current={t.id === tab ? 'page' : undefined}
                className={`tab whitespace-nowrap ${t.id === tab ? 'tab-active' : ''}`}
              >
                {t.label}
              </a>
            ))}
          </div>
        </nav>
        <div className='bg-base-100/95 flex-1 overflow-auto p-8'>
          {superAdminOnly && !appSnap.user.isSuperAdmin ? (
            <div role='status' className='alert max-w-xl'>
              Only super admins can see this section.
            </div>
          ) : (
            children
          )}
        </div>
      </div>
    </AdminValtContext.Provider>
  );
}

AdminLayout.displayName = 'AdminLayout';
