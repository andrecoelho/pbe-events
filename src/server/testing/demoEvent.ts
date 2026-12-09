// The demo event's content: two languages, one question of each type, three teams and three slides (the title, a
// welcome and the rules) before the questions, optionally a pause slide among them (#25). Used by
// `bun run db:seed` (the "Demo Event" to try the app with) and by the live-run tests, which insert fresh copies
// with their own ids (src/server/testing/testEvent.ts).
import { LANGUAGE_COLORS } from '@/languageColors';
import type { RunSettingsUpdate } from '@/runSettings';
import {
  SHOWCASE_BREAK_BEFORE,
  SHOWCASE_BREAK_SLIDE,
  SHOWCASE_CLOSING_SLIDE,
  SHOWCASE_COLORS,
  SHOWCASE_OPENING_SLIDES,
  SHOWCASE_QUESTIONS,
  SHOWCASE_READY_SLIDE
} from '@/server/testing/showcaseEvent';
import type { TransactionSQL } from 'bun';

export const DEMO_LANGUAGES = [
  { code: 'en', name: 'English' },
  { code: 'es', name: 'Español' }
] as const;

type Translation = { prompt: string; answer: string; clarification?: string };

export type DemoQuestion = {
  type: 'P' | 'TF' | 'FB';
  maxPoints: number;
  seconds: number;
  en: Translation;
  es: Translation;
};

// One of each question type. FB quotes a verse, as real events' do ("According to Daniel 1:7, fill in the blanks:
// …"); one point per blank; blanks are 2+ underscores, answers separated by commas.
export const DEMO_QUESTIONS: DemoQuestion[] = [
  {
    type: 'P',
    maxPoints: 1,
    seconds: 30,
    en: { prompt: 'According to Daniel 1, for how many days did Daniel ask to be tested?', answer: 'Ten days' },
    es: { prompt: 'Según Daniel 1, ¿por cuántos días pidió Daniel ser probado?', answer: 'Diez días' }
  },
  {
    type: 'P',
    maxPoints: 4,
    seconds: 45,
    en: {
      prompt: 'Name the four young men from Judah chosen to serve in the king’s palace in Daniel 1.',
      answer: 'Daniel, Hananiah, Mishael, Azariah'
    },
    es: {
      prompt: 'Nombra a los cuatro jóvenes de Judá escogidos para servir en el palacio del rey en Daniel 1.',
      answer: 'Daniel, Ananías, Misael, Azarías'
    }
  },
  {
    type: 'TF',
    maxPoints: 1,
    seconds: 20,
    en: {
      prompt: 'In Daniel 6, Daniel was thrown into a den of lions.',
      answer: 'true',
      clarification: 'Daniel 6:16'
    },
    es: {
      prompt: 'En Daniel 6, Daniel fue echado en el foso de los leones.',
      answer: 'true',
      clarification: 'Daniel 6:16'
    }
  },
  {
    type: 'FB',
    maxPoints: 3,
    seconds: 40,
    en: {
      prompt:
        'According to Daniel 1:7, fill in the blanks: “He gave Daniel the name Belteshazzar; to Hananiah, ____; to ' +
        'Mishael, ____; and to Azariah, ____.”',
      answer: 'Shadrach, Meshach, Abednego'
    },
    es: {
      prompt:
        'Según Daniel 1:7, llena los espacios: “Puso a Daniel, Beltsasar; a Ananías, ____; a Misael, ____; y a ' +
        'Azarías, ____.”',
      answer: 'Sadrac, Mesac, Abed-nego'
    }
  },
  {
    type: 'FB',
    maxPoints: 1,
    seconds: 20,
    en: {
      prompt:
        'According to Daniel 1:1, fill in the blank: “In the third year of the reign of Jehoiakim king of Judah, ____ ' +
        'king of Babylon came to Jerusalem and besieged it.”',
      answer: 'Nebuchadnezzar'
    },
    es: {
      prompt:
        'Según Daniel 1:1, llena el espacio: “En el año tercero del reinado de Joacim rey de Judá, vino ____ rey de ' +
        'Babilonia a Jerusalén, y la sitió.”',
      answer: 'Nabucodonosor'
    }
  }
];

export const DEMO_TEAMS = [
  { number: 1, name: 'Eagles', language: 'en' },
  { number: 2, name: 'Lions', language: 'en' },
  { number: 3, name: 'Águilas', language: 'es' }
] as const;

export const DEMO_SLIDES = [
  'PATHFINDER BIBLE EXPERIENCE\n\nDaniel 1–6 · Practice round',
  '# Welcome to the Demo Event\n\nGet ready: questions start in a moment.',
  '## Rules\n\n- Answer before the timer runs out\n- One answer per team'
];

// `count` questions: the demo's five, repeated (the seeded Demo Event has 90, about a real event's size).
export const demoQuestions = (count = DEMO_QUESTIONS.length) =>
  Array.from({ length: count }, (_, i) => DEMO_QUESTIONS[i % DEMO_QUESTIONS.length]!);

export type DemoEventOptions = {
  eventId: string;
  // Every other row's id starts with it: `${prefix}-lang-en`, `${prefix}-question-1`, `${prefix}-team-1`, …
  prefix: string;
  ownerId: string;
  name?: string;
  // How many questions (default: the demo's five; more repeat them).
  questionCount?: number;
  // Overrides every question's time limit (the tests use short timers).
  seconds?: number;
  // The run's settings (#23); the rest keep their defaults.
  settings?: RunSettingsUpdate;
  // A pause slide (#25) before this question number, counting down `pauseSeconds` (default 300; 0: none), followed by
  // a "get ready" slide.
  pauseBefore?: number;
  pauseSeconds?: number;
  // The showcase event's content instead (showcaseEvent.ts: the landing page's screenshot); ignores questionCount and
  // pauseBefore.
  showcase?: boolean;
};

