import { eventRole, json, type EventRoleAdds } from '@/server/http/middleware';
import { badRequest, locked, middleware, notFound, route } from '@/server/http/route';
import { clearQuestionAnswers, clearQuestionGrades } from '@/server/services/answers';
import { logAdminAction } from '@/server/services/audit';
import { listLanguages } from '@/server/services/languages';
import { MANAGER_ROLES } from '@/server/services/permissions';
import {
  answerState,
  answerStates,
  NOT_ANSWERED,
  editRefusal,
  structureLock,
  structureRefusal,
  type EditKind
} from '@/server/services/questionFreeze';
import {
  addTranslation,
  createQuestion,
  deleteQuestion,
  deleteTranslation,
  getQuestion,
  getTranslationWithQuestion,
  listQuestionsForEditor,
  updateQuestion,
  updateTranslation,
  type Question
} from '@/server/services/questions';
import { listSlides, moveToSlide } from '@/server/services/slides';
import type { Routes } from '@/server/types';
import type { WebSocketServer } from '@/server/webSocket';
import { z } from 'zod';

const TYPES = ['P', 'TF', 'FB'] as const;
const invalidType = 'Invalid type. Must be P, TF, or FB';
const missingFields = 'Missing or invalid fields: type, maxPoints, and seconds are required';
const positive = (message: string) => z.number({ error: message }).positive(message);

export const NextToSlide = z.object(
  { slideId: z.string(), where: z.enum(['above', 'below']) },
  { error: 'nextToSlide needs a slideId and where (above or below)' }
);
const NewQuestion = z
  .object({
    type: z.string({ error: missingFields }).pipe(z.enum(TYPES, { error: invalidType })),
    maxPoints: z.number({ error: missingFields }).positive('maxPoints and seconds must be positive numbers'),
    seconds: z.number({ error: missingFields }).positive('maxPoints and seconds must be positive numbers'),
    // In between (#102): right above or right below that question.
    insertBefore: positive('insertBefore must be a positive number').optional(),
    insertAfter: positive('insertAfter must be a positive number').optional(),
    // Or right above or below a slide.
    nextToSlide: NextToSlide.optional()
  })
  .refine(
    (body) => [body.insertBefore, body.insertAfter, body.nextToSlide].filter((v) => v !== undefined).length <= 1,
    { error: 'Give one of insertBefore, insertAfter or nextToSlide' }
  );
const QuestionChange = z.object({
  number: positive('number must be a positive number').optional(),
  type: z.enum(TYPES, { error: invalidType }).optional(),
  maxPoints: positive('maxPoints must be a positive number').optional(),
  seconds: positive('seconds must be a positive number').optional(),
  trueFalseAnswer: z.boolean({ error: 'trueFalseAnswer must be true or false' }).optional(),
  // Into the place of a slide (typing "s3" in its #), instead of number.
  toSlide: z.string({ error: 'toSlide must be a slide id' }).optional()
});
const missingTranslation = 'Missing required fields: languageCode, prompt, and answer';
const NewTranslation = z.object({
  languageCode: z.string({ error: missingTranslation }),
  prompt: z.string({ error: missingTranslation }).trim(),
  answer: z.string({ error: missingTranslation }).trim(),
  // The questions page sends null for "no clarification".
  clarification: z.string().trim().nullish()
});
const TranslationChange = z.object({
  prompt: z.string({ error: 'prompt must be a string' }).trim().optional(),
  answer: z.string({ error: 'answer must be a string' }).trim().optional(),
  // null clears it; leaving it out keeps it.
  clarification: z.string().trim().nullish()
});

// A TF question's answer is on the question (trueFalseAnswer), the same in every language (#9).
function checkNoTrueFalseAnswer(type: string, answer: string | undefined) {
  if (type === 'TF' && answer) {
    throw badRequest('A True/False question has one answer for every language: set trueFalseAnswer on the question.');
  }
}

const managers = () => eventRole(...MANAGER_ROLES);

// The question freeze (#95, services/questionFreeze.ts): 423 with the reason and `frozen: true`.
async function checkEditable(question: { id: string; number: number }, kinds: EditKind[]) {
  const refusal = kinds.length > 0 ? editRefusal(question.number, await answerState(question.id), kinds) : null;

  if (refusal) {
    throw locked(refusal, { frozen: true });
  }
}

async function checkStructure(eventId: string) {
  const refusal = structureRefusal(await structureLock(eventId));

  if (refusal) {
    throw locked(refusal, { frozen: true });
  }
}

const differs = <T>(value: T | undefined, current: T) => value !== undefined && value !== current;

// Loads the question in :questionId (404 if missing), then checks the user manages its event.
const questionManagers = () =>
  middleware<EventRoleAdds & { question: Question }>(async (ctx, next) => {
    const question = await getQuestion(ctx.params.questionId ?? '');

    if (!question) {
      throw notFound('Question not found');
    }

    Object.assign(ctx, { question });

    return eventRole(...MANAGER_ROLES, { eventId: () => question.event_id })(ctx, next);
  });

// The same for the translation in :translationId.
type TranslationWithQuestion = NonNullable<Awaited<ReturnType<typeof getTranslationWithQuestion>>>;

const translationManagers = () =>
  middleware<EventRoleAdds & { translation: TranslationWithQuestion }>(async (ctx, next) => {
    const translation = await getTranslationWithQuestion(ctx.params.translationId ?? '');

    if (!translation) {
      throw notFound('Question translation not found');
    }

    Object.assign(ctx, { translation });

    return eventRole(...MANAGER_ROLES, { eventId: () => translation.event_id })(ctx, next);
  });

