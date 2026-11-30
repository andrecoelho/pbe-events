import { eventIdFromPath } from '@/eventUrls';
import { Icon } from '@/frontend/components/Icon';
import { QuestionsLockedBanner } from '@/frontend/components/QuestionsLockedBanner';
import { toast } from '@/frontend/components/Toast';
import { useMemo, useState } from 'react';
import { useSnapshot } from 'valtio';
import { LanguageRow } from './LanguageRow';
import './Languages.css';
import { LanguagesValt } from './languagesValt';

// The North American Division languages, offered as one-click additions (#68).
const SUGGESTED_LANGUAGES = [
  { code: 'en', name: 'English' },
  { code: 'es', name: 'Español' },
  { code: 'fr', name: 'Français' }
];

const init = () => {
  const valt = new LanguagesValt();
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

export function Languages() {
  const { valt } = useMemo(init, []);
  const snap = useSnapshot(valt.store);
  const [isAdding, setIsAdding] = useState(false);
  const [addingCode, setAddingCode] = useState<string | null>(null);
  const codes = new Set(snap.languages.map((language) => language.code.toLowerCase()));
  const suggestions = SUGGESTED_LANGUAGES.filter((language) => !codes.has(language.code));

  const addSuggested = async (code: string, name: string) => {
    setAddingCode(code);
    const result = await valt.addLanguage(code, name);
    setAddingCode(null);

    if (!result.ok) {
      toast.show({ message: `Couldn’t add ${name}. ${result.error}`, type: 'error' });
    }
  };

  return (
    <div className='Languages bg-base-100/95 flex-1 relative flex flex-col overflow-auto'>
      <div className='flex-1 overflow-auto p-8 justify-items-center'>
        {snap.locked && (
          <div className='w-[800px]'>
            <QuestionsLockedBanner eventId={snap.eventId} />
          </div>
        )}
        <div className='grid grid-cols-[120px_1fr_140px] text-sm w-[800px] self-center'>
          {/* Header */}
          <div className='col-code col-header font-bold'>Code</div>
          <div className='col-name col-header font-bold'>Name</div>
          <div className='col-actions col-header font-bold'>Actions</div>

          {/* Language Rows */}
          {snap.languages.map((language) => (
            <LanguageRow key={language.id} language={language} valt={valt} />
          ))}

          {/* Add Row */}
          {isAdding && <LanguageRow valt={valt} isAddMode={true} onCancelAdd={() => setIsAdding(false)} />}
        </div>
      </div>
      <footer className='bg-base-200 text-base-content p-4 flex flex-none items-center gap-2 shadow-md-top'>
        {snap.initialized && suggestions.length > 0 && (
          <>
            <span className='text-sm text-base-content/60'>Quick add:</span>
            {suggestions.map((language) => (
              <button
                key={language.code}
                className='btn btn-soft btn-sm'
                disabled={snap.locked || addingCode !== null}
                onClick={() => addSuggested(language.code, language.name)}
              >
                {addingCode === language.code ? (
                  <span className='loading loading-spinner loading-xs' />
                ) : (
                  <Icon name='plus' className='size-3' />
                )}
                {language.name}
              </button>
            ))}
          </>
        )}
        <div className='flex-1' />
        <button
          className='btn btn-primary'
          disabled={!snap.initialized || snap.locked || isAdding}
          onClick={() => setIsAdding(true)}
        >
          <Icon name='plus' className='size-4' />
          Add Language
        </button>
      </footer>
    </div>
  );
}

Languages.displayName = 'Languages';
