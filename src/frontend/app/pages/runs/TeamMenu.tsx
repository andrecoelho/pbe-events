// A team badge's menu on the Run screen (#44): the team's join code, copying its join link, releasing the
// device that joined (the team moves computers) and making a new code (the old link stops working).
import type { TeamStatus } from '@/frontend/app/pages/runs/runValt';
import { useRunValt } from '@/frontend/app/pages/runs/runValt';
import { confirmModal } from '@/frontend/components/ConfirmModal';
import { Icon } from '@/frontend/components/Icon';
import { toast } from '@/frontend/components/Toast';
import { copyText } from '@/frontend/utils/clipboard';
import { serverNow, useServerNow } from '@/frontend/utils/serverClock';
import { formatAwayClock } from '@/away';
import { formatJoinCode, joinLink } from '@/joinCode';
import type { CSSProperties, ReactNode } from 'react';

interface Props {
  team: TeamStatus;
  // The badge, which opens the menu.
  children: ReactNode;
  // Away detection is on (#97): the menu shows the team's time away and can reset it.
  awayDetection: boolean;
  // #93: on a device that doesn't control the run, the menu only shows the team and its join link.
  readOnly: boolean;
}

// "Connected", "Reconnecting, last seen 20 s ago", "Offline since 10:42" (#48).
export function connectionText(team: TeamStatus, now = serverNow()) {
  if (team.status === 'connected') {
    return 'Connected';
  }

  if (!team.lastSeenAt) {
    return 'Not connected yet';
  }

  const seconds = Math.max(Math.round((now - team.lastSeenAt) / 1000), 0);
  const ago = seconds < 60 ? `${seconds} s ago` : `${Math.round(seconds / 60)} min ago`;

  return team.status === 'reconnecting'
    ? team.leftPage
      ? `Left the page ${ago}`
      : `Reconnecting, last seen ${ago}`
    : `Offline since ${new Date(team.lastSeenAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
}

// Away detection (#97): "Away for 0:12" while the team's page is away (only while it's connected: a disconnected team
// is reconnecting or offline, not away), else null.
export function awayNow(team: TeamStatus, now = serverNow()) {
  return team.status === 'connected' && team.awaySince ? formatAwayClock(now - team.awaySince) : null;
}

interface AwayProps {
  team: TeamStatus;
  // Away detection is on (#97).
  awayDetection: boolean;
}

// Under a team's badge (#97): while its page is away, how long so far, on a yellow background; once back, its
// counted time away (if any) without it. The tooltip says which. "left page" when its page closed the connection as it
// went away (closed, reloaded, navigated elsewhere) rather than the connection dropping.
export function TeamAway({ team, awayDetection }: AwayProps) {
  const away = awayNow(team, useServerNow(team.status === 'connected' && Boolean(team.awaySince), 1000));

  if (team.status === 'reconnecting' && team.leftPage) {
    return <span className='text-xs font-semibold text-error whitespace-nowrap'>left page</span>;
  }

  if (!awayDetection || (!away && !team.awayMs)) {
    return null;
  }

  return (
    <span
      className={`rounded px-1.5 text-xs tabular-nums whitespace-nowrap ${
        away ? 'bg-warning text-warning-content font-semibold' : 'text-base-content/60'
      }`}
      title={away ? 'Away from the app now' : 'Time away from the app detected (beyond the grace period)'}
    >
      {away ?? formatAwayClock(team.awayMs!)}
    </span>
  );
}

export function TeamMenu({ team, children, awayDetection, readOnly }: Props) {
  const valt = useRunValt();
  const popoverId = `team-menu-${team.id}`;
  const anchorName = `--team-menu-${team.id}`;
  const label = `Team ${team.number}`;
  // Keeps "last seen 20 s ago" current while the team isn't connected.
  const status = connectionText(team, useServerNow(team.status !== 'connected', 5000));

  const close = () => document.getElementById(popoverId)?.hidePopover();

  const handleCopyLink = async () => {
    close();

    const link = joinLink(window.location.origin, team.joinCode);

    if (await copyText(link)) {
      toast.show({ type: 'success', message: `Copied ${label}’s join link.` });
    } else {
      toast.show({
        type: 'error',
        message: `Your browser didn’t allow copying. ${label}’s join link: ${link}`,
        persist: true
      });
    }
  };

  const handleRelease = async () => {
    close();

    const confirmed = await confirmModal.open(
      `Release ${label}’s device? It will be disconnected, and the team can join again on any device with its code.`
    );

    if (confirmed) {
      // A refusal shows its own toast (runValt.send).
      await valt.releaseTeamDevice(team.id);
    }
  };

  const handleResetAway = async () => {
    close();

    if (await confirmModal.open(`Reset ${label}’s time away to 0:00?`)) {
      await valt.resetAway(team.id);
    }
  };

  const handleNewCode = async () => {
    close();

    const confirmed = await confirmModal.open(
      `Make a new code for ${label}? The old code and link will stop working. A device that already joined stays connected.`
    );

    if (confirmed) {
      await valt.renewJoinCode(team.id);
    }
  };

  return (
    <>
      <button
        className='relative inline-flex cursor-pointer'
        popoverTarget={popoverId}
        style={{ anchorName } as CSSProperties}
        aria-label={`${label} options`}
        title={`${label}: ${status}`}
      >
        {children}
      </button>
      <ul
        className='dropdown dropdown-top menu w-64 rounded-box bg-base-100 shadow-lg'
        popover='auto'
        id={popoverId}
        style={{ positionAnchor: anchorName } as CSSProperties}
      >
        <li className='menu-title'>
          <span>
            {label}: {team.name}
          </span>
          <span className='font-mono text-lg text-base-content tracking-widest'>{formatJoinCode(team.joinCode)}</span>
          <span className='font-normal'>{status}</span>
          {awayDetection && (
            <span className='font-normal'>
              {awayNow(team) ? `Away for ${awayNow(team)}. ` : ''}Time away: {formatAwayClock(team.awayMs ?? 0)}
            </span>
          )}
          <span className='font-normal'>{team.hasDevice ? 'A device has joined' : 'No device has joined yet'}</span>
        </li>
        <li>
          <button onClick={handleCopyLink}>
            <Icon name='link' className='size-4' />
            Copy join link
          </button>
        </li>
        <li className={team.hasDevice && !readOnly ? '' : 'menu-disabled'}>
          <button onClick={handleRelease} disabled={!team.hasDevice || readOnly}>
            <Icon name='signal-slash' className='size-4' />
            Release device
          </button>
        </li>
        <li className={readOnly ? 'menu-disabled' : ''}>
          <button onClick={handleNewCode} disabled={readOnly}>
            <Icon name='key' className='size-4' />
            New code
          </button>
        </li>
        {awayDetection && (
          <li className={team.awayMs && !readOnly ? '' : 'menu-disabled'}>
            <button onClick={handleResetAway} disabled={!team.awayMs || readOnly}>
              <Icon name='arrow-path' className='size-4' />
              Reset time away
            </button>
          </li>
        )}
      </ul>
    </>
  );
}
