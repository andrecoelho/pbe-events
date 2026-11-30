import { alertModal } from '@/frontend/components/AlertModal';
import { chooseEventFile, eventImportModal } from '@/frontend/components/EventImportModal';
import { toast } from '@/frontend/components/Toast';
import { SECTIONS } from '@/server/eventFile';
import type { EventsValt } from './eventValt';

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

// Picks an event file and imports every section of it (#92): into the event when one is given (owners and admins),
// otherwise as a new event owned by the user. Reloads the list once saved.
export async function importEventFile(valt: EventsValt, event?: { id: string; name: string }) {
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
    summary.slides?.added ? count(summary.slides.added, 'slide') : ''
  ].filter(Boolean);
  const what = parts.length > 0 ? `: ${parts.join(', ')}` : '';

  toast.show({
    type: 'success',
    message: result.event ? `Created “${result.event.name}”${what}.` : `Imported into “${event?.name}”${what}.`
  });

  if (result.warnings.length > 0) {
    alertModal.open(`Imported, with these changes:\n\n${result.warnings.join('\n')}`);
  }

  const reload = await valt.init();

  if (!reload.ok) {
    toast.show({ message: reload.error, type: 'error', persist: true });
  }
}
