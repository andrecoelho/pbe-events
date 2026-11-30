import { modal } from '@/frontend/components/Modal';
import { useState } from 'react';
import type { ImportConflict, ImportOptions } from './questionsValt';

// Shown when an import answers 409: asks which file language each stranded team moves to (#88) and/or
// whether to erase the recorded answers. Resolves with the options to retry with, or null to cancel.
function ImportConflictModal(props: { conflict: ImportConflict; options: ImportOptions }) {
  const { missingLanguages, answerCount, fileLanguages } = props.conflict;
  const fallback = props.options.teamLanguage ?? fileLanguages[0]?.code ?? '';
  const teams = missingLanguages.flatMap((language) => language.teams);
  const [teamLanguages, setTeamLanguages] = useState<Record<string, string>>(() =>
    Object.fromEntries(teams.map((team) => [team.id, props.options.teamLanguages?.[team.id] ?? fallback]))
  );

  // The "Move all to" select shows the shared choice, or Mixed once teams differ.
  const chosen = new Set(Object.values(teamLanguages));
  const allLanguage = chosen.size === 1 ? [...chosen][0]! : '';
  const languageNames = missingLanguages.map((language) => `${language.name} (${language.code})`).join(', ');

  const setAll = (code: string) => setTeamLanguages(Object.fromEntries(teams.map((team) => [team.id, code])));
  const setTeam = (teamId: string, code: string) => setTeamLanguages((current) => ({ ...current, [teamId]: code }));

  const handleCancel = () => importConflictModal.close(null);

  const handleImport = () =>
    importConflictModal.close({
      ...props.options,
      ...(teams.length > 0 && { teamLanguages: { ...props.options.teamLanguages, ...teamLanguages } }),
      ...(answerCount > 0 && { deleteAnswers: true })
    });

  const languageOptions = fileLanguages.map((language) => (
    <option key={language.code} value={language.code}>
      {language.name} ({language.code})
    </option>
  ));

  return (
    <div className='modal-box'>
      <h3 className='font-bold text-lg mb-4'>Before importing</h3>

      {teams.length > 0 && (
        <fieldset className='fieldset mb-4'>
          <p className='mb-2'>
            {teams.length} {teams.length === 1 ? 'team uses' : 'teams use'} {languageNames}, which{' '}
            {missingLanguages.length === 1 ? "isn't" : "aren't"} in this file. Choose a language for{' '}
            {teams.length === 1 ? 'it' : 'each'}.
          </p>
          {teams.length > 1 && (
            <>
              <label className='label' htmlFor='import-team-language'>
                Move all to
              </label>
              <select
                id='import-team-language'
                className='select w-full mb-2'
                value={allLanguage}
                onChange={(e) => setAll(e.target.value)}
              >
                {allLanguage === '' && (
                  <option value='' disabled>
                    Mixed
                  </option>
                )}
                {languageOptions}
              </select>
            </>
          )}
          <div className='max-h-72 overflow-y-auto'>
            <table className='table table-sm'>
              {missingLanguages.map((language) => (
                <tbody key={language.code}>
                  <tr>
                    <th colSpan={2}>
                      From {language.name} ({language.code})
                    </th>
                  </tr>
                  {language.teams.map((team) => (
                    <tr key={team.id}>
                      <td>
                        <label htmlFor={`import-team-${team.id}`}>
                          <span className='opacity-60'>#{team.number}</span> {team.name}
                        </label>
                      </td>
                      <td className='w-48'>
                        <select
                          id={`import-team-${team.id}`}
                          className='select select-sm w-full'
                          value={teamLanguages[team.id]}
                          onChange={(e) => setTeam(team.id, e.target.value)}
                        >
                          {languageOptions}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>
        </fieldset>
      )}

      {answerCount > 0 && (
        <div role='alert' className='alert alert-warning alert-soft mb-4'>
          <span>
            This event has {answerCount} recorded {answerCount === 1 ? 'answer' : 'answers'}. Importing will erase{' '}
            {answerCount === 1 ? 'it' : 'them'} and {answerCount === 1 ? 'its grade' : 'their grades'}.
          </span>
        </div>
      )}

      <div className='modal-action flex justify-between'>
        <button className='btn btn-secondary' onClick={handleCancel}>
          Cancel
        </button>
        <button className={answerCount > 0 ? 'btn btn-error' : 'btn btn-primary'} onClick={handleImport}>
          {answerCount > 0 ? 'Erase and import' : 'Import'}
        </button>
      </div>
    </div>
  );
}

ImportConflictModal.displayName = 'ImportConflictModal';

class ImportConflictModalManager {
  // Closing with Escape resolves undefined, which counts as cancel.
  async open(conflict: ImportConflict, options: ImportOptions) {
    return (
      (await modal.open<ImportOptions | null>(<ImportConflictModal conflict={conflict} options={options} />)) ?? null
    );
  }

  close(options: ImportOptions | null) {
    modal.close(options);
  }
}

export const importConflictModal = new ImportConflictModalManager();
