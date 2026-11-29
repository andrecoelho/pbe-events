import { eventIdFromPath, eventUrl } from '@/eventUrls';
import { reportFailure } from '@/frontend/utils/api';
import { alertModal } from '@/frontend/components/AlertModal';
import { confirmModal } from '@/frontend/components/ConfirmModal';
import { Icon } from '@/frontend/components/Icon';
import { QuestionsLockedBanner } from '@/frontend/components/QuestionsLockedBanner';
import { toast } from '@/frontend/components/Toast';
import { memo, useMemo, useRef, useState } from 'react';
import { useSnapshot } from 'valtio';
import { importConflictModal } from './ImportConflictModal';
import { QuestionEditor } from './QuestionEditor';
import './Questions.css';
import { QuestionsList } from './QuestionsList';
import { QuestionsTable } from './QuestionsTable';
import { copyAllRows, encodeTsv } from './questionsGrid';
import { QuestionsValt, QuestionsValtContext, type ImportOptions } from './questionsValt';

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
  const fileInputRef = useRef<HTMLInputElement>(null);
  // The table (#66) is the default; the one-question editor stays for long prompts.
  const [view, setView] = useState<'table' | 'editor'>('table');

  const handleCopyAll = async () => {
    const text = encodeTsv(copyAllRows(valt.sortedQuestions(), Object.keys(valt.store.languages)));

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

  const handleImportClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];

    if (!file) {
      return;
    }

    const confirmed =
      Object.entries(valt.store.questions).length === 0
        ? true
        : await confirmModal.open(
            'Importing questions will replace all existing questions in this event. Are you sure you want to continue?'
          );

    if (confirmed) {
      let options: ImportOptions = {};
      let result = await valt.importQuestions(file);

      // The server says what the import would break; ask and retry until it goes through or is cancelled.
      while (!result.ok && result.conflict) {
        const chosen = await importConflictModal.open(result.conflict, options);

        if (!chosen) {
          break;
        }

        options = chosen;
        result = await valt.importQuestions(file, options);
      }

      if (!result.ok && result.error) {
        alertModal.open(`Error importing questions: ${result.error}`);
      }

      if (result.ok && result.warnings.length > 0) {
        alertModal.open(`Questions imported, with these changes:\n\n${result.warnings.join('\n')}`);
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
      <div className='Questions bg-base-100/95 flex-1 relative flex flex-col overflow-hidden'>
        <div className='flex-1 overflow-hidden p-8 flex flex-col'>
          {snap.locked && <QuestionsLockedBanner eventId={snap.eventId} />}

          {valt.store.initialized && Object.keys(snap.languages).length === 0 && (
            <div className='flex-1 flex items-center justify-center'>
              <div className='text-center'>
                <p className='text-neutral-500 text-lg mb-4'>
                  No languages configured for this event. Please add languages before creating questions.
                </p>
                <a href={eventUrl(snap.eventId, 'languages')} className='btn btn-primary'>
                  <Icon name='language' className='size-4' />
                  Configure Languages
                </a>
              </div>
            </div>
          )}

          {Object.keys(snap.languages).length > 0 && Object.keys(snap.questions).length === 0 && (
            <div className='text-center py-8'>
              <p className='text-neutral mb-4'>
                No questions yet.{!snap.locked && ' Add your first question to get started.'}
              </p>
            </div>
          )}

          {Object.keys(snap.languages).length > 0 && Object.keys(snap.questions).length > 0 && (
            <>
              <div className='flex items-center gap-4 mb-3'>
                <div className='join'>
                  <button
                    className={`btn btn-sm join-item ${view === 'table' ? 'btn-active' : ''}`}
                    aria-pressed={view === 'table'}
                    onClick={() => setView('table')}
                  >
                    <Icon name='bars-3' className='size-4' />
                    Table
                  </button>
                  <button
                    className={`btn btn-sm join-item ${view === 'editor' ? 'btn-active' : ''}`}
                    aria-pressed={view === 'editor'}
                    onClick={() => setView('editor')}
                  >
                    <Icon name='pencil-square' className='size-4' />
                    Editor
                  </button>
                </div>
                <div className='flex-1' />
                <SaveState state={snap.saveState} />
                {view === 'table' && (
                  <button className='btn btn-sm btn-ghost' onClick={handleCopyAll}>
                    <Icon name='document-duplicate' className='size-4' />
                    Copy all
                  </button>
                )}
              </div>

              {view === 'table' ? (
                <QuestionsTable />
              ) : (
                <div className='QuestionsEditor flex gap-6 flex-1 min-h-0'>
                  {/* Question Numbers Column */}
                  <QuestionsList />

                  {/* Question Editor */}
                  <QuestionEditor />
                </div>
              )}
            </>
          )}
        </div>

        <footer className='bg-base-200 text-base-content p-4 flex flex-none justify-end gap-4 shadow-md-top'>
          <input ref={fileInputRef} type='file' accept='.yaml,.yml' onChange={handleFileChange} className='hidden' />
          <button className='btn btn-secondary' disabled={!snap.initialized || snap.locked} onClick={handleImportClick}>
            <Icon name='arrow-down-tray' className='size-4' />
            Import
          </button>
          <button className='btn btn-accent' onClick={handleExport} disabled={Object.keys(snap.questions).length === 0}>
            <Icon name='arrow-up-tray' className='size-4' />
            Export
          </button>

          <button
            className='btn btn-primary'
            onClick={handleAddQuestion}
            disabled={!snap.initialized || snap.locked || Object.keys(snap.languages).length === 0}
          >
            <Icon name='plus' className='size-4' />
            Add Question
          </button>
        </footer>
      </div>
    </QuestionsValtContext.Provider>
  );
});

Questions.displayName = 'Questions';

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
