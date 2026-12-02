// Building live run items from questions (#95), shared by the server (which builds what the screens show) and the
// Run page (which lists every item the host can step through).
import type { ActiveItem, ActiveItemRef, RunQuestion, RunSlide } from '@/types';

export type QuestionPhase = 'reading' | 'prompt' | 'answer';

export const QUESTION_PHASES: readonly QuestionPhase[] = ['reading', 'prompt', 'answer'];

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

// A slide as screens show it. A pause slide starts with no countdown: the server starts it when it's shown.
export function slideItem(slide: RunSlide): ActiveItem {
  const base = { id: slide.id, number: slide.number, content: slide.content };

  return slide.type === 'pause'
    ? { type: 'pause', ...base, seconds: slide.seconds, endsAt: null }
    : { type: 'slide', ...base };
}

// Which item this is, as the host asks for it.
export function itemRef(item: ActiveItem): ActiveItemRef {
  if (item.type === 'question') {
    return { type: 'question', id: item.id, phase: item.phase };
  }

  return { type: 'slide', id: item.id };
}

// What tells items apart; a Valtio snapshot of an item fits too. A slide and a pause slide are both slides.
type ItemKey =
  | { readonly type: 'slide' | 'pause'; readonly id: string }
  | { readonly type: 'question'; readonly id: string; readonly phase: QuestionPhase };

export function sameItem(a: ItemKey, b: ItemKey) {
  if (a.type === 'question' || b.type === 'question') {
    return a.type === 'question' && b.type === 'question' && a.id === b.id && a.phase === b.phase;
  }

  return a.id === b.id;
}

// The questions and slides in the event's order (#25): each slide right before the question it sits before (by
// number, so a slide before a question that isn't listed goes before the next one listed), the rest at the end.
// Both lists are in number order.
export function interleave<Q extends { number: number }, S extends { beforeQuestion: number | null }>(
  questions: readonly Q[],
  slides: readonly S[]
): Array<{ question: Q; slide?: undefined } | { slide: S; question?: undefined }> {
  const items: Array<{ question: Q; slide?: undefined } | { slide: S; question?: undefined }> = [];
  let next = 0;

  for (const question of questions) {
    while (
      next < slides.length &&
      slides[next]!.beforeQuestion !== null &&
      slides[next]!.beforeQuestion! <= question.number
    ) {
      items.push({ slide: slides[next++]! });
    }

    items.push({ question });
  }

  while (next < slides.length) {
    items.push({ slide: slides[next++]! });
  }

  return items;
}
