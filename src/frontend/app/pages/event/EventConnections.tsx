import { eventIdFromPath } from '@/eventUrls';
import { EventConnections } from '@/frontend/app/pages/admin/AdminEvent';
import { AdminValt, AdminValtContext } from '@/frontend/app/pages/admin/adminValt';
import { useMemo } from 'react';

const init = () => new AdminValt();

// The event's Connections tab: the same page as /admin/events/:id, inside the event workspace.
export const EventConnectionsPage = () => {
  const valt = useMemo(init, []);
  const eventId = eventIdFromPath(window.location.pathname) ?? '';

  return (
    <AdminValtContext.Provider value={valt}>
      <div className='bg-base-100/95 flex-1 overflow-auto p-8'>
        <EventConnections eventId={eventId} inEvent />
      </div>
    </AdminValtContext.Provider>
  );
};

EventConnectionsPage.displayName = 'EventConnectionsPage';
