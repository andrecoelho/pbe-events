import { eventIdFromPath } from '@/eventUrls';
import { confirmModal } from '@/frontend/components/ConfirmModal';
import { CellColor, CellEditor, useGridEditing } from '@/frontend/components/GridTable';
import { FloatingTip } from '@/frontend/components/FloatingTip';
import { Icon } from '@/frontend/components/Icon';
import { LanguageBadge } from '@/frontend/components/LanguageBadge';
import { QuestionsLockedBanner } from '@/frontend/components/QuestionsLockedBanner';
import { SaveState } from '@/frontend/components/SaveState';
import { toast } from '@/frontend/components/Toast';
import { reportFailure } from '@/frontend/utils/api';
import { useMemo, useRef, useState } from 'react';
import { useSnapshot } from 'valtio';
import { LanguagesValt, type Language, type LanguageColumn } from './languagesValt';

// The North American Division languages, offered as one-click additions (#68).
const SUGGESTED_LANGUAGES = [
  { code: 'en', name: 'English' },
  { code: 'es', name: 'Español' },
  { code: 'fr', name: 'Français' }
];

const COLUMNS: LanguageColumn[] = ['code', 'name'];
const PLACEHOLDERS: Record<LanguageColumn, string> = { code: 'en', name: 'English' };
const DRAFT = 'draft';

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
  const tableRef = useRef<HTMLTableElement>(null);
  const [addingCode, setAddingCode] = useState<string | null>(null);
  const codes = new Set(snap.languages.map((language) => language.code.toLowerCase()));
  const suggestions = SUGGESTED_LANGUAGES.filter((language) => !codes.has(language.code));

  // Tab past the last language starts a new one.
  const { editing, setEditing, handleMouseUp, move, close } = useGridEditing(tableRef, async () => {
    if (valt.store.locked || valt.store.draft) {
      return null;
    }

    valt.startDraft();
    return `${DRAFT}:code`;
  });

  const addSuggested = async (code: string, name: string) => {
    setAddingCode(code);
    const result = await valt.addLanguage(code, name);
    setAddingCode(null);

    if (!result.ok) {
      toast.show({ message: `Couldn’t add ${name}. ${result.error}`, type: 'error' });
    }
  };

  const handleAdd = () => {
    valt.startDraft();
    setEditing({ key: `${DRAFT}:code`, caret: 'all' });
  };

  const handleDelete = async (language: Language) => {
    if (
      await confirmModal.open(
        `Delete the language “${language.name}”? This deletes every translation in that language.`
      )
    ) {
      reportFailure(await valt.deleteLanguage(language.id));
    }
  };

  const renderCell = (id: string, column: LanguageColumn, text: string) => {
    const key = `${id}:${column}`;
    const editable = !snap.locked;
    const save = (value: string) =>
      id === DRAFT ? valt.saveDraftCell(column, value) : valt.saveCell(id, column, value);

    return (
      <td
        key={column}
        data-key={editable ? key : undefined}
        data-placeholder={editable ? PLACEHOLDERS[column] : undefined}
        className={`${editable ? 'editable' : ''} ${editing?.key === key ? 'editing' : ''} ${column === 'code' ? 'font-mono' : ''}`}
      >
        {editing?.key === key ? (
          <CellEditor
            text={text}
            caret={editing.caret}
            placeholder={PLACEHOLDERS[column]}
            onDone={async (value) => reportFailure(await save(value))}
            onClose={() => close(key)}
            onMove={move}
          />
        ) : (
          text
        )}
      </td>
    );
  };

  // The color cell (#8): editable even while the event runs. A new language's is picked when it's saved.
  const colorCell = (language: Language | null) => {
    const key = language ? `${language.id}:color` : null;

    return (
      <td
        data-key={key ?? undefined}
        className={`col-color ${key ? 'editable' : ''} ${key && editing?.key === key ? 'editing' : ''}`}
      >
        {language && key && (
          <CellColor
            value={language.color}
            label={`Color of ${language.name}`}
            // The language's badge, as the other pages show it, in the color being picked.
            preview={(color) => <LanguageBadge code={language.code} color={color} size='md' />}
            editing={editing?.key === key ? editing : null}
            onPick={async (color) => reportFailure(await valt.saveColor(language.id, color))}
            onClose={() => close(key)}
            onMove={move}
          />
        )}
      </td>
    );
  };

  const deleteButton = (label: string, onClick: () => void) => (
    <td className='col-delete'>
      {!snap.locked && (
        <button
          type='button'
          className='btn btn-ghost btn-xs btn-square text-error'
          data-float-tip='Delete language'
          aria-label={label}
          onClick={onClick}
        >
          <Icon name='trash' className='size-3.5' />
        </button>
      )}
    </td>
  );

  const empty = snap.initialized && snap.languages.length === 0 && !snap.draft;

  // One button per suggested language the event doesn't have yet.
  const quickAdd = suggestions.length > 0 && (
    <div className='flex flex-wrap items-center gap-2'>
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
    </div>
  );

  return (
    <div className='Languages flex-1 relative flex flex-col overflow-auto'>
      <div className='flex-1 min-h-0 flex flex-col p-8 w-full max-w-2xl mx-auto'>
        {snap.locked && <QuestionsLockedBanner eventId={snap.eventId} />}

        {empty && (
          <div className='flex justify-center pt-24'>
            <div className='surface text-center px-8 py-6'>
              <p className='text-base-content/80 text-lg mb-4'>
                No languages yet. Add the languages this event’s questions will be written in.
              </p>
              <button className='btn btn-primary' disabled={snap.locked} onClick={handleAdd}>
                <Icon name='plus' className='size-4' />
                Add Language
              </button>
              {quickAdd && <div className='flex justify-center mt-4'>{quickAdd}</div>}
            </div>
          </div>
        )}

        {snap.initialized && !empty && (
          <>
            <div className='flex items-stretch gap-4 mb-4'>
              <p className='surface toolbar-panel flex-1 text-base-content/80'>
                {snap.locked
                  ? 'Only colors can change while the event is running.'
                  : 'Click a code, name or color to change it.'}
              </p>
            </div>

            <div className='surface toolbar-panel mb-4'>
              {quickAdd}
              <div className='flex-1' />
              <SaveState state={snap.saveState} />
              <button className='btn btn-primary btn-sm' disabled={snap.locked || !!snap.draft} onClick={handleAdd}>
                <Icon name='plus' className='size-4' />
                Add Language
              </button>
            </div>

            <div className='surface min-h-0 overflow-auto'>
              <table ref={tableRef} className='GridTable table table-sm table-pin-rows' onMouseUp={handleMouseUp}>
                <colgroup>
                  <col className='w-32' />
                  <col />
                  <col className='w-20' />
                  <col className='w-12' />
                </colgroup>
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>Name</th>
                    <th>Color</th>
                    <th>
                      <span className='sr-only'>Delete</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {snap.languages.map((language) => (
                    <tr key={language.id}>
                      {COLUMNS.map((column) => renderCell(language.id, column, language[column]))}
                      {colorCell(language)}
                      {deleteButton(`Delete language ${language.name}`, () => handleDelete(language))}
                    </tr>
                  ))}
                  {snap.draft && (
                    <tr>
                      {COLUMNS.map((column) => renderCell(DRAFT, column, snap.draft?.[column] ?? ''))}
                      {colorCell(null)}
                      {deleteButton('Discard the new language', () => valt.discardDraft())}
                    </tr>
                  )}
                </tbody>
              </table>
              <FloatingTip />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

Languages.displayName = 'Languages';