// Every change tells the live run (#95): screens showing the question rebuild it, and the Run and Grade pages
// refresh it.
export function createQuestionsRoutes(wsServer: WebSocketServer): Routes {
  return {
    '/api/events/:eventId/questions': {
      GET: route(managers(), async ({ event }) => {
        const [languages, questions, states, freeze, slides] = await Promise.all([
          listLanguages(event.id),
          listQuestionsForEditor(event.id),
          answerStates(event.id),
          structureLock(event.id),
          listSlides(event.id)
        ]);

        for (const [id, question] of Object.entries(questions)) {
          Object.assign(question, states[id] ?? NOT_ANSWERED);
        }

        return {
          eventName: event.name,
          // Whether questions can be added, deleted or moved, and why not.
          freeze,
          languages: Object.fromEntries(languages.map((language) => [language.code, language.name])),
          // Each language's color (#8), by code.
          languageColors: Object.fromEntries(languages.map((language) => [language.code, language.color])),
          questions,
          // Slides among the questions (#25).
          slides
        };
      }),

      POST: route(managers(), json(NewQuestion), async ({ event, body }) => {
        await checkStructure(event.id);

        const question = await createQuestion(event.id, body);

        if (!question) {
          throw badRequest(
            body.nextToSlide ? 'There’s no such slide' : `There's no question ${body.insertBefore ?? body.insertAfter}`
          );
        }

        wsServer.questionChanged(event.id, question.id);

        return { question };
      })
    },

    '/api/questions/:questionId': {
      PATCH: route(questionManagers(), json(QuestionChange), async ({ question, body }) => {
        if (body.toSlide !== undefined) {
          if (Object.keys(body).length > 1) {
            throw badRequest('Send toSlide on its own');
          }

          await checkStructure(question.event_id);

          if (!(await moveToSlide(question.event_id, { kind: 'question', id: question.id }, body.toSlide))) {
            throw badRequest('There’s no such slide');
          }

          wsServer.questionChanged(question.event_id, question.id);

          return {};
        }

        if (differs(body.number, question.number)) {
          await checkStructure(question.event_id);
        }

        const content =
          differs(body.type, question.type) ||
          differs(body.maxPoints, question.max_points) ||
          differs(body.seconds, question.seconds);
        const key = differs(body.trueFalseAnswer, question.true_false_answer);

        await checkEditable(question, [...(content ? (['content'] as const) : []), ...(key ? (['key'] as const) : [])]);
        await updateQuestion(question, body);

        wsServer.questionChanged(question.event_id, question.id);

        return {};
      }),

      DELETE: route(questionManagers(), async ({ question }) => {
        await checkStructure(question.event_id);
        await deleteQuestion(question);

        wsServer.questionChanged(question.event_id, question.id);

        return {};
      })
    },

    // Clears the question's grades (#96): judges' points and graders go, answers and automatic points stay, so its
    // key can be corrected (#95) and judges grade it again.
    '/api/questions/:questionId/grades': {
      DELETE: route(questionManagers(), async ({ question, event, user }) => {
        const answers = (await clearQuestionGrades(question.event_id, question.id)) ?? 0;

        await logAdminAction({
          user,
          action: 'question.clear_grades',
          event,
          details: { questionId: question.id, questionNumber: question.number, answers }
        });
        wsServer.questionChanged(question.event_id, question.id);

        return { cleared: answers };
      })
    },

    // Deletes the question's answers and their grades (#96), so it can be edited (#95) and answered again. Team
    // screens showing it drop their saved answer.
    '/api/questions/:questionId/answers': {
      DELETE: route(questionManagers(), async ({ question, event, user }) => {
        const answers = (await clearQuestionAnswers(question.event_id, question.id)) ?? 0;

        await logAdminAction({
          user,
          action: 'question.clear_answers',
          event,
          details: { questionId: question.id, questionNumber: question.number, answers }
        });
        wsServer.questionChanged(question.event_id, question.id);

        return { cleared: answers };
      })
    },

    '/api/questions/:questionId/translations': {
      POST: route(questionManagers(), json(NewTranslation), async ({ question, body }) => {
        const language = (await listLanguages(question.event_id)).find((l) => l.code === body.languageCode);

        if (!language) {
          throw badRequest(`Invalid language code "${body.languageCode}" for this event`);
        }

        checkNoTrueFalseAnswer(question.type, body.answer);
        await checkEditable(question, ['content']);

        const id = await addTranslation({ questionId: question.id, languageId: language.id, ...body });

        wsServer.questionChanged(question.event_id, question.id);

        return { translation: { id, ...body } };
      })
    },

    '/api/questions/translations/:translationId': {
      PATCH: route(translationManagers(), json(TranslationChange), async ({ translation, body }) => {
        checkNoTrueFalseAnswer(translation.type, body.answer);

        const content =
          differs(body.prompt, translation.prompt) ||
          (body.clarification !== undefined && (body.clarification ?? null) !== translation.clarification);
        const key = differs(body.answer, translation.answer);

        await checkEditable({ id: translation.question_id, number: translation.number }, [
          ...(content ? (['content'] as const) : []),
          ...(key ? (['key'] as const) : [])
        ]);

        await updateTranslation({
          ...translation,
          prompt: body.prompt ?? translation.prompt,
          answer: body.answer ?? translation.answer,
          clarification: body.clarification === undefined ? translation.clarification : body.clarification
        });

        wsServer.questionChanged(translation.event_id, translation.question_id);

        return {};
      }),

      DELETE: route(translationManagers(), async ({ translation }) => {
        await checkEditable({ id: translation.question_id, number: translation.number }, ['content']);
        await deleteTranslation(translation);

        wsServer.questionChanged(translation.event_id, translation.question_id);

        return {};
      })
    }
  };
}
