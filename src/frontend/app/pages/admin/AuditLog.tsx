import { AdminLayout } from '@/frontend/app/pages/admin/Admin';
import { useAdminValt } from '@/frontend/app/pages/admin/adminValt';
import { formatAwayClock } from '@/away';
import { SortHeader, sortRows, useSort } from '@/frontend/components/SortHeader';
import type { AuditLogEntry } from '@/types';
import { useEffect } from 'react';
import { useSnapshot } from 'valtio';

const ACTION_LABELS: Record<AuditLogEntry['action'], string> = {
  'event.reset': 'Reset the event in memory',
  'event.disconnect_all': 'Disconnected everyone from the event',
  'event.transfer': 'Transferred ownership',
  'event.join': 'Joined the event as admin',
  'event.leave': 'Left the event',
  'team.release_device': 'Released a team’s device',
  'team.disconnect': 'Disconnected a team',
  'team.reset_away': 'Reset time away',
  'team.deduction': 'Changed a deduction',
  'question.clear_grades': 'Cleared a question’s grades',
  'question.clear_answers': 'Cleared a question’s answers',
  'user.update': 'Edited a user',
  'user.reset_link': 'Created a password reset link',
  'user.sign_out': 'Signed a user out everywhere',
  'user.sign_out_session': 'Signed a user out on one device',
  'user.disable': 'Disabled a user',
  'user.enable': 'Enabled a user',
  'announcement.update': 'Set the announcement',
  'announcement.clear': 'Cleared the announcement'
};

const formatTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' });

type Deduction = number | null;

const describeDeduction = (points: Deduction) =>
  points === null ? 'none' : `${points} ${points === 1 ? 'point' : 'points'}`;

// Time away reset and deductions (#108): the team and what it had before.
function describeTimeAway(details: Record<string, unknown>) {
  const { teamNumber, teamName, awayMs, from, to, reason, teams } = details as {
    teamNumber?: number;
    teamName?: string;
    awayMs?: number;
    from?: Deduction;
    to?: Deduction;
    reason?: 'back_to_start' | 'erase_answers';
    teams?: { teamNumber: number; teamName: string; awayMs: number; deduction: number }[];
  };

  if (teams) {
    const each = teams.map(
      (team) =>
        `Team ${team.teamNumber} ${formatAwayClock(team.awayMs)}${team.deduction ? `, −${team.deduction} points` : ''}`
    );

    return `${reason === 'erase_answers' ? 'Erase all answers' : 'Back to start'}, every team · was ${each.join('; ')}`;
  }

  const team = `Team ${teamNumber ?? '?'} · ${teamName ?? ''}`;

  return awayMs !== undefined
    ? `${team} · was ${formatAwayClock(awayMs)}`
    : `${team} · ${describeDeduction(from ?? null)} → ${describeDeduction(to ?? null)}`;
}

// What the action was done to, beyond the event.
function describeDetails(entry: AuditLogEntry) {
  const {
    teamNumber,
    teamName,
    targetEmail,
    previousOwnerEmail,
    changes,
    message,
    questionNumber,
    answers,
    device,
    ip
  } = entry.details as {
    device?: string;
    ip?: string | null;
    message?: string;
    questionNumber?: number;
    answers?: number;
    teamNumber?: number;
    teamName?: string;
    targetEmail?: string;
    previousOwnerEmail?: string | null;
    changes?: Record<string, { from: string; to: string }>;
  };

  if (entry.action === 'team.reset_away' || entry.action === 'team.deduction') {
    return describeTimeAway(entry.details);
  }

  if (teamNumber !== undefined) {
    return `Team ${teamNumber} · ${teamName ?? ''}`;
  }

  if (questionNumber !== undefined) {
    return `Question ${questionNumber} · ${answers === 1 ? '1 answer' : `${answers ?? 0} answers`}`;
  }

  if (message !== undefined) {
    return `“${message}”`;
  }

  if (entry.action === 'event.transfer') {
    return `To ${targetEmail ?? '?'}${previousOwnerEmail ? ` (from ${previousOwnerEmail})` : ''}`;
  }

  const changed = Object.entries(changes ?? {}).map(([field, { from, to }]) => `${field}: ${from} → ${to}`);

  return [targetEmail, device, ip, ...changed].filter(Boolean).join(' · ');
}

type AuditColumn = 'when' | 'who' | 'action' | 'event' | 'details';

function AuditLogList() {
  const valt = useAdminValt();
  const snap = useSnapshot(valt.store.auditLog);
  const [sort, sortBy] = useSort<AuditColumn>({ column: 'when', direction: 'desc' });

  useEffect(() => {
    valt.loadAuditLog();
  }, [valt]);

  if (!snap.loaded) {
    return <span className='loading loading-spinner' />;
  }

  return (
    <div className='flex flex-col gap-4 max-w-6xl'>
      <p className='text-base-content/70'>
        Every action taken from the admin page, by super admins and by event admins on their own events, and every
        question whose answers or grades were cleared. Newest first.
      </p>

      {snap.error && (
        <div role='alert' className='alert alert-error'>
          Couldn’t load the audit log. {snap.error}
        </div>
      )}

      {snap.entries.length === 0 && !snap.error && (
        <p className='text-lg text-base-content/60'>No admin actions yet.</p>
      )}

      {snap.entries.length > 0 && (
        <div className='overflow-x-auto'>
          <table className='table table-sm'>
            <thead>
              <tr>
                <SortHeader column='when' label='When' sort={sort} onSort={sortBy} />
                <SortHeader column='who' label='Who' sort={sort} onSort={sortBy} />
                <SortHeader column='action' label='Action' sort={sort} onSort={sortBy} />
                <SortHeader column='event' label='Event' sort={sort} onSort={sortBy} />
                <SortHeader column='details' label='Details' sort={sort} onSort={sortBy} />
              </tr>
            </thead>
            <tbody>
              {sortRows(snap.entries, sort, {
                when: (entry) => Date.parse(entry.createdAt),
                who: (entry) => entry.userEmail,
                action: (entry) => ACTION_LABELS[entry.action] ?? entry.action,
                event: (entry) => (entry.eventId ? (entry.eventName ?? entry.eventId) : null),
                details: (entry) => describeDetails(entry as AuditLogEntry)
              }).map((entry) => (
                <tr key={entry.id}>
                  <td className='whitespace-nowrap'>{formatTime(entry.createdAt)}</td>
                  <td>{entry.userEmail}</td>
                  <td>{ACTION_LABELS[entry.action] ?? entry.action}</td>
                  <td>
                    {entry.eventId ? (
                      <a className='link link-hover' href={`/app/admin/events/${entry.eventId}`}>
                        {entry.eventName ?? entry.eventId}
                      </a>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>{describeDetails(entry as AuditLogEntry)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {snap.nextBefore && (
        <button className='btn btn-sm self-start' disabled={snap.loading} onClick={() => valt.loadAuditLog(true)}>
          {snap.loading ? 'Loading…' : 'Load older'}
        </button>
      )}
    </div>
  );
}

export function AuditLog() {
  return (
    <AdminLayout tab='audit-log'>
      <AuditLogList />
    </AdminLayout>
  );
}

AuditLog.displayName = 'AuditLog';
