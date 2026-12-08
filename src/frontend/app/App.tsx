import '../base.css';

import { AdminEvent } from '@/frontend/app/pages/admin/AdminEvent';
import { AdminUser } from '@/frontend/app/pages/admin/AdminUser';
import { AnnouncementPage } from '@/frontend/app/pages/admin/AnnouncementPage';
import { AuditLog } from '@/frontend/app/pages/admin/AuditLog';
import { Events as AdminEvents } from '@/frontend/app/pages/admin/Events';
import { Health } from '@/frontend/app/pages/admin/Health';
import { Users } from '@/frontend/app/pages/admin/Users';
import { LiveConnections } from '@/frontend/app/pages/admin/LiveConnections';
import { AppValt, AppValtContext } from '@/frontend/app/appValt';
import { EmailConfirmBanner } from '@/frontend/app/EmailConfirm';
import { NavBar } from '@/frontend/app/NavBar';
import { EventConnectionsPage } from '@/frontend/app/pages/event/EventConnections';
import { EventHome } from '@/frontend/app/pages/event/EventHome';
import { inEventLayout } from '@/frontend/app/pages/event/EventLayout';
import { Events } from '@/frontend/app/pages/events/Events';
import { Grade } from '@/frontend/app/pages/grade/Grade';
import { Languages } from '@/frontend/app/pages/languages/Languages';
import { Permissions } from '@/frontend/app/pages/permissions/Permissions';
import { Questions } from '@/frontend/app/pages/questions/Questions';
import { Results } from '@/frontend/app/pages/results/Results';
import { Run } from '@/frontend/app/pages/runs/Run';
import { Settings } from '@/frontend/app/pages/settings/Settings';
import { Teams } from '@/frontend/app/pages/teams/Teams';
import { AnnouncementBanner } from '@/frontend/components/AnnouncementBanner';
import { Loading } from '@/frontend/components/Loading';
import { useRouter, type Routes } from '@/frontend/utils/useRouter';
import { useMemo, type ElementType } from 'react';
import { useSnapshot } from 'valtio';

const routes: Routes = new Map([
  // The event workspace (#15): each section has its own route, so moving between them re-renders.
  [/^\/events\/[^/]+\/languages\/?$/, inEventLayout('languages', Languages)],
  [/^\/events\/[^/]+\/questions\/?$/, inEventLayout('questions', Questions)],
  [/^\/events\/[^/]+\/teams\/?$/, inEventLayout('teams', Teams)],
  [/^\/events\/[^/]+\/permissions\/?$/, inEventLayout('permissions', Permissions)],
  [/^\/events\/[^/]+\/run\/?$/, inEventLayout('run', Run)],
  [/^\/events\/[^/]+\/connections\/?$/, inEventLayout('connections', EventConnectionsPage)],
  [/^\/events\/[^/]+\/grade\/?$/, inEventLayout('grade', Grade)],
  [/^\/events\/[^/]+\/results\/?$/, inEventLayout('results', Results)],
  [/^\/events\/[^/]+\/?$/, EventHome],
  [/^\/settings/, Settings],
  [/^\/admin\/events\/[^/]+/, AdminEvent],
  [/^\/admin\/events\/?$/, AdminEvents],
  [/^\/admin\/audit-log/, AuditLog],
  [/^\/admin\/health/, Health],
  [/^\/admin\/announcement/, AnnouncementPage],
  [/^\/admin\/users\/[^/]+/, AdminUser],
  [/^\/admin\/users\/?$/, Users],
  [/^\/admin\/?$/, LiveConnections],
  [/^\/$/, Events]
] as [RegExp, ElementType][]);

const init = () => {
  const appValt = new AppValt();

  appValt.init();

  return appValt;
};

export function App() {
  const appValt = useMemo(init, []);
  const snap = useSnapshot(appValt.store);
  const Page = useRouter(routes);

  if (!snap.init) {
    return <Loading />;
  }

  return (
    <AppValtContext.Provider value={appValt}>
      <div className='absolute inset-0 flex flex-col'>
        <NavBar pathname={window.location.pathname} />
        <AnnouncementBanner />
        <EmailConfirmBanner pathname={window.location.pathname} />
        <Page />
      </div>
    </AppValtContext.Provider>
  );
}

App.displayName = 'App';
