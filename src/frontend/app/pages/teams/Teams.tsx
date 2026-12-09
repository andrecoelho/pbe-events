import { eventIdFromPath, eventUrl } from '@/eventUrls';
import { encodeTsv } from '@/frontend/app/pages/questions/questionsGrid';
import { EmptyState } from '@/frontend/components/EmptyState';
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
  const hasTeams = snap.teams.length > 0;

  useEffect(() => {
    return () => {
      valt.cleanup();
    };
  }, [valt]);

  return (
    <div className='Teams flex-1 relative flex flex-col overflow-auto'>
      <div className='flex-1 min-h-0 flex flex-col p-8 w-full max-w-4xl mx-auto'>
        {snap.initialized && languageCount === 0 && (
          <EmptyState message='No languages configured for this event. Add languages before adding teams.'>
            <a href={eventUrl(snap.eventId, 'languages')} className='btn btn-primary'>
              <Icon name='language' className='size-4' />
              Configure Languages
            </a>
          </EmptyState>
        )}

        {snap.initialized && languageCount > 0 && !hasTeams && (
          <EmptyState message='No teams yet. Add your first team, or paste a column of team names here.'>
            <button className='btn btn-primary' onClick={handleAddTeam}>
              <Icon name='plus' className='size-4' />
              Add Team
            </button>
          </EmptyState>
        )}

        {snap.initialized && languageCount > 0 && (
          <>
            {hasTeams && (
              <div className='flex items-stretch gap-4 mb-4'>
                <p className='surface toolbar-panel flex-1 text-base-content/80'>
                  Paste team names, one per line, to add teams. Click a name or language to change it
                  {snap.numbersLocked ? '.' : ', or a number to move the team.'}
                </p>
                <div className='surface toolbar-panel flex-none'>
                  <SaveState state={snap.saveState} />
                  <button className='btn btn-sm' onClick={handleCopyAll}>
                    <Icon name='document-duplicate' className='size-4' />
                    Copy all
                  </button>
                  <button className='btn btn-sm' onClick={() => window.print()}>
                    <Icon name='printer' className='size-4' />
                    Print codes
                  </button>
                  <button className='btn btn-primary btn-sm' onClick={handleAddTeam}>
                    <Icon name='plus' className='size-4' />
                    Add Team
                  </button>
                </div>
              </div>
            )}

            {hasTeams && snap.numbersLocked && (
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

            {/* Also with no teams (it shows nothing then): pasting names adds them. */}
            <TeamsTable valt={valt} />
          </>
        )}
      </div>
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
