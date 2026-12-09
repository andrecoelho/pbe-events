import { eventIdFromPath, eventUrl } from '@/eventUrls';
import { reportFailure } from '@/frontend/utils/api';
import { alertModal } from '@/frontend/components/AlertModal';
import { eventImportModal } from '@/frontend/components/EventImportModal';
import { Icon } from '@/frontend/components/Icon';
import { toast } from '@/frontend/components/Toast';
import { memo, useMemo, useRef } from 'react';
import { useSnapshot } from 'valtio';
import './Questions.css';
import { QuestionsTable } from './QuestionsTable';
import { copyAllRows, encodeTsv } from './questionsGrid';
import { isFrozen, QuestionsValt, QuestionsValtContext, type Freeze } from './questionsValt';

const init = () => {
  const valt = new QuestionsValt();
  const url = new URL(window.location.href);
  const eventId = eventIdFromPath(url.pathname);

  if (eventId) {
    valt.init(eventId).then((result) => {
      if (!result.ok) {
        toast.show({ message: result.error, type: 'error', persist: true });
      }
    });
  }

  return { valt };
};

export const Questions = memo(() => {
  const { valt } = useMemo(init, []);
  const snap = useSnapshot(valt.store);
  const frozen = isFrozen(snap.freeze);
  const hasRows = Object.keys(snap.questions).length + Object.keys(snap.slides).length > 0;
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleCopyAll = async () => {
    const text = encodeTsv(copyAllRows(valt.items(), Object.keys(valt.store.languages)));

    try {
      await navigator.clipboard.writeText(text);
      toast.show({ type: 'success', message: 'Copied every question. Paste it into a spreadsheet.' });
    } catch {
      toast.show({ type: 'error', message: 'Couldn’t copy: the browser blocked the clipboard.' });
    }
  };

  const handleAddQuestion = async () => {
    reportFailure(await valt.addQuestion('P', 1, 30));
  };

  // Slides (#25) are added at the end; their # cell moves them before a question.
  const handleAddSlide = async (type: 'slide' | 'pause') => {
    reportFailure(
      await valt.addSlide(
        type,
        type === 'pause' ? 'Break. We’ll be back soon.' : 'New slide',
        type === 'pause' ? 300 : 0
      )
    );
  };

  const handleImportClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];

    if (!file) {
      return;
    }

    const result = await eventImportModal.open({
      eventId: valt.store.eventId,
      file,
      sections: ['languages', 'questions']
    });

    if (result) {
      await valt.init(valt.store.eventId);

      const added = result.summary.questions?.added ?? 0;
      const languages = result.summary.languages?.added.length ?? 0;
      toast.show({
        type: 'success',
        message: `Imported ${added} ${added === 1 ? 'question' : 'questions'}${languages ? ` and ${languages} ${languages === 1 ? 'language' : 'languages'}` : ''}.`
      });

      if (result.warnings.length > 0) {
        alertModal.open(`Imported, with these changes:\n\n${result.warnings.join('\n')}`);
      }
    }

    // Reset file input
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleExport = async () => {
    reportFailure(await valt.exportQuestions());
  };

  return (
    <QuestionsValtContext.Provider value={valt}>
      <div className='Questions flex-1 relative flex flex-col overflow-hidden'>
        <div className='flex-1 overflow-hidden p-8 flex flex-col'>
          {snap.initialized && (
            // The warning and the buttons share a row; the buttons' panel stretches to the warning's height.
            <div className='flex items-stretch gap-4 mb-4'>
              {frozen ? <FrozenBanner eventId={snap.eventId} freeze={snap.freeze} /> : <div className='flex-1' />}
              <div className='surface toolbar-panel flex-none'>
                <SaveState state={snap.saveState} />
                <button className='btn btn-sm' onClick={handleCopyAll} disabled={!hasRows}>
                  <Icon name='document-duplicate' className='size-4' />
                  Copy all
                </button>
                <input
                  ref={fileInputRef}
                  type='file'
                  accept='.csv,.tsv,.txt,text/csv,text/tab-separated-values'
                  onChange={handleFileChange}
                  className='hidden'
                />
                <button className='btn btn-secondary btn-sm' disabled={frozen} onClick={handleImportClick}>
                  <Icon name='arrow-down-tray' className='size-4' />
                  Import
                </button>
                <button className='btn btn-accent btn-sm' onClick={handleExport} disabled={!hasRows}>
                  <Icon name='arrow-up-tray' className='size-4' />
                  Export
                </button>
                {!frozen && (
                  <>
                    <button
                      className='btn btn-outline btn-sm bg-base-100 border-sky-700 text-sky-800 hover:bg-sky-700 hover:border-sky-700 hover:text-white'
                      onClick={() => handleAddSlide('slide')}
                    >
                      <Icon name='plus' className='size-4' />
                      Add Slide
                    </button>
                    <button
                      className='btn btn-outline btn-sm bg-base-100 border-amber-700 text-amber-800 hover:bg-amber-700 hover:border-amber-700 hover:text-white'
                      onClick={() => handleAddSlide('pause')}
                    >
                      <Icon name='pause' className='size-4' />
                      Add Pause Slide
                    </button>
                    <button
                      className='btn btn-primary btn-sm'
                      onClick={handleAddQuestion}
                      disabled={Object.keys(snap.languages).length === 0}
                    >
                      <Icon name='plus' className='size-4' />
                      Add Question
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {valt.store.initialized && Object.keys(snap.languages).length === 0 && (
            <div className='flex justify-center pt-24'>
              <div className='surface text-center px-8 py-6'>
                <p className='text-base-content/80 text-lg mb-4'>
                  No languages configured for this event. Please add languages before creating questions.
                </p>
                <a href={eventUrl(snap.eventId, 'languages')} className='btn btn-primary'>
                  <Icon name='language' className='size-4' />
                  Configure Languages
                </a>
              </div>
            </div>
          )}

          {Object.keys(snap.languages).length > 0 && !hasRows && (
            <div className='surface w-fit mx-auto mt-3 px-6 py-4 text-center text-base-content/80'>
              <p>No questions yet.{!frozen && ' Add your first question to get started.'}</p>
            </div>
          )}

          {Object.keys(snap.languages).length > 0 && hasRows && <QuestionsTable />}
        </div>
      </div>
    </QuestionsValtContext.Provider>
  );
});

Questions.displayName = 'Questions';

// The question freeze (#95): why the list can't change, what can, and how to reopen it.
const FrozenBanner = ({ eventId, freeze }: { eventId: string; freeze: Freeze }) => (
  <div role='alert' className='alert alert-warning flex-1 min-w-0'>
    <Icon name='lock-closed' className='size-5 shrink-0' />
    <span>
      <strong>
        {freeze.runInProgress
          ? 'The event is running, so questions and slides can’t be added, deleted or moved.'
          : 'Teams have answered, so questions and slides can’t be added, deleted or moved.'}
      </strong>{' '}
      Answered questions are read-only, except their answer key until they’re graded; questions nobody answered can
      still be edited. To change the list again, set the run back to the start and erase all answers on the{' '}
      <a href={eventUrl(eventId, 'run')} className='link'>
        Run page
      </a>
      .
    </span>
  </div>
);

const SaveState = ({ state }: { state: 'idle' | 'saving' | 'saved' | 'failed' }) => {
  if (state === 'idle') {
    return null;
  }

  return (
    <span className={`text-sm ${state === 'failed' ? 'text-error' : 'text-base-content/60'}`} aria-live='polite'>
      {state === 'saving' && 'Saving…'}
      {state === 'saved' && 'Saved'}
      {state === 'failed' && 'Not saved'}
    </span>
  );
};
