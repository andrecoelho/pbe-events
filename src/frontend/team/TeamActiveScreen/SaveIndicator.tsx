// Whether the server has the team's latest answer (#110): a thin banner under the question's title.
import { Icon } from '@/frontend/components/Icon';
import { useTeamValt, type SaveStatus } from '@/frontend/team/teamValt';
import { useSnapshot } from 'valtio';

const SAVE_STATUS: Record<SaveStatus, { label: string; message: string; banner: string }> = {
  saved: { label: 'Saved', message: 'Saved', banner: 'bg-base-100/15 text-base-100' },
  saving: {
    label: 'Saving',
    message: 'Saving…',
    banner: 'bg-base-100/15 text-base-100'
  },
  not_saved: {
    label: 'Not saved',
    message: 'Not saved',
    banner: 'bg-error text-error-content'
  },
  last_change_not_saved: {
    label: 'Last change not saved',
    message: 'Last change not saved',
    banner: 'bg-warning text-warning-content'
  }
};

function SaveBanner({ status }: { status: SaveStatus }) {
  const { label, message, banner } = SAVE_STATUS[status];

  return (
    <div
      role='status'
      aria-label={label}
      className={`flex items-center gap-2 rounded-full py-1 pl-1 pr-4 text-lg ${banner}`}
    >
      {status === 'saved' && (
        <span className='flex size-6 items-center justify-center rounded-full bg-success text-success-content'>
          <Icon name='check' className='size-4' />
        </span>
      )}
      {status === 'saving' && <span className='loading loading-spinner size-6' />}
      {status === 'not_saved' && (
        <span className='flex size-6 items-center justify-center rounded-full bg-error-content text-error'>
          <Icon name='x-mark' className='size-4' />
        </span>
      )}
      {status === 'last_change_not_saved' && (
        <span className='flex size-6 items-center justify-center'>
          <Icon name='exclamation-triangle' className='size-6' />
        </span>
      )}
      {message}
    </div>
  );
}

export function SaveIndicator() {
  const snap = useSnapshot(useTeamValt().store);

  return snap.save ? <SaveBanner status={snap.save} /> : null;
}
