import { blankCountMismatch, fillInTheBlankPoints, translationProblem } from '@/fillInTheBlank';
import { api, download, type ApiResult, type Outcome } from '@/frontend/utils/api';
import { interleave } from '@/activeItems';
import {
  HEADERS,
  isSlideReference,
  parseDuration,
  parsePositive,
  parseSlideType,
  parseTrueFalse,
  parseType,
  type Column,
  type PastePlan,
  type SlideChanges
} from './questionsGrid';
import { createContext, useContext } from 'react';
import { proxy, type Snapshot } from 'valtio';

import { MAX_PAUSE_SECONDS, type QuestionType, type RunSlide, type SlideType } from '@/types';

export type { QuestionType };

// A slide among the questions (#25), as the table shows it.
export type Slide = RunSlide & { kind: 'slide' };

// The table's rows in order (#25): the questions by number, each slide before the question it sits before (its number
// read from the questions, so a move shows at once), the rest at the end; slides numbered in that order.
export function gridItems(
  questions: Snapshot<Record<string, Question>>,
  slides: Snapshot<Record<string, Slide>>
): (Snapshot<Question> | Snapshot<Slide>)[] {
  const sorted = Object.values(questions).sort((a, b) => a.number - b.number);
  const numberOf = new Map(sorted.map((question) => [question.id, question.number]));
  const placed = Object.values(slides)
    .map((slide) => ({
      ...slide,
      beforeQuestion: slide.beforeQuestionId ? (numberOf.get(slide.beforeQuestionId) ?? null) : null
    }))
    .sort((a, b) => (a.beforeQuestion ?? Infinity) - (b.beforeQuestion ?? Infinity) || a.number - b.number)
    .map((slide, index) => ({ ...slide, number: index + 1 }));

  return interleave(sorted, placed).map(({ question, slide }) => slide ?? question!);
}

export interface IQuestionTranslation {
  id?: string; // Optional for new translations
  languageCode: string;
  prompt: string;
  answer: string;
  clarification?: string | null; // Required for TF questions
}

export interface Question {
  // Slides have kind 'slide' (#25).
  kind?: undefined;
  id: string;
  number: number;
  type: QuestionType;
  maxPoints: number;
  seconds: number;
  // A TF question's answer, the same in every language (null for other types).
  trueFalseAnswer: boolean | null;
  translations: Record<string, IQuestionTranslation>; // key: language code, value: translation
  // The question freeze (#95): an answered question is read-only except its answer key, which can be corrected
  // until it's graded.
  answered: boolean;
  // A person graded any of its answers (#106), which locks the answer key too.
  graded: boolean;
  // How many teams answered it (#96).
  answerCount: number;
  // Who graded it: every answer has a grader; the graders in the order they started (null: unknown); the last time.
  fullyGraded: boolean;
  graders: (string | null)[];
  lastGradedAt: string | null;
}

export type GradingState = Pick<
  Question,
  'answered' | 'graded' | 'answerCount' | 'fullyGraded' | 'graders' | 'lastGradedAt'
>;

// Why questions can't be added, deleted or moved (#95): the run is in progress or paused, or teams have answered.
export interface Freeze {
  runInProgress: boolean;
  answerCount: number;
}

// Right above or below a slide (#102).
export type NextToSlide = { slideId: string; where: 'above' | 'below' };

export const isFrozen = (freeze: Freeze) => freeze.runInProgress || freeze.answerCount > 0;

// Which cells of a question can change (#95): content only while nobody answered; the answer key (the TF answer,
// or a Points or Fill in the blank answer) also once answered, until it's graded. A TF question's answer column is
// its clarification, which is content.
export function canEdit(question: Pick<Question, 'answered' | 'graded' | 'type'>, column: Column) {
  if (!question.answered) {
    return true;
  }

  const key = column === 'trueFalse' || (column === 'answer' && question.type !== 'TF');

  return key && !question.graded;
}

