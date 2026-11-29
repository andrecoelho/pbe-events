import { blankCountMismatch, fillInTheBlankPoints, translationProblem } from '@/fillInTheBlank';
import { api, NO_CONNECTION, type ApiResult, type Outcome } from '@/frontend/utils/api';
import { HEADERS, parsePositive, parseTrueFalse, parseType, type Column, type PastePlan } from './questionsGrid';
import { createContext, useContext } from 'react';
import { proxy, type Snapshot } from 'valtio';

import type { QuestionType } from '@/types';

export type { QuestionType };

export interface IQuestionTranslation {
  id?: string; // Optional for new translations
  languageCode: string;
  prompt: string;
  answer: string;
  clarification?: string | null; // Required for TF questions
}

export interface Question {
  id: string;
  number: number;
  type: QuestionType;
  maxPoints: number;
  seconds: number;
  // A TF question's answer, the same in every language (null for other types).
  trueFalseAnswer: boolean | null;
  translations: Record<string, IQuestionTranslation>; // key: language code, value: translation
}

export interface QuestionsStore {
  initialized: boolean;
  eventId: string;
  eventName: string;
  languages: Record<string, string>; // key: language code, value: language name
  questions: Record<string, Question>; // key: question id, value: question
  selectedQuestion: Question | null;
  // The event's run is in progress or paused, so the server refuses every change (#12).
  locked: boolean;
  // The questions table's "Saved" indicator (#66): idle until the first change.
  saveState: 'idle' | 'saving' | 'saved' | 'failed';
}

export interface ImportOptions {
  teamLanguage?: string;
  deleteAnswers?: boolean;
}

