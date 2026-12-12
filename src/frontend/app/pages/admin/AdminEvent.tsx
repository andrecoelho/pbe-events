import { FloatingTip } from '@/frontend/components/FloatingTip';
import { LanguageBadge } from '@/frontend/components/LanguageBadge';
import { SortHeader, sortRows, useSort } from '@/frontend/components/SortHeader';
import { eventUrl } from '@/eventUrls';
import { useAppValt } from '@/frontend/app/appValt';
import { AdminLayout } from '@/frontend/app/pages/admin/Admin';
import {
  formatAgo,
  formatDuration,
  ROLE_BADGES,
  ROLE_LABELS,
  RUN_STATUS,
  TEAM_STATUS
} from '@/frontend/app/pages/admin/adminFormat';
import { useAdminValt } from '@/frontend/app/pages/admin/adminValt';
import { confirmModal } from '@/frontend/components/ConfirmModal';
import { OFFLINE_REASON_LABELS } from '@/types';
import { toast } from '@/frontend/components/Toast';
import { reportFailure } from '@/frontend/utils/api';
import { useEffect, useState, type FormEvent } from 'react';
import { useSnapshot } from 'valtio';

// /admin/events/:id
const eventIdFromUrl = () => window.location.pathname.match(/^\/app\/admin\/events\/([^/]+)/)?.[1] ?? '';

// Super admins reach event pages from the Events tab; event admins from Live connections.
function BackLink() {
  const { isSuperAdmin } = useSnapshot(useAppValt().store).user;

  return (
    <a className='link link-hover text-sm' href={isSuperAdmin ? '/app/admin/events' : '/app/admin'}>
      ← {isSuperAdmin ? 'Events' : 'Live connections'}
    </a>
  );
}

// Super admins only (#59): join or leave the event, and transfer its ownership.
function Management({ eventId, myRole }: { eventId: string; myRole: string | null }) {
  const valt = useAdminValt();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleJoin = async () => {
    const result = await valt.manageEvent(eventId, 'join');

    reportFailure(result);

    if (result.ok) {
      toast.show({ type: 'success', message: 'You’re an admin of this event now. It’s on your Events page.' });
    }
  };

  const handleLeave = async () => {
    if (
      await confirmModal.open(
        'Leave this event? You’ll lose your role on it; as a super admin you can still see it here.'
      )
    ) {
      reportFailure(await valt.manageEvent(eventId, 'leave'));
    }
  };

  const handleTransfer = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (
      !(await confirmModal.open(
        `Make ${email.trim()} the owner of this event? The current owner stays on as an admin.`
      ))
    ) {
      return;
    }

    const result = await valt.manageEvent(eventId, 'transfer', email);

    setError(result.ok ? null : result.error);

    if (result.ok) {
      setEmail('');
      toast.show({ type: 'success', message: 'Ownership transferred.' });
    }
  };

  return (
    <section className='flex flex-col gap-3'>
      <h3 className='text-lg font-semibold'>Manage</h3>
      <div className='flex flex-wrap items-center gap-3'>
        {myRole ? (
          <>
            <span>
              You’re {myRole === 'owner' ? 'the owner' : `${myRole === 'admin' ? 'an admin' : 'a judge'}`} of this
              event.
            </span>
            {myRole !== 'owner' && (
              <button className='btn btn-sm' onClick={handleLeave}>
                Leave event
              </button>
            )}
          </>
        ) : (
          <>
            <span>You’re not in this event.</span>
            <button className='btn btn-sm' onClick={handleJoin}>
              Add me as admin
            </button>
            <span className='text-sm text-base-content/70'>To open its screens and help debug it.</span>
          </>
        )}
      </div>
      <form onSubmit={handleTransfer} className='flex flex-wrap items-center gap-3'>
        <label className='input input-sm w-full max-w-sm'>
          <span className='label'>New owner</span>
          <input
            type='email'
            placeholder='Their account’s email'
            value={email}
            onChange={(e) => setEmail(e.currentTarget.value)}
            required
          />
        </label>
        <button type='submit' className='btn btn-sm'>
          Transfer ownership
        </button>
        {error && <span className='text-error text-sm'>{error}</span>}
      </form>
    </section>
  );
}

type ConnectionColumn = 'role' | 'who' | 'connectedFor' | 'lastMessage';
type TeamColumn = 'number' | 'name' | 'language' | 'connection' | 'connectedFor' | 'lastMessage';

const ROLE_ORDER = Object.keys(ROLE_LABELS);