export interface QuestionsStore {
  initialized: boolean;
  eventId: string;
  eventName: string;
  languages: Record<string, string>; // key: language code, value: language name
  languageColors: Record<string, string>; // key: language code, value: its color (#8)
  questions: Record<string, Question>; // key: question id, value: question
  slides: Record<string, Slide>; // key: slide id
  // Whether questions can be added, deleted or moved (#95).
  freeze: Freeze;
  // The questions table's "Saved" indicator (#66): idle until the first change.
  saveState: 'idle' | 'saving' | 'saved' | 'failed';
}

// For a Fill in the blank question (#14): what's wrong with each written translation, by language code, and
// a note when the languages have different numbers of blanks. Translations with no prompt yet are skipped.
export function fillInTheBlankIssues(question: Snapshot<Question>) {
  const written = Object.values(question.translations).filter((t) => t.prompt.trim() !== '');
  const problems: Record<string, string> = {};

  if (question.type !== 'FB') {
    return { problems, mismatch: null, any: false };
  }

  for (const translation of written) {
    const problem = translationProblem(translation.prompt, translation.answer);

    if (problem) {
      problems[translation.languageCode] = problem;
    }
  }

  const mismatch = blankCountMismatch(
    written.map((t) => ({ lang: t.languageCode, prompt: t.prompt })).sort((a, b) => a.lang.localeCompare(b.lang))
  );

  return { problems, mismatch, any: mismatch !== null || Object.keys(problems).length > 0 };
}

export class QuestionsValt {
  store: QuestionsStore;
  // Translation creates in flight, by `${questionId}:${languageCode}`.
  private pendingCreates = new Map<string, Promise<Outcome>>();
  // Changes in flight, for saveState.
  private saving = 0;
  private saveFailed = false;

  constructor() {
    this.store = proxy<QuestionsStore>({
      initialized: false,
      eventId: '',
      eventName: '',
      languages: {},
      languageColors: {},
      questions: {},
      slides: {},
      freeze: { runInProgress: false, answerCount: 0 },
      saveState: 'idle'
    });
  }

  // api(), noticing when the server refuses a change because of the freeze (#95): teams answered or the run started
  // while this page was open, so it reloads which questions are frozen. Every change also drives saveState.
  private async api<T = unknown>(...args: Parameters<typeof api>): Promise<ApiResult<T>> {
    const change = (args[1]?.method ?? 'GET') !== 'GET';

    if (change) {
      this.saving++;
      this.store.saveState = 'saving';
    }

    const result = await api<T>(...args);

    if (!result.ok && result.status === 423) {
      void this.refreshFreeze();
    }

    if (change) {
      this.saving--;
      this.saveFailed ||= !result.ok;

      if (this.saving === 0) {
        this.store.saveState = this.saveFailed ? 'failed' : 'saved';
        this.saveFailed = false;
      }
    }

    return result;
  }

  // The questions in table order.
  sortedQuestions() {
    return Object.values(this.store.questions).sort((a, b) => a.number - b.number);
  }

  async init(eventId: string) {
    const result = await this.api(`/api/events/${eventId}/questions`);

    if (!result.ok) {
      return { ok: false, error: `Couldn’t load the questions. ${result.error}` } as const;
    }

    const response = result.data as {
      eventName: string;
      languages: { [code: string]: string };
      languageColors: { [code: string]: string };
      questions: Record<string, Question>;
      slides: RunSlide[];
      freeze: Freeze;
    };

    this.store.eventId = eventId;
    this.store.eventName = response.eventName;
    this.store.freeze = response.freeze;

    // Convert languages array to object
    this.store.languages = response.languages;
    this.store.languageColors = response.languageColors;
    this.store.questions = response.questions;
    this.setSlides(response.slides);

    // Ensure every question has a translation for each language
    for (const [, question] of Object.entries(this.store.questions)) {
      for (const languageCode of Object.keys(this.store.languages)) {
        // Check if translation exists for this language code
        if (!question.translations[languageCode]) {
          // Add placeholder translation without id
          question.translations[languageCode] = {
            languageCode,
            prompt: '',
            answer: '',
            clarification: null
          };
        }
      }
    }

    this.store.initialized = true;

    return { ok: true } as const;
  }

  private setSlides(slides: RunSlide[]) {
    this.store.slides = Object.fromEntries(slides.map((slide) => [slide.id, { ...slide, kind: 'slide' as const }]));
  }

