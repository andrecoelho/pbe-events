import { alertModal } from '@/frontend/components/AlertModal';
import { chooseEventFile, eventImportModal } from '@/frontend/components/EventImportModal';
import { toast } from '@/frontend/components/Toast';
import { SECTIONS } from '@/server/eventFile';
import { download, reportFailure, type Outcome } from '@/frontend/utils/api';

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

// Picks an event file and imports every section of it (#92): into the event when one is given (owners and admins),
// otherwise as a new event owned by the user. Calls `reload` once saved, so the page shows what was added.
export async function importEventFile(reload: () => Promise<Outcome | void>, event?: { id: string; name: string }) {
  const file = await chooseEventFile();

  if (!file) {
    return;
  }

  const result = await eventImportModal.open({ eventId: event?.id, file, sections: [...SECTIONS] });

  if (!result) {
    return;
  }

  const { summary } = result;
  const parts = [
    summary.questions?.added ? count(summary.questions.added, 'question') : '',
    summary.teams?.added.length ? count(summary.teams.added.length, 'team') : '',
    summary.languages?.added.length ? count(summary.languages.added.length, 'language') : '',
    summary.questions?.slidesAdded ? count(summary.questions.slidesAdded, 'slide') : ''
  ].filter(Boolean);
  const what = parts.length > 0 ? `: ${parts.join(', ')}` : '';

  toast.show({
    type: 'success',
    message: result.event ? `Created “${result.event.name}”${what}.` : `Imported into “${event?.name}”${what}.`
  });

  if (result.warnings.length > 0) {
    alertModal.open(`Imported, with these changes:\n\n${result.warnings.join('\n')}`);
  }

  const reloaded = await reload();

  if (reloaded && !reloaded.ok) {
    toast.show({ message: reloaded.error, type: 'error', persist: true });
  }
}

// Downloads the whole event as an event file (every section, as CSV).
export async function exportEventFile(eventId: string) {
  reportFailure(await download(`/api/events/${eventId}/export`, 'Couldn’t export the event.', 'event.csv'));
}