export interface ImportConflict {
  error: string;
  missingLanguages: { code: string; name: string; teamCount: number }[];
  answerCount: number;
  fileLanguages: { code: string; name: string }[];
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

export type ImportResult = { ok: true; warnings: string[] } | { ok: false; error?: string; conflict?: ImportConflict };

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
      questions: {},
      selectedQuestion: null,
      locked: false,
      saveState: 'idle'
    });
  }

  // api(), noticing when the server says the questions are locked: a run started while this page was open (#12).
  // Every change also drives saveState.
  private async api<T = unknown>(...args: Parameters<typeof api>): Promise<ApiResult<T>> {
    const change = (args[1]?.method ?? 'GET') !== 'GET';

    if (change) {
      this.saving++;
      this.store.saveState = 'saving';
    }

    const result = await api<T>(...args);

    if (!result.ok && result.status === 423) {
      this.store.locked = true;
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
      questions: Record<string, Question>;
      questionsLocked: boolean;
    };

    this.store.eventId = eventId;
    this.store.eventName = response.eventName;
    this.store.locked = response.questionsLocked;

    // Convert languages array to object
    this.store.languages = response.languages;
    this.store.questions = response.questions;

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

    // Select first question if available (sorted by number)
    const sortedQuestions = Object.values(this.store.questions).sort((a, b) => a.number - b.number);

    if (sortedQuestions.length > 0) {
      const firstQuestion = sortedQuestions[0];

      if (firstQuestion) {
        this.store.selectedQuestion = firstQuestion;
      }
    }

    return { ok: true } as const;
  }

  setSelectedQuestion(questionNumber: number | null) {
    if (questionNumber === null) {
      this.store.selectedQuestion = null;
      return;
    }

    // Find question by number
    const question = Object.values(this.store.questions).find((q) => q.number === questionNumber);
    this.store.selectedQuestion = question ?? null;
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
   * Create a new question (without translations)
   */
  async addQuestion(
    type: QuestionType,
    maxPoints: number,
    seconds: number
  ): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
    const result = await this.api(`/api/events/${this.store.eventId}/questions`, {
      method: 'POST',
      json: { type, maxPoints, seconds }
    });

    if (result.ok) {
      const response = result.data as { question: Question };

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
        translations
      };

      // Add question to the record
      this.store.questions[newQuestion.id] = newQuestion;

      // Select the newly added question
      this.store.selectedQuestion = newQuestion;

      return { ok: true, id: newQuestion.id };
    }

    return { ok: false, error: result.error };
  }

  /**
   * Insert a new question before a specific question number
   */
  async insertQuestionBefore(
    beforeNumber: number,
    type: QuestionType,
    maxPoints: number,
    seconds: number
  ): Promise<Outcome> {
    const result = await this.api(`/api/events/${this.store.eventId}/questions`, {
      method: 'POST',
      json: { type, maxPoints, seconds, insertBefore: beforeNumber }
    });

    if (result.ok) {
      const response = result.data as { question: Question };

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

      // Update question numbers for all questions >= beforeNumber
      for (const q of Object.values(this.store.questions)) {
        if (q.number >= beforeNumber) {
          q.number += 1;
        }
      }

      // Create the new question
      const newQuestion: Question = {
        ...response.question,
        translations
      };

      // Add to questions record
      this.store.questions[newQuestion.id] = newQuestion;

      // Select the newly inserted question
      this.store.selectedQuestion = newQuestion;

      return { ok: true };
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
  async deleteQuestion(question: Snapshot<Question>): Promise<Outcome> {
    const result = await this.api(`/api/questions/${question.id}`, { method: 'DELETE' });

    if (result.ok) {
      // Get sorted questions before deletion to find adjacent questions
      const sortedQuestions = Object.values(this.store.questions).sort((a, b) => a.number - b.number);
      const deletedIndex = sortedQuestions.findIndex((q) => q.id === question.id);

      // Remove from the questions record
      delete this.store.questions[question.id];

      // Shift down the question numbers for all questions after the deleted one
      for (const q of Object.values(this.store.questions)) {
        if (q.number > question.number) {
          q.number -= 1;
        }
      }

      // Select a different question if the deleted one was selected
      if (this.store.selectedQuestion?.id === question.id) {
        const remainingQuestions = Object.values(this.store.questions).sort((a, b) => a.number - b.number);
        if (remainingQuestions.length > 0) {
          // Try to select the next question (at the same index), or the previous one if it was the last
          const nextQuestion = remainingQuestions[deletedIndex] || remainingQuestions[deletedIndex - 1];
          this.store.selectedQuestion = nextQuestion ?? null;
        } else {
          this.store.selectedQuestion = null;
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
      const number = Number(value);

      if (!Number.isInteger(number) || number < 1 || number > count) {
        return { ok: false, error: `The question number must be a whole number from 1 to ${count}.` };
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

  // Saves a block pasted into the questions table (#66): new questions first, at the end and in order, then
  // each question's changes, a few questions at a time.
  async applyPaste(plan: PastePlan): Promise<Outcome> {
    const sorted = this.sortedQuestions();
    const ids = new Map(sorted.map((question, index) => [index, question.id]));
    const errors: string[] = [];

    for (const entry of plan.questions.filter((e) => e.index >= sorted.length)) {
      const { type = 'P', maxPoints = 1, seconds = 30 } = entry.changes;
      const result = await this.addQuestion(type, maxPoints, seconds);

      if (!result.ok) {
        return { ok: false, error: result.error };
      }

      ids.set(entry.index, result.id);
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

  /**
   * Import questions from a YAML file. A 409 comes back as `conflict`: the import needs the
   * user to choose a language for some teams and/or agree to erase recorded answers, then retry
   * with those options.
   */
  async importQuestions(file: File, options: ImportOptions = {}): Promise<ImportResult> {
    const formData = new FormData();
    formData.append('file', file);

    if (options.teamLanguage) {
      formData.append('teamLanguage', options.teamLanguage);
    }

    if (options.deleteAnswers) {
      formData.append('deleteAnswers', 'true');
    }

    const result = await this.api(`/api/events/${this.store.eventId}/questions/import`, {
      method: 'POST',
      body: formData
    });

    if (result.ok) {
      // Reload questions after successful import
      await this.init(this.store.eventId);
      return { ok: true, warnings: (result.data as { warnings?: string[] }).warnings ?? [] };
    }

    if (result.status === 409) {
      return { ok: false, conflict: result.body as ImportConflict };
    }

    return { ok: false, error: result.error };
  }

  /**
   * Export questions to a YAML file
   */
  async exportQuestions(): Promise<Outcome> {
    // A file download, so this reads the response itself rather than through api().
    let response: Response;

    try {
      response = await fetch(`/api/events/${this.store.eventId}/questions/export`);
    } catch {
      return { ok: false, error: NO_CONNECTION };
    }

    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: string } | null;

      return { ok: false, error: `Couldn’t export the questions. ${body?.error ?? `Error ${response.status}.`}` };
    }

    const blob = await response.blob();
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;

    // Get filename from Content-Disposition header or use default
    const filenameMatch = response.headers.get('Content-Disposition')?.match(/filename="(.+)"/);

    a.download = filenameMatch?.[1] ?? 'questions-export.yaml';
    document.body.appendChild(a);
    a.click();
    window.URL.revokeObjectURL(url);
    document.body.removeChild(a);

    return { ok: true };
  }
}

export const QuestionsValtContext = createContext<QuestionsValt>(new QuestionsValt());
export const useQuestionsValt = () => useContext(QuestionsValtContext);