  // The questions and slides in table order (#25).
  items() {
    return gridItems(this.store.questions, this.store.slides) as (Question | Slide)[];
  }

  // Reads again which questions are answered or graded and whether the list is frozen, and the slides (#25: the
  // server numbers them), keeping everything else.
  // With `numbers`, the questions' numbers too (after a move the server made).
  async refreshFreeze({ numbers = false } = {}) {
    const result = await api<{
      freeze: Freeze;
      questions: Record<string, GradingState & { number: number }>;
      slides: RunSlide[];
    }>(`/api/events/${this.store.eventId}/questions`);

    if (!result.ok) {
      return;
    }

    this.store.freeze = result.data.freeze;
    this.setSlides(result.data.slides);

    for (const [id, question] of Object.entries(result.data.questions)) {
      const inStore = this.store.questions[id];

      if (inStore) {
        inStore.answered = question.answered;
        inStore.graded = question.graded;
        inStore.answerCount = question.answerCount;
        inStore.fullyGraded = question.fullyGraded;
        inStore.graders = question.graders;
        inStore.lastGradedAt = question.lastGradedAt;

        if (numbers) {
          inStore.number = question.number;
        }
      }
    }
  }

  changeStoreTranslation(
    question: Question,
    translation: IQuestionTranslation,
    updates: Partial<Pick<IQuestionTranslation, 'answer' | 'prompt' | 'clarification'>>
  ) {
    const questionInStore = this.store.questions[question.id];

    if (!questionInStore) {
      return;
    }

    const translationInStore = questionInStore.translations[translation.languageCode];

    if (!translationInStore) {
      return;
    }

    if (updates.prompt !== undefined) {
      translationInStore.prompt = updates.prompt;

      // The server sets a Fill in the blank question's points from its blanks; show the same as it's typed.
      if (questionInStore.type === 'FB') {
        questionInStore.maxPoints = fillInTheBlankPoints(
          Object.values(questionInStore.translations).map((t) => t.prompt)
        );
      }
    }

    if (updates.answer !== undefined) {
      translationInStore.answer = updates.answer;
    }

    if (updates.clarification !== undefined) {
      translationInStore.clarification = updates.clarification;
    }
  }

  /**
   * Create a new question (without translations), at the end or right above or below another one (#102)
   */
  async addQuestion(
    type: QuestionType,
    maxPoints: number,
    seconds: number,
    position: { insertBefore?: number; insertAfter?: number; nextToSlide?: NextToSlide } = {}
  ): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
    const result = await this.api(`/api/events/${this.store.eventId}/questions`, {
      method: 'POST',
      json: { type, maxPoints, seconds, ...position }
    });

    if (result.ok) {
      const response = result.data as { question: Question };

      // The ones from its place on move down one, as on the server.
      for (const q of Object.values(this.store.questions)) {
        if (q.number >= response.question.number) {
          q.number += 1;
        }
      }

      // Create translations record with empty translations for each language (indexed by language code)
      const translations: Record<string, IQuestionTranslation> = {};
      for (const languageCode of Object.keys(this.store.languages)) {
        translations[languageCode] = {
          languageCode,
          prompt: '',
          answer: '',
          clarification: null
        };
      }

      const newQuestion: Question = {
        id: response.question.id,
        number: response.question.number,
        type: response.question.type,
        maxPoints: response.question.maxPoints,
        seconds: response.question.seconds,
        trueFalseAnswer: response.question.trueFalseAnswer,
        translations,
        answered: false,
        graded: false,
        answerCount: 0,
        fullyGraded: false,
        graders: [],
        lastGradedAt: null
      };

      // Add question to the record
      this.store.questions[newQuestion.id] = newQuestion;

      // Above a question it takes that question's slides (#25), and next to a slide some of them; the server says
      // where they are now.
      if (position.insertBefore !== undefined || position.nextToSlide) {
        await this.refreshFreeze();
      }

      return { ok: true, id: newQuestion.id };
    }

