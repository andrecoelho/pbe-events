import { eventIdFromPath, eventUrl } from '@/eventUrls';
import { encodeTsv } from '@/frontend/app/pages/questions/questionsGrid';
import { Icon } from '@/frontend/components/Icon';
import { SaveState } from '@/frontend/components/SaveState';
import { toast } from '@/frontend/components/Toast';
import { reportFailure } from '@/frontend/utils/api';
import { copyText } from '@/frontend/utils/clipboard';
import { formatJoinCode } from '@/joinCode';
import { useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useSnapshot } from 'valtio';
import './Teams.css';
import { copyAllRows } from './teamsGrid';
import { TeamsTable } from './TeamsTable';
import { TeamsValt } from './teamsValt';

const init = () => {
  const valt = new TeamsValt();
  const url = new URL(window.location.href);
  const eventId = eventIdFromPath(url.pathname);

  if (eventId) {
    valt.init(eventId).then((result) => {
      if (!result.ok) {
        toast.show({ message: result.error, type: 'error', persist: true });
      }
    });
  }

  const handleAddTeam = async () => {
    reportFailure(await valt.addTeam());
  };

  const handleCopyAll = async () => {
    if (await copyText(encodeTsv(copyAllRows(valt.store.teams, valt.store.languages)))) {
      toast.show({ type: 'success', message: 'Copied every team and join code. Paste it into a spreadsheet.' });
    } else {
      toast.show({ type: 'error', message: 'Couldn’t copy: the browser blocked the clipboard.' });
    }
  };

  return { valt, handleAddTeam, handleCopyAll };
};

export function Teams() {
  const { valt, handleAddTeam, handleCopyAll } = useMemo(init, []);
  const snap = useSnapshot(valt.store);

  const languageCount = snap.languages.length;

  useEffect(() => {
    return () => {
      valt.cleanup();
    };
  }, [valt]);

  return (
    <div className='Teams bg-base-100/95 flex-1 relative flex flex-col overflow-auto'>
      <div className='flex-1 min-h-0 flex flex-col p-8 w-full max-w-4xl mx-auto'>
        {snap.initialized && languageCount === 0 && (
          <div className='flex-1 flex items-center justify-center mt-40'>
            <div className='text-center'>
              <p className='text-neutral-500 text-lg mb-4'>
                No languages configured for this event. Please add languages before adding teams.
              </p>
              <a href={eventUrl(snap.eventId, 'languages')} className='btn btn-primary'>
                <Icon name='language' className='size-4' />
                Configure Languages
              </a>
            </div>
          </div>
        )}

        {snap.initialized && languageCount > 0 && (
          <>
            <div className='flex items-center gap-4 mb-3'>
              <p className='text-sm text-base-content/60'>
                Paste team names, one per line, to add teams. Click a name or language to change it
                {snap.numbersLocked ? '.' : ', or a number to move the team.'}
              </p>
              <div className='flex-1' />
              <SaveState state={snap.saveState} />
              <button className='btn btn-sm btn-ghost' onClick={handleCopyAll} disabled={snap.teams.length === 0}>
                <Icon name='document-duplicate' className='size-4' />
                Copy all
              </button>
              <button
                className='btn btn-sm btn-ghost'
                onClick={() => window.print()}
                disabled={snap.teams.length === 0}
              >
                <Icon name='printer' className='size-4' />
                Print codes
              </button>
            </div>

            {snap.numbersLocked && (
              <div role='alert' className='alert alert-warning mb-3'>
                <Icon name='lock-closed' className='size-5 shrink-0' />
                <span>
                  <strong>The event is running, so team numbers are locked.</strong> You can move teams again once the
                  run is completed or reset on the{' '}
                  <a href={eventUrl(snap.eventId, 'run')} className='link'>
                    Run page
                  </a>
                  .
                </span>
              </div>
            )}

            <TeamsTable valt={valt} />

            {snap.teams.length === 0 && (
              <p className='text-center text-neutral py-8'>
                No teams yet. Paste a column of team names here, or click Add Team.
              </p>
            )}
          </>
        )}
      </div>
      {snap.initialized && languageCount > 0 && (
        <footer className='bg-base-200 text-base-content p-4 flex flex-none justify-end shadow-md-top'>
          <button className='btn btn-primary' onClick={handleAddTeam}>
            <Icon name='plus' className='size-4' />
            Add Team
          </button>
        </footer>
      )}
      {createPortal(
        <div className='TeamsPrint'>
          <h1>{snap.eventName}</h1>
          <p>Join at {window.location.origin}/join</p>
          <table>
            <thead>
              <tr>
                <th>Team</th>
                <th>Join code</th>
              </tr>
            </thead>
            <tbody>
              {snap.teams.map((team) => (
                <tr key={team.id}>
                  <td>{team.name}</td>
                  <td className='code'>{formatJoinCode(team.joinCode)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
        document.body
      )}
    </div>
  );
}

Teams.displayName = 'Teams';
