// The live run's item on screen, built from the database (#95): the host only says which item, so screens always
// show the saved question, title or slide.
import { itemRef, questionItem, RUN_TITLE } from '@/activeItems';
import { getQuestionsWithAnswers } from '@/server/services/answers';
import type { ActiveItem, ActiveItemRef } from '@/types';
import { sql } from 'bun';

// The item, or null when the event has no such slide or question (or the question has no translations).
export async function buildActiveItem(eventId: string, ref: ActiveItemRef): Promise<ActiveItem | null> {
  if (ref.type === 'title') {
    const rows: { title_remarks: string | null }[] = await sql`
      SELECT title_remarks FROM events WHERE id = ${eventId}
    `;

    return rows[0] ? { type: 'title', title: RUN_TITLE, remarks: rows[0].title_remarks } : null;
  }

  if (ref.type === 'slide') {
    const rows: { content: string }[] = await sql`
      SELECT content FROM slides WHERE event_id = ${eventId} AND number = ${ref.number}
    `;

    return rows[0] ? { type: 'slide', number: ref.number, content: rows[0].content } : null;
  }

  const [question] = await getQuestionsWithAnswers(eventId, ref.id);

  return question ? questionItem(question, ref.phase) : null;
}

// The same item read again (after its question was edited, or when the server loads the run), keeping an open
// question's timer and grace period (`gracePeriod` for one saved before #23 had it). Null when it's gone.
export async function rebuildActiveItem(
  eventId: string,
  item: ActiveItem,
  gracePeriod = 0
): Promise<ActiveItem | null> {
  const rebuilt = await buildActiveItem(eventId, itemRef(item));

  if (
    rebuilt?.type === 'question' &&
    rebuilt.phase === 'prompt' &&
    item.type === 'question' &&
    item.phase === 'prompt'
  ) {
    // Saved before #47 an open question may have no timer fields: no timer then.
    rebuilt.endsAt = item.endsAt ?? null;
    rebuilt.pausedMs = item.pausedMs ?? null;
    rebuilt.gracePeriod = item.gracePeriod ?? gracePeriod;
    rebuilt.isTimeUp = item.isTimeUp;
  }

  return rebuilt;
}