    return { ok: false, error: result.error };
  }

  /**
   * Update question metadata (number, type, maxPoints, seconds, and a TF question's answer)
   */
  async updateQuestion(
    question: Snapshot<Question>,
    updates: Partial<Pick<Question, 'number' | 'type' | 'maxPoints' | 'seconds'>> & { trueFalseAnswer?: boolean }
  ): Promise<Outcome> {
    const questionInStore = this.store.questions[question.id];

    if (!questionInStore) {
      return { ok: false, error: 'Question not found in store' };
    }

    const result = await this.api(`/api/questions/${question.id}`, { method: 'PATCH', json: updates });

    if (result.ok) {
      // If number changed, we need to reorder questions in the store
      if (updates.number !== undefined && updates.number !== question.number) {
        const oldNumber = question.number;
        const newNumber = updates.number;

        // Update all affected question numbers
        for (const q of Object.values(this.store.questions)) {
          if (q.id === question.id) {
            q.number = newNumber;
          } else if (newNumber < oldNumber) {
            // Moving earlier: increment questions between new and old positions
            if (q.number >= newNumber && q.number < oldNumber) {
              q.number += 1;
            }
          } else {
            // Moving later: decrement questions between old and new positions
            if (q.number > oldNumber && q.number <= newNumber) {
              q.number -= 1;
            }
          }
        }
      }

      questionInStore.type = updates.type ?? questionInStore.type;
      questionInStore.maxPoints = updates.maxPoints ?? questionInStore.maxPoints;
      questionInStore.seconds = updates.seconds ?? questionInStore.seconds;

      // As on the server: a question that becomes FB is worth its blanks (#63).
      if (questionInStore.type === 'FB') {
        questionInStore.maxPoints = fillInTheBlankPoints(
          Object.values(questionInStore.translations).map((t) => t.prompt)
        );
      }

      // As on the server: a question that becomes TF starts as False unless it had an answer before.
      if (updates.trueFalseAnswer !== undefined) {
        questionInStore.trueFalseAnswer = updates.trueFalseAnswer;
      } else if (questionInStore.type === 'TF' && questionInStore.trueFalseAnswer === null) {
        questionInStore.trueFalseAnswer = false;
      }

      return { ok: true };
    }

    return { ok: false, error: result.error };
  }

  /**
   * Delete a question
   */
  // Clears every judge's points and grader on the question (#96), so its answer key can be corrected again.
  async clearGrades(question: Snapshot<Question>): Promise<Outcome> {
    const result = await this.api(`/api/questions/${question.id}/grades`, { method: 'DELETE' });

    await this.refreshFreeze();

    return result.ok ? { ok: true } : { ok: false, error: result.error };
  }

  // Deletes the question's answers and grades (#96): it can be edited again.
  async clearAnswers(question: Snapshot<Question>): Promise<Outcome> {
    const result = await this.api(`/api/questions/${question.id}/answers`, { method: 'DELETE' });

    await this.refreshFreeze();

    return result.ok ? { ok: true } : { ok: false, error: result.error };
  }

  async deleteQuestion(question: Snapshot<Question>): Promise<Outcome> {
    const result = await this.api(`/api/questions/${question.id}`, { method: 'DELETE' });

    if (result.ok) {
      // Its slides go before the next question (#25), as on the server.
      const next = Object.values(this.store.questions).find((q) => q.number === question.number + 1);

      for (const slide of Object.values(this.store.slides)) {
        if (slide.beforeQuestionId === question.id) {
          slide.beforeQuestionId = next?.id ?? null;
        }
      }

      // Remove from the questions record
      delete this.store.questions[question.id];

      // Shift down the question numbers for all questions after the deleted one
      for (const q of Object.values(this.store.questions)) {
        if (q.number > question.number) {
          q.number -= 1;
        }
      }

      return { ok: true };
    }

    return { ok: false, error: result.error };
  }

  /**
   * Update or create a translation for a question
   * If the translation has an id, update it. Otherwise, create it.
   */
  async upsertTranslation(
    question: Snapshot<Question>,
    translation: IQuestionTranslation,
    updates?: Partial<Pick<IQuestionTranslation, 'answer' | 'prompt' | 'clarification'>>
  ): Promise<Outcome> {
    const key = `${question.id}:${translation.languageCode}`;

    // An edit made while the translation is still being created waits for it, then updates it.
    await this.pendingCreates.get(key);

    // The id comes from the store: the caller's snapshot can predate the create that set it.
    const id = this.store.questions[question.id]?.translations[translation.languageCode]?.id;

    if (id) {
      return await this.updateTranslation(question, { ...translation, id }, updates);
    }

    const create = this.addTranslation(question, translation);
    this.pendingCreates.set(key, create);

    try {
      return await create;
    } finally {
      this.pendingCreates.delete(key);
    }
  }

  /**
   * Add a translation to a question
   */
  async addTranslation(question: Snapshot<Question>, translation: Snapshot<IQuestionTranslation>): Promise<Outcome> {
    const questionInStore = this.store.questions[question.id];

    if (!questionInStore) {
      return { ok: false, error: 'Question not found in store' };
    }

    const translationInStore = questionInStore.translations[translation.languageCode];

    if (!translationInStore) {
      return { ok: false, error: 'Translation not found in store' };
    }

    const result = await this.api(`/api/questions/${question.id}/translations`, {
      method: 'POST',
      json: {
        languageCode: translationInStore.languageCode,
        prompt: translationInStore.prompt,
        answer: translationInStore.answer,
        clarification: translationInStore.clarification
      }
    });

    if (result.ok) {
      const response = result.data as { translation: IQuestionTranslation };

      translationInStore.id = response.translation.id;

      return { ok: true };
    }

    return { ok: false, error: result.error };
  }

  /**
   * Update a question translation
   */
  async updateTranslation(
    question: Snapshot<Question>,
    translation: Snapshot<IQuestionTranslation>,
    updates?: Partial<Pick<IQuestionTranslation, 'answer' | 'prompt' | 'clarification'>>
  ): Promise<Outcome> {
    const questionInStore = this.store.questions[question.id];

    if (!questionInStore) {
      return { ok: false, error: 'Question not found in store' };
    }

    if (!translation.id) {
      return { ok: false, error: 'Translation must have an id to be updated' };
    }

    const translationInStore = questionInStore.translations[translation.languageCode];

    if (!translationInStore) {
      return { ok: false, error: 'Translation not found in store' };
    }

    const result = await this.api(`/api/questions/translations/${translation.id}`, {
      method: 'PATCH',
      json: { languageCode: translation.languageCode, ...updates }
    });

    if (result.ok) {
      return { ok: true };
    }

    return { ok: false, error: result.error };
  }

  // Saves one cell of the questions table (#66), checking the typed value first. An unchanged value saves nothing.
  async saveCell(questionId: string, column: Column, language: string, text: string): Promise<Outcome> {
    const question = this.store.questions[questionId];
    const value = text.trim();

    if (!question) {
      return { ok: true };
    }

    if (column === 'number') {
      const count = Object.keys(this.store.questions).length;

      if (isSlideReference(value)) {
        return await this.moveToSlide({ kind: 'question', id: question.id }, value);
      }

      const number = Number(value);

      if (!Number.isInteger(number) || number < 1 || number > count) {
        return {
          ok: false,
          error: `Type a question number from 1 to ${count}, or s and a slide number (s3) to take that slide’s place.`
        };
      }

      return number === question.number ? { ok: true } : await this.updateQuestion(question, { number });
    }

    if (column === 'type') {
      const type = parseType(value);

      if (!type) {
        return { ok: false, error: `“${value}” isn’t a question type. Use Points, True/False or Fill in the blank.` };
      }

      return type === question.type ? { ok: true } : await this.updateQuestion(question, { type });
    }

    if (column === 'maxPoints' || column === 'seconds') {
      const number = parsePositive(value);

      if (number === null) {
        return { ok: false, error: `${HEADERS[column]} must be a positive number.` };
      }

      return number === question[column] ? { ok: true } : await this.updateQuestion(question, { [column]: number });
    }

    if (column === 'trueFalse') {
      const trueFalseAnswer = parseTrueFalse(value);

      if (trueFalseAnswer === null) {
        return { ok: false, error: 'The answer must be True or False.' };
      }

      return trueFalseAnswer === question.trueFalseAnswer
        ? { ok: true }
        : await this.updateQuestion(question, { trueFalseAnswer });
    }

    const translation = question.translations[language];

    if (!translation || column === 'language') {
      return { ok: true };
    }

    const field = column === 'answer' && question.type === 'TF' ? 'clarification' : column;

    if ((translation[field] ?? '') === value) {
      return { ok: true };
    }

    this.changeStoreTranslation(question, translation, { [field]: value });

    return await this.upsertTranslation(question, translation, { [field]: value });
  }

  // Adds a slide (#25) before question `beforeQuestion`, or at the end. Returns its id.
  async addSlide(
    type: SlideType,
    content: string,
    seconds = 0,
    beforeQuestion: number | null = null,
    // Ahead of the slides already before that question, or right above or below a slide (#102).
    placement: { first?: boolean; nextToSlide?: NextToSlide } = {}
  ): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
    const result = await this.api<{ slideId: string }>(`/api/events/${this.store.eventId}/slides`, {
      method: 'POST',
      json: { type, content, seconds, beforeQuestion, ...placement }
    });

    if (!result.ok) {
      return result;
    }

    await this.refreshFreeze();

    return { ok: true, id: result.data.slideId };
  }

  async updateSlide(
    slide: Snapshot<Slide>,
    changes: SlideChanges & { beforeQuestion?: number | null }
  ): Promise<Outcome> {
    const inStore = this.store.slides[slide.id];

    if (inStore) {
      Object.assign(inStore, { ...changes, beforeQuestion: undefined });
    }

    const result = await this.api(`/api/slides/${slide.id}`, { method: 'PATCH', json: changes });

    // The server places and numbers it.
    await this.refreshFreeze();

    return result.ok ? { ok: true } : { ok: false, error: result.error };
  }

  // Moves a question or slide into the place of slide "s3" (typed in its #): where that slide was, that slide moving
  // over one toward where it came from. The server renumbers; the questions' numbers and the slides are read again.
  async moveToSlide(item: { kind: 'question' | 'slide'; id: string }, reference: string): Promise<Outcome> {
    const slides = this.items().filter((row): row is Slide => row.kind === 'slide');
    const number = Number(reference.trim().slice(1).trim());
    const target = slides.find((slide) => slide.number === number);

    if (!target) {
      return {
        ok: false,
        error:
          slides.length === 0
            ? 'There are no slides to move to.'
            : `There’s no slide ${number}. Type s and a slide number from 1 to ${slides.length}.`
      };
    }

    if (target.id === item.id) {
      return { ok: true };
    }

    const result = await this.api(`/api/${item.kind === 'slide' ? 'slides' : 'questions'}/${item.id}`, {
      method: 'PATCH',
      json: { toSlide: target.id }
    });

    await this.refreshFreeze({ numbers: true });

    return result.ok ? { ok: true } : { ok: false, error: result.error };
  }

  async deleteSlide(slide: Snapshot<Slide>): Promise<Outcome> {
    const result = await this.api(`/api/slides/${slide.id}`, { method: 'DELETE' });

    if (result.ok) {
      delete this.store.slides[slide.id];
      await this.refreshFreeze();
    }

    return result.ok ? { ok: true } : { ok: false, error: result.error };
  }

  // Saves one cell of a slide's row (#25): # moves it before that question number (one past the last: the end),
  // Type switches Slide and Pause, Seconds is a pause slide's countdown (m:ss), Prompt its text.
  async saveSlideCell(slideId: string, column: Column, text: string): Promise<Outcome> {
    const slide = this.store.slides[slideId];
    const value = text.trim();

    if (!slide) {
      return { ok: true };
    }

    if (column === 'number') {
      const count = Object.keys(this.store.questions).length;

      if (isSlideReference(value)) {
        return await this.moveToSlide({ kind: 'slide', id: slide.id }, value);
      }

      const number = Number(value);

      if (!Number.isInteger(number) || number < 1 || number > count + 1) {
        return {
          ok: false,
          error:
            `Type the number of the question the slide comes before, from 1 to ${count + 1} (${count + 1}: the end), ` +
            'or s and a slide number (s3) to take that slide’s place.'
        };
      }

      return await this.updateSlide(slide, { beforeQuestion: number > count ? null : number });
    }

    if (column === 'type') {
      const type = parseSlideType(value);

      if (!type) {
        return {
          ok: false,
          error: parseType(value)
            ? 'A slide can’t become a question. Add a question instead.'
            : `“${value}” isn’t a slide type. Use Slide or Pause.`
        };
      }

      return type === slide.type ? { ok: true } : await this.updateSlide(slide, { type });
    }

    if (column === 'seconds') {
      const seconds = parseDuration(value);

      if (seconds === null || seconds > MAX_PAUSE_SECONDS) {
        return { ok: false, error: 'The countdown is minutes and seconds (like 5:00), up to 99:59.' };
      }

      return seconds === slide.seconds ? { ok: true } : await this.updateSlide(slide, { seconds });
    }

    if (column === 'prompt') {
      if (!value) {
        return { ok: false, error: 'A slide needs some text. To remove it, delete the slide.' };
      }

      return value === slide.content ? { ok: true } : await this.updateSlide(slide, { content: value });
    }

    return { ok: true };
  }

  // Saves a block pasted into the questions table (#66): new questions first, at the end and in order, then
  // each question's changes, a few questions at a time.
  async applyPaste(plan: PastePlan): Promise<Outcome> {
    const sorted = this.items();
    const ids = new Map(sorted.map((item, index) => [index, item.id]));
    const errors: string[] = [];
    const questionCount = Object.keys(this.store.questions).length;
    const newQuestions = plan.questions.filter((e) => e.index >= sorted.length);

    for (const entry of newQuestions) {
      const { type = 'P', maxPoints = 1, seconds = 30 } = entry.changes;
      const result = await this.addQuestion(type, maxPoints, seconds);

      if (!result.ok) {
        return { ok: false, error: result.error };
      }

      ids.set(entry.index, result.id);
    }

    // New slides (#25) go before the first new question pasted after them, or at the end.
    for (const entry of plan.slides.filter((e) => e.index >= sorted.length)) {
      const after = newQuestions.findIndex((q) => q.index > entry.index);
      const result = await this.addSlide(
        entry.changes.type ?? 'slide',
        entry.changes.content ?? '',
        entry.changes.seconds ?? 0,
        after === -1 ? null : questionCount + after + 1
      );

      if (!result.ok) {
        return { ok: false, error: result.error };
      }
    }

    for (const entry of plan.slides.filter((e) => e.index < sorted.length)) {
      const slide = this.store.slides[ids.get(entry.index) ?? ''];

      if (slide) {
        const result = await this.updateSlide(slide, entry.changes);

        if (!result.ok) {
          errors.push(result.error);
        }
      }
    }

    const tasks = plan.questions.map((entry) => async () => {
      const question = this.store.questions[ids.get(entry.index) ?? ''];

      if (!question) {
        return;
      }

      const changes = { ...entry.changes };

      if (entry.index >= sorted.length) {
        delete changes.type;
        delete changes.maxPoints;
        delete changes.seconds;
      }

      if (Object.keys(changes).length > 0) {
        const result = await this.updateQuestion(question, changes);

        if (!result.ok) {
          errors.push(result.error);
          return;
        }
      }

      for (const [language, updates] of Object.entries(entry.translations)) {
        const translation = question.translations[language];

        if (translation) {
          this.changeStoreTranslation(question, translation, updates);

          const result = await this.upsertTranslation(question, translation, updates);

          if (!result.ok) {
            errors.push(result.error);
          }
        }
      }
    });

    const workers = Array.from({ length: Math.min(4, tasks.length) }, async () => {
      while (tasks.length > 0) {
        await tasks.shift()?.();
      }
    });

    await Promise.all(workers);

    return errors.length === 0
      ? { ok: true }
      : { ok: false, error: `${errors.length} of the pasted changes weren’t saved. ${errors[0]}` };
  }

  // Downloads the event file with the event's languages and questions.
  exportQuestions(): Promise<Outcome> {
    return download(
      `/api/events/${this.store.eventId}/export?sections=languages,questions`,
      'Couldn’t export the questions.',
      'event.csv'
    );
  }
}

export const QuestionsValtContext = createContext<QuestionsValt>(new QuestionsValt());
export const useQuestionsValt = () => useContext(QuestionsValtContext);
