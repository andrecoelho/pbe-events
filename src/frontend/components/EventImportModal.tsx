import { api } from '@/frontend/utils/api';
import { HelpTip } from '@/frontend/components/HelpTip';
import { modal } from '@/frontend/components/Modal';
import { SECTION_TITLES, SECTIONS, type SectionName } from '@/server/eventFile';
import type { ImportSummary } from '@/server/services/eventFile';
import { useEffect, useRef, useState } from 'react';

// What the import route answers: the file's sections with their counts, the file's warnings, and the summary.
// Importing as a new event also answers with the file's event name and, once saved, the new event.
export interface ImportResponse {
  found: { name: SectionName; count: number }[];
  warnings: string[];
  summary: ImportSummary;
  fileEventName?: string;
  event?: { id: string; name: string; roleId: 'owner' } | null;
}

interface Props {
  // The event to import into; left out, the import creates a new event, named in the dialog.
  eventId?: string;
  file: File;
  // The sections this page imports; the dialog leaves the file's other sections out.
  sections: SectionName[];
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

const list = (names: string[], max = 6) =>
  names.length <= max ? names.join(', ') : `${names.slice(0, max).join(', ')} and ${names.length - max} more`;

// One line per change the import makes to the section.
function previewLines(name: SectionName, summary: ImportSummary, isNew: boolean): string[] {
  switch (name) {
    case 'event': {
      const changes = summary.event?.changes ?? [];

      // A new event takes the name above.
      if (isNew) {
        return ['Nothing else to set.'];
      }

      return changes.length === 0 ? ['No changes.'] : changes.map((c) => `Renames the event to “${c.to}”.`);
    }
    case 'languages': {
      const languages = summary.languages;
      const names = (items: { code: string; name: string }[]) => list(items.map((l) => `${l.name} (${l.code})`));

      return [
        languages?.added.length ? `Adds ${names(languages.added)}.` : '',
        languages?.kept.length ? `Keeps ${names(languages.kept)}.` : '',
        languages?.removed.length ? `Removes ${names(languages.removed)}, with their translations.` : ''
      ].filter(Boolean);
    }
    case 'teams': {
      const teams = summary.teams;

      return [
        teams?.removed ? `Removes the event’s ${plural(teams.removed, 'team')}.` : '',
        teams?.added.length ? `Adds ${list(teams.added)}, with new join codes.` : '',
        teams?.skipped.length
          ? `Skips ${list(teams.skipped)}: the event already has ${teams.skipped.length === 1 ? 'that name' : 'those names'}.`
          : '',
        !teams?.added.length && !teams?.removed ? 'Nothing to add.' : ''
      ].filter(Boolean);
    }
    case 'questions': {
      const questions = summary.questions;

      if (!questions) {
        return [];
      }

      const last = questions.firstNumber + questions.added - 1;
      const numbers = questions.added === 1 ? `#${questions.firstNumber}` : `#${questions.firstNumber}–${last}`;

      return [
        questions.removed ? `Removes the event’s ${plural(questions.removed, 'question')}.` : '',
        questions.slidesRemoved ? `Removes the event’s ${plural(questions.slidesRemoved, 'slide')}.` : '',
        questions.added ? `Adds ${plural(questions.added, 'question')} as ${numbers}.` : '',
        questions.slidesAdded ? `Adds ${plural(questions.slidesAdded, 'slide')} among them.` : '',
        !questions.added && !questions.slidesAdded ? 'Nothing to add.' : ''
      ].filter(Boolean);
    }
    case 'permissions': {
      const permissions = summary.permissions;

      if (!permissions) {
        return [];
      }

      return [
        ...permissions.added.map((p) => `Adds ${p.email} as ${p.role}.`),
        ...permissions.changed.map((p) => `Changes ${p.email} from ${p.from} to ${p.to}.`),
        ...permissions.removed.map((p) => `Removes ${p.email} (${p.role}).`),
        permissions.unchanged.length
          ? `${plural(permissions.unchanged.length, 'person', 'people')} already ${permissions.unchanged.length === 1 ? 'has' : 'have'} that role.`
          : '',
        ...permissions.skipped.map((p) => `Skips ${p.email}: ${p.reason}`)
      ].filter(Boolean);
    }
  }
}

// Reads the file on the server without saving (a dry run), shows the sections it found with a checkbox and a
// count each and what importing them would add, skip or remove, then imports the checked ones. Resolves with
// the import's response once saved, or null when cancelled.
function EventImportModal(props: Props) {
  const { eventId, file } = props;
  const isNew = eventId === undefined;
  const [eventName, setEventName] = useState('');
  const [found, setFound] = useState<ImportResponse['found'] | null>(null);
  const [checked, setChecked] = useState<SectionName[] | null>(null);
  const [replace, setReplace] = useState(false);
  const [preview, setPreview] = useState<ImportResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [teamLanguages, setTeamLanguages] = useState<Record<string, string>>({});
  // Only the latest dry run's answer counts.
  const latest = useRef(0);

  const send = async (
    sections: SectionName[],
    options: { dryRun: boolean; replace: boolean; teams?: Record<string, string> }
  ) => {
    const form = new FormData();
    form.append('file', file);
    form.append('sections', sections.join(','));
    form.append('replace', String(options.replace));
    form.append('dryRun', String(options.dryRun));

    if (isNew) {
      form.append('name', eventName);
    }

    if (options.teams && Object.keys(options.teams).length > 0) {
      form.append('teamLanguages', JSON.stringify(options.teams));
    }

    const url = isNew ? '/api/events/import' : `/api/events/${eventId}/import`;

    return await api<ImportResponse>(url, { method: 'POST', body: form });
  };

  // Asks the server what importing these sections would do now. The first call (null) reads every section this
  // page imports and checks the ones the file has.
  const refresh = async (sections: SectionName[] | null, withReplace: boolean) => {
    const request = ++latest.current;

    // Nothing checked: nothing to ask about.
    if (sections?.length === 0) {
      return;
    }

    setBusy(true);
    const result = await send(sections ?? props.sections, { dryRun: true, replace: withReplace });

    if (request !== latest.current) {
      return;
    }

    setBusy(false);

    if (!result.ok) {
      setError(result.error);
      setPreview(null);
      return;
    }

    setError(null);
    setPreview(result.data);

    if (sections === null) {
      setFound(result.data.found);
      setEventName(result.data.fileEventName ?? '');
      setChecked(result.data.found.map((s) => s.name).filter((name) => props.sections.includes(name)));
    }
  };

  useEffect(() => {
    // The first dry run starts when the dialog opens; it shows as busy meanwhile.
    // oxlint-disable-next-line react/set-state-in-effect
    void refresh(null, false);
    // Once, when the dialog opens.
    // oxlint-disable-next-line react-hooks/exhaustive-deps, react/exhaustive-effect-dependencies
  }, []);

  // With nothing checked there's nothing to preview or import.
  const summary = checked?.length === 0 ? undefined : preview?.summary;
  const lock = summary?.lock;
  const missingTeams = summary?.missingLanguages.flatMap((language) => language.teams) ?? [];
  const choices = summary?.languageChoices ?? [];
  const teamTarget = (teamId: string) => teamLanguages[teamId] ?? choices[0]?.code ?? '';
  const importable = found?.filter((s) => props.sections.includes(s.name)) ?? [];
  const elsewhere = found?.filter((s) => !props.sections.includes(s.name)) ?? [];
  const locked = Boolean(lock && (lock.runInProgress || lock.answerCount > 0));
  const nameMissing = isNew && eventName.trim() === '';

  const toggle = (name: SectionName) => {
    setImportError(null);
    const next = checked?.includes(name) ? checked.filter((n) => n !== name) : [...(checked ?? []), name].sort(order);

    setChecked(next);
    void refresh(next, replace);
  };

  const handleReplace = (value: boolean) => {
    setImportError(null);
    setReplace(value);
    void refresh(checked, value);
  };

  const handleResetAnswers = async () => {
    setBusy(true);
    const result = await api(`/api/events/${eventId}/answers/reset`, { method: 'POST' });
    setBusy(false);
    setConfirmingReset(false);

    if (!result.ok) {
      setError(result.error);
      return;
    }

    await refresh(checked, replace);
  };

  const handleImport = async () => {
    if (!checked) {
      return;
    }

    // Teams left on their default choice need it sent too.
    const teams = Object.fromEntries(missingTeams.map((team) => [team.id, teamTarget(team.id)]));

    setBusy(true);
    setImportError(null);
    const result = await send(checked, { dryRun: false, replace, teams });
    setBusy(false);

    if (!result.ok) {
      setImportError(result.error);
      // What changed since the preview (a run started, answers came in) shows up in a fresh one.
      await refresh(checked, replace);
      return;
    }

    eventImportModal.close(result.data);
  };

  return (
    <div className='modal-box max-w-2xl'>
      <h3 className='font-bold text-lg'>
        {isNew ? 'Import as a new event' : 'Import event file'}{' '}
        <HelpTip label='Importing an event file' href='/docs/event-file#importing'>
          {isNew
            ? 'The checked sections make a new event, with you as its owner. '
            : 'The checked sections are added to the event: languages match by code, teams by name, permissions by email, and questions go after the existing ones. Replace all replaces them instead. '}
          Nothing is saved if the file has a problem.
        </HelpTip>
      </h3>
      <p className='text-sm opacity-60 mb-4 break-all'>{file.name}</p>

      {isNew && found && (
        <fieldset className='fieldset mb-2'>
          <legend className='fieldset-legend'>Event name</legend>
          <input
            type='text'
            className='input w-full'
            aria-label='Event name'
            value={eventName}
            maxLength={200}
            onChange={(e) => {
              setImportError(null);
              setEventName(e.target.value);
            }}
          />
          {nameMissing && <p className='label'>Enter a name for the event.</p>}
        </fieldset>
      )}

      {found && importable.length === 0 && (
        <div role='alert' className='alert alert-warning alert-soft mb-4'>
          <span>
            This file has no {list(props.sections.map((s) => SECTION_TITLES[s]))} section
            {props.sections.length === 1 ? '' : 's'} to import here.
          </span>
        </div>
      )}

      {importable.length > 0 && (
        <fieldset className='fieldset mb-2'>
          <legend className='fieldset-legend'>Sections to import</legend>
          <ul className='list bg-base-200 rounded-box'>
            {importable.map((section) => {
              const on = checked?.includes(section.name) ?? false;

              return (
                <li key={section.name} className='list-row items-start'>
                  <input
                    id={`import-section-${section.name}`}
                    type='checkbox'
                    className='checkbox checkbox-sm mt-0.5'
                    checked={on}
                    onChange={() => toggle(section.name)}
                  />
                  <div>
                    <label htmlFor={`import-section-${section.name}`} className='font-medium cursor-pointer'>
                      {SECTION_TITLES[section.name]} <span className='badge badge-sm badge-ghost'>{section.count}</span>
                    </label>
                    {on && summary?.sections.includes(section.name) && (
                      <ul className='text-sm opacity-80 mt-1' data-preview={section.name}>
                        {previewLines(section.name, summary, isNew).map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          {elsewhere.length > 0 && (
            <p className='text-sm opacity-60'>
              Not imported here: {elsewhere.map((s) => `${SECTION_TITLES[s.name]} (${s.count})`).join(', ')}.
            </p>
          )}
        </fieldset>
      )}

      {importable.length > 0 && !isNew && (
        <label className='label mb-4 text-base-content'>
          <input
            type='checkbox'
            className='checkbox checkbox-sm'
            checked={replace}
            onChange={(e) => handleReplace(e.target.checked)}
          />
          Replace all: the checked sections replace what the event has, instead of adding to it
        </label>
      )}

      {replace && checked?.includes('teams') && (
        <div role='alert' className='alert alert-warning alert-soft mb-4'>
          <span>
            Replacing teams deletes the event’s teams: their join codes stop working and their signed-in devices are
            signed out.
          </span>
        </div>
      )}

      {missingTeams.length > 0 && (
        <fieldset className='fieldset mb-4'>
          <p>
            {plural(missingTeams.length, 'team uses', 'teams use')} a language the file leaves out. Choose a language
            for {missingTeams.length === 1 ? 'it' : 'each'}.
          </p>
          <table className='table table-sm'>
            <tbody>
              {summary!.missingLanguages.flatMap((language) =>
                language.teams.map((team) => (
                  <tr key={team.id}>
                    <td>
                      <label htmlFor={`import-team-${team.id}`}>
                        <span className='opacity-60'>#{team.number}</span> {team.name}{' '}
                        <span className='opacity-60'>
                          ({language.name}, {language.code})
                        </span>
                      </label>
                    </td>
                    <td className='w-48'>
                      <select
                        id={`import-team-${team.id}`}
                        className='select select-sm w-full'
                        value={teamTarget(team.id)}
                        onChange={(e) => setTeamLanguages((current) => ({ ...current, [team.id]: e.target.value }))}
                      >
                        {choices.map((choice) => (
                          <option key={choice.code} value={choice.code}>
                            {choice.name} ({choice.code})
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </fieldset>
      )}

      {preview && preview.warnings.length > 0 && (
        <div role='alert' className='alert alert-info alert-soft mb-4'>
          <ul>
            {preview.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      )}

      {lock?.runInProgress && (
        <div role='alert' className='alert alert-warning alert-soft mb-4'>
          <span>The event is running. Import once the run is completed or reset.</span>
        </div>
      )}

      {lock && !lock.runInProgress && lock.answerCount > 0 && (
        <div role='alert' className='alert alert-warning alert-soft mb-4 sm:alert-horizontal alert-vertical'>
          {confirmingReset ? (
            <>
              <span>
                Erase {plural(lock.answerCount, 'recorded answer')} and{' '}
                {lock.answerCount === 1 ? 'its grade' : 'their grades'}? This can’t be undone.
              </span>
              <div className='flex gap-2'>
                <button className='btn btn-sm' onClick={() => setConfirmingReset(false)} disabled={busy}>
                  Keep them
                </button>
                <button className='btn btn-sm btn-error' onClick={handleResetAnswers} disabled={busy}>
                  Erase answers
                </button>
              </div>
            </>
          ) : (
            <>
              <span>The event has {plural(lock.answerCount, 'recorded answer')}. Reset the answers to import.</span>
              <button className='btn btn-sm' onClick={() => setConfirmingReset(true)} disabled={busy}>
                Reset answers
              </button>
            </>
          )}
        </div>
      )}

      {[error, importError].filter(Boolean).map((message) => (
        <div key={message} role='alert' className='alert alert-error alert-soft mb-4'>
          <span>{message}</span>
        </div>
      ))}

      <div className='modal-action flex justify-between'>
        <button className='btn btn-secondary' onClick={() => eventImportModal.close(null)}>
          Cancel
        </button>
        <button
          className='btn btn-primary'
          onClick={handleImport}
          disabled={busy || !preview || !checked?.length || locked || nameMissing || Boolean(error)}
        >
          {busy && <span className='loading loading-spinner loading-sm' />}
          Import
        </button>
      </div>
    </div>
  );
}

// Asks for an event file with the browser's file picker. Resolves with the file, or null when cancelled.
export function chooseEventFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.csv,.tsv,.txt,text/csv,text/tab-separated-values';
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null));
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}

const order = (a: SectionName, b: SectionName) => SECTIONS.indexOf(a) - SECTIONS.indexOf(b);

EventImportModal.displayName = 'EventImportModal';

class EventImportModalManager {
  // Closing with Escape resolves undefined, which counts as cancel.
  async open(props: Props) {
    return (await modal.open<ImportResponse | null>(<EventImportModal {...props} />)) ?? null;
  }

  close(result: ImportResponse | null) {
    modal.close(result);
  }
}

export const eventImportModal = new EventImportModalManager();