// An event's live connections: the run's state, who is connected, its teams' devices and its people. Shown inside
// Admin (/admin/events/:id, with super admins' tools) and in the event's Connections tab (`inEvent`), where the
// navbar's breadcrumbs and the tabs stand in for the back link, the name and the Run link.
export function EventConnections({ eventId, inEvent = false }: { eventId: string; inEvent?: boolean }) {
  const valt = useAdminValt();
  const snap = useSnapshot(valt.store.event);
  const { isSuperAdmin } = useSnapshot(useAppValt().store).user;
  const [connectionSort, sortConnections] = useSort<ConnectionColumn>({ column: 'role', direction: 'asc' });
  const [teamSort, sortTeams] = useSort<TeamColumn>({ column: 'number', direction: 'asc' });

  useEffect(() => valt.poll(() => valt.loadEvent(eventId)), [valt, eventId]);

  if (!snap.loaded) {
    return <span className='loading loading-spinner' />;
  }

  if (!snap.data) {
    return (
      <div className='flex flex-col gap-4 max-w-6xl'>
        {!inEvent && <BackLink />}
        <div role='alert' className='alert alert-error'>
          {snap.error}
        </div>
      </div>
    );
  }

  const { event, live, teams, myRole, serverTime } = snap.data;
  const canRun = myRole === 'owner' || myRole === 'admin';

  // For a live event in a bad state (#100): every screen waits for a click on Reconnect, so the room comes back
  // together.
  const handleDisconnectEveryone = async () => {
    const confirmed = await confirmModal.open(
      `Disconnect everyone from “${event.name}”? ` +
        (live?.runStatus === 'in_progress' ? 'The run is paused first, so no one loses time. ' : '') +
        'Every open screen of this event (run, presenter, judges, results and teams) is disconnected and shows a ' +
        'Reconnect button; nothing reconnects until someone clicks it. Answers and grades already saved are kept.'
    );

    if (confirmed) {
      const result = await valt.disconnectEvent(event.id);

      toast.show(
        result.ok
          ? { type: 'success', message: 'Everyone was disconnected. Tell the room when to click Reconnect.' }
          : { type: 'error', message: `Couldn’t disconnect everyone. ${result.error}` }
      );
    }
  };

  // No confirmation (#110): the team can join again with its code.
  const handleDisconnect = async (team: { id: string; number: number }) => {
    const result = await valt.disconnectTeam(event.id, team.id);

    toast.show(
      result.ok
        ? { type: 'success', message: `Team ${team.number} disconnected.` }
        : { type: 'error', message: `Couldn’t disconnect the team. ${result.error}` }
    );
  };
  const connectedTeams = teams.filter((team) => team.status === 'connected').length;

  return (
    <div className='flex flex-col gap-4 max-w-6xl'>
      {/* Tips kept inside the window: daisyUI's were cut off at the page's edge. */}
      <FloatingTip />
      <div className='flex flex-col gap-2'>
        {!inEvent && <BackLink />}
        <div className='surface flex flex-wrap items-center gap-3 px-4 py-2'>
          {!inEvent && <h2 className='text-2xl font-bold'>{event.name}</h2>}
          {live ? (
            <span className={`badge ${RUN_STATUS[live.runStatus][1]}`}>{RUN_STATUS[live.runStatus][0]}</span>
          ) : (
            <span
              className='badge badge-outline'
              data-float-tip='None of its screens are open, so the server doesn’t hold it in memory'
            >
              Not open
            </span>
          )}
          {live?.activeItem && <span className='text-base-content/70'>{live.activeItem}</span>}
          <span className='flex-1' />
          {live && (
            <button
              className='btn btn-sm btn-warning'
              data-float-tip='Pauses the run and disconnects every screen until they click Reconnect'
              onClick={handleDisconnectEveryone}
            >
              Disconnect everyone
            </button>
          )}
          {canRun && !inEvent && (
            <a className='btn btn-sm' href={eventUrl(event.id, 'run')}>
              Open the Run screen
            </a>
          )}
        </div>
      </div>

      {snap.error && (
        <div role='alert' className='alert alert-error'>
          Couldn’t refresh this event. {snap.error}
        </div>
      )}

      <section className='surface flex flex-col gap-2 p-4'>
        <h3 className='text-lg font-semibold'>Connected now</h3>
        {live && live.connections.length > 0 ? (
          <div className='overflow-x-auto'>
            <table className='table table-sm'>
              <thead>
                <tr>
                  <SortHeader column='role' label='Role' sort={connectionSort} onSort={sortConnections} />
                  <SortHeader column='who' label='Who' sort={connectionSort} onSort={sortConnections} />
                  <SortHeader
                    column='connectedFor'
                    label='Connected for'
                    sort={connectionSort}
                    onSort={sortConnections}
                  />
                  <SortHeader
                    column='lastMessage'
                    label='Last message'
                    sort={connectionSort}
                    onSort={sortConnections}
                  />
                </tr>
              </thead>
              <tbody>
                {sortRows(live.connections, connectionSort, {
                  role: (c) => ROLE_ORDER.indexOf(c.role),
                  who: (c) => c.name || c.email || c.device,
                  connectedFor: (c) => serverTime - c.connectedAt,
                  lastMessage: (c) => (c.lastMessageAt === null ? null : serverTime - c.lastMessageAt)
                }).map((c, index) => (
                  <tr key={`${c.role}:${c.userId}:${index}`}>
                    <td>
                      <span className={`badge badge-sm ${ROLE_BADGES[c.role]}`}>{ROLE_LABELS[c.role][0]}</span>
                    </td>
                    <td>
                      {c.userId ? (
                        <>
                          {c.name} <span className='text-base-content/60'>{c.email}</span>
                        </>
                      ) : (
                        'Presenter code'
                      )}
                      {c.device && <span className='text-base-content/60'> · {c.device}</span>}
                    </td>
                    <td>{formatDuration(serverTime - c.connectedAt)}</td>
                    <td>{formatAgo(serverTime, c.lastMessageAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className='text-base-content/60'>No host, presenter, judge or results screen is connected.</p>
        )}
      </section>

      <section className='surface flex flex-col gap-2 p-4'>
        <h3 className='text-lg font-semibold'>
          Teams{' '}
          <span className='text-base-content/60 font-normal'>
            {connectedTeams} of {teams.length} connected
          </span>
        </h3>
        {teams.length > 0 ? (
          <div className='overflow-x-auto'>
            <table className='table table-sm'>
              <thead>
                <tr>
                  <SortHeader column='number' label='#' sort={teamSort} onSort={sortTeams} />
                  <SortHeader column='name' label='Team' sort={teamSort} onSort={sortTeams} />
                  <SortHeader column='language' label='Language' sort={teamSort} onSort={sortTeams} />
                  <SortHeader column='connection' label='Connection' sort={teamSort} onSort={sortTeams} />
                  <SortHeader column='connectedFor' label='Connected for' sort={teamSort} onSort={sortTeams} />
                  <SortHeader column='lastMessage' label='Last message' sort={teamSort} onSort={sortTeams} />
                  <th />
                </tr>
              </thead>
              <tbody>
                {sortRows(teams, teamSort, {
                  number: (team) => team.number,
                  name: (team) => team.name,
                  language: (team) => team.languageCode,
                  connection: (team) => (team.status === 'connected' ? 0 : 1),
                  connectedFor: (team) => (team.connectedAt === null ? null : serverTime - team.connectedAt),
                  lastMessage: (team) =>
                    team.status === 'connected' && team.lastMessageAt !== null ? serverTime - team.lastMessageAt : null
                }).map((team) => {
                  const [statusLabel, statusClass] = TEAM_STATUS[team.status];

                  return (
                    <tr key={team.id}>
                      <td>{team.number}</td>
                      <td>{team.name}</td>
                      <td>
                        {team.languageCode ? (
                          <LanguageBadge code={team.languageCode} color={team.languageColor ?? undefined} />
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className='whitespace-nowrap'>
                        <span className={`status ${statusClass} mr-2`} />
                        {statusLabel}
                        {team.offlineReason && (
                          <span className='text-base-content/60'> · {OFFLINE_REASON_LABELS[team.offlineReason]}</span>
                        )}
                        {team.status !== 'connected' && team.lastSeenAt !== null && (
                          <span className='text-base-content/60'> · seen {formatAgo(serverTime, team.lastSeenAt)}</span>
                        )}
                      </td>
                      <td>{team.connectedAt === null ? '—' : formatDuration(serverTime - team.connectedAt)}</td>
                      <td>{team.status === 'connected' ? formatAgo(serverTime, team.lastMessageAt) : '—'}</td>
                      <td className='text-right'>
                        {team.status === 'connected' && (
                          <button className='btn btn-xs' onClick={() => handleDisconnect(team)}>
                            Disconnect
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className='text-base-content/60'>This event has no teams.</p>
        )}
      </section>

      {isSuperAdmin && !inEvent && <Management eventId={event.id} myRole={myRole} />}
    </div>
  );
}

export function AdminEvent() {
  const { isSuperAdmin } = useSnapshot(useAppValt().store).user;

  return (
    <AdminLayout tab={isSuperAdmin ? 'events' : 'connections'}>
      <EventConnections eventId={eventIdFromUrl()} />
    </AdminLayout>
  );
}

AdminEvent.displayName = 'AdminEvent';
