// The live run's item on screen, built from the database (#95): the host only says which item, so screens always
// show the saved question or slide.
import { interleave, itemRef, QUESTION_PHASES, questionItem, sameItem, slideItem } from '@/activeItems';
import { getQuestionsWithAnswers } from '@/server/services/answers';
import { getSlideByEvent, listSlides } from '@/server/services/slides';
import type { ActiveItem, ActiveItemRef } from '@/types';

// The item, or null when the event has no such slide or question (or the question has no translations).
export async function buildActiveItem(eventId: string, ref: ActiveItemRef): Promise<ActiveItem | null> {
  if (ref.type === 'slide') {
    const slide = await getSlideByEvent(eventId, ref.id);

    return slide ? slideItem(slide) : null;
  }

  const [question] = await getQuestionsWithAnswers(eventId, ref.id);

  return question ? questionItem(question, ref.phase) : null;
}

// The item after `ref` in the run (#25: resuming from a pause slide), a question at its reading step; null at the end.
export async function nextItemRef(eventId: string, ref: ActiveItemRef): Promise<ActiveItemRef | null> {
  const [questions, slides] = await Promise.all([getQuestionsWithAnswers(eventId), listSlides(eventId)]);
  const refs = interleave(questions, slides).flatMap(({ question, slide }): ActiveItemRef[] =>
    slide
      ? [{ type: 'slide' as const, id: slide.id }]
      : QUESTION_PHASES.map((phase) => ({ type: 'question' as const, id: question!.id, phase }))
  );
  const index = refs.findIndex((r) => sameItem(r, ref));

  return index === -1 ? null : (refs[index + 1] ?? null);
}

// The same item read again (after its question or slide was edited, or when the server loads the run), keeping an
// open question's timer and grace period (`gracePeriod` for one saved before #23 had it), and a pause slide's
// countdown. Null when it's gone.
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

  if (rebuilt?.type === 'pause' && item.type === 'pause') {
    rebuilt.endsAt = item.endsAt;
  }

  return rebuilt;
}
