// A team badge's menu on the Run screen (#44): the team's join code, copying its join link, disconnecting its device
// (#110) and making a new code (the old link stops working).
import type { TeamStatus } from '@/frontend/app/pages/runs/runValt';
import { useRunValt } from '@/frontend/app/pages/runs/runValt';
import { confirmModal } from '@/frontend/components/ConfirmModal';
import { Icon, type IconName } from '@/frontend/components/Icon';
import { toast } from '@/frontend/components/Toast';
import { copyText } from '@/frontend/utils/clipboard';
import { serverNow, useServerNow } from '@/frontend/utils/serverClock';
import { formatAwayClock } from '@/away';
import { formatJoinCode, joinLink } from '@/joinCode';
import { OFFLINE_REASON_LABELS, type TeamOfflineReason } from '@/types';
import { useState, type CSSProperties, type ReactNode, type ToggleEvent } from 'react';

interface Props {
  team: TeamStatus;
  // The badge, which opens the menu.
  children: ReactNode;
  // Away detection is on (#97): the menu shows the team's time away and can reset it.
  awayDetection: boolean;
  // #93: on a device that doesn't control the run, the menu only shows the team and its join link.
  readOnly: boolean;
}

// The offline reason badge's icon (#110).
export const OFFLINE_REASON_ICONS: Record<TeamOfflineReason, IconName> = {
  left_page: 'arrow-right-start-on-rectangle',
  dropped: 'signal-slash',
  disconnected: 'no-symbol'
};

// "Online", "Left the page 0:42 ago", "Connection dropped 1:10 ago", "Offline" (#110).
export function connectionText(team: TeamStatus, now = serverNow()) {
  if (team.status === 'connected') {
    return 'Online';
  }

  if (!team.lastSeenAt) {
    return 'Not connected yet';
  }

  const ago = `${formatAwayClock(Math.max(now - team.lastSeenAt, 0))} ago`;

  return team.offlineReason ? `${OFFLINE_REASON_LABELS[team.offlineReason]} ${ago}` : `Offline ${ago}`;
}

// The top-left corner of an offline team's badge (#110): why it went offline; hover for how long ago.
export function OfflineReasonBadge({ team }: { team: TeamStatus }) {
  const text = connectionText(team, useServerNow(team.status !== 'connected' && Boolean(team.offlineReason), 1000));

  if (team.status === 'connected' || !team.offlineReason) {
    return null;
  }

  return (
    <span
      className={`team-badge-offline-reason team-badge-offline-reason--${team.offlineReason}`}
      title={text}
      aria-label={text}
    >
      <Icon name={OFFLINE_REASON_ICONS[team.offlineReason]} className='size-2.5' />
    </span>
  );
}

// Away detection (#97): "Away for 0:12" while the team's page is away (only while it's connected: a disconnected team
// is offline, not away), else null.
export function awayNow(team: TeamStatus, now = serverNow()) {
  return team.status === 'connected' && team.awaySince ? formatAwayClock(now - team.awaySince) : null;
}

interface AwayProps {
  team: TeamStatus;
  // Away detection is on (#97).
  awayDetection: boolean;
}

// Under a team's badge (#97): while its page is away, how long so far, on a yellow background; once back, its
// counted time away (if any) without it. The tooltip says which.
export function TeamAway({ team, awayDetection }: AwayProps) {
  const away = awayNow(team, useServerNow(team.status === 'connected' && Boolean(team.awaySince), 1000));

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
  // Keeps "Left the page 0:42 ago" current while the team isn't connected.
  const status = connectionText(team, useServerNow(team.status !== 'connected', 1000));
  // Where the menu's pointer (#115) sits, from the menu's left edge: the middle of the team's box.
  const [pointerX, setPointerX] = useState<number | null>(null);

  // Measured as it opens: the menu sits above the box, from its left edge or (near the right of the window) its right.
  const handleToggle = (event: ToggleEvent<HTMLUListElement>) => {
    if (event.newState !== 'open') {
      return;
    }

    const menu = event.currentTarget;
    const box = document.querySelector<HTMLElement>(`[popovertarget="${popoverId}"]`)?.getBoundingClientRect();

    // offsetLeft, unlike the menu's own rect, isn't scaled by its opening animation.
    setPointerX(box ? box.left + box.width / 2 - menu.offsetLeft : null);
  };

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

  // No confirmation (#110): the team can join again with its code, on any device.
  const handleDisconnect = async () => {
    close();
    // A refusal shows its own toast (runValt.send).
    await valt.disconnectTeam(team.id);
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
      `Make a new code for ${label}? The old code and link will stop working. A device that’s connected stays connected.`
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
        className='team-menu dropdown dropdown-top menu w-64 rounded-box bg-base-100 shadow-lg'
        popover='auto'
        id={popoverId}
        style={
          {
            positionAnchor: anchorName,
            ...(pointerX !== null && { '--pointer-x': `${pointerX}px` })
          } as CSSProperties
        }
        onToggle={handleToggle}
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
        </li>
        <li>
          <button onClick={handleCopyLink}>
            <Icon name='link' className='size-4' />
            Copy join link
          </button>
        </li>
        <li className={team.status === 'connected' && !readOnly ? '' : 'menu-disabled'}>
          <button onClick={handleDisconnect} disabled={team.status !== 'connected' || readOnly}>
            <Icon name='no-symbol' className='size-4' />
            Disconnect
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
