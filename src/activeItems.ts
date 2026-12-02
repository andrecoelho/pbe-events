// Building live run items from questions (#95), shared by the server (which builds what the screens show) and the
// Run page (which lists every item the host can step through).
import type { ActiveItem, ActiveItemRef, RunQuestion } from '@/types';

export type QuestionPhase = 'reading' | 'prompt' | 'answer';

export const QUESTION_PHASES: readonly QuestionPhase[] = ['reading', 'prompt', 'answer'];

// The title screen's heading.
export const RUN_TITLE = 'PATHFINDER BIBLE EXPERIENCE';

// One step of a question. An open question (`prompt`) starts with no timer: the server sets it.
export function questionItem(question: RunQuestion, phase: QuestionPhase): ActiveItem {
  const base = { type: 'question' as const, id: question.id, number: question.number };

  if (phase === 'reading') {
    return {
      ...base,
      questionType: question.type,
      maxPoints: question.maxPoints,
      phase,
      seconds: question.seconds,
      translations: question.translations.map((t) => ({ languageCode: t.languageCode, prompt: t.prompt }))
    };
  }

  if (phase === 'prompt') {
    return {
      ...base,
      questionType: question.type,
      maxPoints: question.maxPoints,
      phase,
      seconds: question.seconds,
      endsAt: null,
      pausedMs: null,
      gracePeriod: 0,
      isTimeUp: false,
      locked: question.locked,
      translations: question.translations.map((t) => ({ languageCode: t.languageCode, prompt: t.prompt })),
      answers: question.answers
    };
  }

  return {
    ...base,
    phase,
    locked: question.locked,
    translations: question.translations.map((t) => ({
      languageCode: t.languageCode,
      answer: t.answer,
      clarification: t.clarification
    })),
    answers: question.answers
  };
}

// Which item this is, as the host asks for it.
export function itemRef(item: ActiveItem): ActiveItemRef {
  if (item.type === 'title') {
    return { type: 'title' };
  }

  if (item.type === 'slide') {
    return { type: 'slide', number: item.number };
  }

  return { type: 'question', id: item.id, phase: item.phase };
}

// What tells items apart; a Valtio snapshot of an item fits too.
type ItemKey =
  | { readonly type: 'title' }
  | { readonly type: 'slide'; readonly number: number }
  | { readonly type: 'question'; readonly id: string; readonly phase: QuestionPhase };

export function sameItem(a: ItemKey, b: ItemKey) {
  if (a.type === 'question' && b.type === 'question') {
    return a.id === b.id && a.phase === b.phase;
  }

  return a.type === b.type && (a.type !== 'slide' || (b.type === 'slide' && a.number === b.number));
}