export const DEMO_PAUSE_SLIDE = 'Break time\n\nWe’ll be back soon.';
export const DEMO_READY_SLIDE = 'Get ready: the questions start again.';

// Inserts the demo event (its run, languages, questions, teams and slides) owned by `ownerId`, an existing user.
export async function insertDemoEvent(tx: TransactionSQL, options: DemoEventOptions) {
  const { eventId, prefix, ownerId } = options;

  await tx`
    INSERT INTO events (id, name) VALUES (${eventId}, ${options.name ?? 'Demo Event'})
  `;
  await tx`INSERT INTO permissions (user_id, event_id, role_id) VALUES (${ownerId}, ${eventId}, 'owner')`;
  await tx`INSERT INTO runs (event_id, status, settings) VALUES (${eventId}, 'not_started', ${options.settings ?? {}}::jsonb)`;

  for (const [i, language] of DEMO_LANGUAGES.entries()) {
    await tx`
      INSERT INTO languages (id, code, name, color, event_id)
      VALUES (${`${prefix}-lang-${language.code}`}, ${language.code}, ${language.name},
        ${options.showcase ? SHOWCASE_COLORS[language.code] : LANGUAGE_COLORS[i]}, ${eventId})
    `;
  }

  const questions = options.showcase ? SHOWCASE_QUESTIONS : demoQuestions(options.questionCount);

  for (const [i, question] of questions.entries()) {
    const questionId = `${prefix}-question-${i + 1}`;

    // A TF question's answer lives on the question (#9); its translations carry none.
    const trueFalseAnswer = question.type === 'TF' ? question.en.answer === 'true' : null;

    await tx`
      INSERT INTO questions (id, number, type, max_points, seconds, true_false_answer, event_id)
      VALUES (${questionId}, ${i + 1}, ${question.type}, ${question.maxPoints}, ${options.seconds ?? question.seconds},
        ${trueFalseAnswer}, ${eventId})
    `;

    for (const language of DEMO_LANGUAGES) {
      const translation = question[language.code];

      await tx`
        INSERT INTO translations (id, prompt, answer, clarification, language_id, question_id)
        VALUES (
          ${`${questionId}-${language.code}`}, ${translation.prompt}, ${question.type === 'TF' ? '' : translation.answer},
          ${translation.clarification ?? null}, ${`${prefix}-lang-${language.code}`}, ${questionId}
        )
      `;
    }
  }

  for (const team of DEMO_TEAMS) {
    await tx`
      INSERT INTO teams (id, number, name, event_id, language_id)
      VALUES (${`${prefix}-team-${team.number}`}, ${team.number}, ${team.name}, ${eventId}, ${`${prefix}-lang-${team.language}`})
    `;
  }

  if (options.showcase) {
    await insertShowcaseSlides(tx, eventId, prefix);
    return;
  }

  for (const [i, content] of DEMO_SLIDES.entries()) {
    await tx`
      INSERT INTO slides (id, event_id, number, content, before_question_id)
      VALUES (${`${prefix}-slide-${i + 1}`}, ${eventId}, ${i + 1}, ${content}, ${`${prefix}-question-1`})
    `;
  }

  if (options.pauseBefore !== undefined) {
    const before = `${prefix}-question-${options.pauseBefore}`;
    const number = DEMO_SLIDES.length + 1;

    await tx`
      INSERT INTO slides (id, event_id, number, type, content, seconds, before_question_id)
      VALUES (${`${prefix}-pause`}, ${eventId}, ${number}, 'pause', ${DEMO_PAUSE_SLIDE}, ${options.pauseSeconds ?? 300},
        ${before})
    `;
    await tx`
      INSERT INTO slides (id, event_id, number, content, before_question_id)
      VALUES (${`${prefix}-ready`}, ${eventId}, ${number + 1}, ${DEMO_READY_SLIDE}, ${before})
    `;
  }
}

// The showcase event's slides: the opening ones before question 1, a break and a "get ready" slide halfway, and the
// closing slide after the last question.
async function insertShowcaseSlides(tx: TransactionSQL, eventId: string, prefix: string) {
  const question = (n: number) => `${prefix}-question-${n}`;
  const slides = [
    ...SHOWCASE_OPENING_SLIDES.map((content) => ({ type: 'slide', content, seconds: 0, before: question(1) })),
    { type: 'pause', content: SHOWCASE_BREAK_SLIDE, seconds: 300, before: question(SHOWCASE_BREAK_BEFORE) },
    { type: 'slide', content: SHOWCASE_READY_SLIDE, seconds: 0, before: question(SHOWCASE_BREAK_BEFORE) },
    { type: 'slide', content: SHOWCASE_CLOSING_SLIDE, seconds: 0, before: null }
  ];

  for (const [i, slide] of slides.entries()) {
    await tx`
      INSERT INTO slides (id, event_id, number, type, content, seconds, before_question_id)
      VALUES (${`${prefix}-slide-${i + 1}`}, ${eventId}, ${i + 1}, ${slide.type}, ${slide.content}, ${slide.seconds},
        ${slide.before})
    `;
  }
}
