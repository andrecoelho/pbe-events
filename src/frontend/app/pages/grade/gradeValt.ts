import { api } from '@/frontend/utils/api';
import {
  NOT_CONNECTED,
  WebSocketManager,
  type MessageResult,
  type WebSocketStatus
} from '@/frontend/components/WebSocketManager';
import { answersInPart } from '@/grading';
import type { ActiveItem, Grader, JudgeClientMessage, RunQuestion, ServerMessage } from '@/types';
import { proxy } from 'valtio';

export type Question = RunQuestion;

interface GradeStore {
  initialized: boolean;
  eventId: string;
  eventName: string;
  // Owners and admins (#96).
  canClearGrades: boolean;
  connectionState: WebSocketStatus;
  runStatus: 'not_started' | 'in_progress' | 'paused' | 'completed';
  activeItem: ActiveItem | null;
  questions: Question[];
  selectedQuestion?: Question;
}

const NO_ANSWER: MessageResult = { ok: false, error: 'That team has no answer to grade.' };

export class GradeValt {
  private ws: WebSocketManager<JudgeClientMessage> | null = null;
  public store: GradeStore;

  constructor() {
    this.store = proxy({
      initialized: false,
      eventId: '',
      eventName: '',
      canClearGrades: false,
      connectionState: 'init',
      runStatus: 'not_started',
      activeItem: null,
      languages: {},
      questions: []
    });
  }

  init = async (eventId: string) => {
    this.store.eventId = eventId;

    // Fetch questions and answers from the API
    const result = await api<{ eventName?: string; canClearGrades?: boolean; questions: Question[] }>(
      `/api/events/${eventId}/answers`
    );

    if (!result.ok) {
      return { ok: false, error: `Couldn’t load the answers to grade. ${result.error}` } as const;
    }

    const data = result.data;

    if (data.eventName) {
      this.store.eventName = data.eventName;
    }

    this.store.canClearGrades = data.canClearGrades === true;

    if (data.questions) {
      this.store.questions = data.questions;
      this.store.selectedQuestion = data.questions.length > 0 ? data.questions[0] : undefined;
    }

    this.store.initialized = true;

    if (this.store.questions.length > 0) {
      this.connect();
    }

    return { ok: true } as const;
  };

  connect = () => {
    if (this.ws) {
      this.ws.connect();
    } else {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = new URL('/event-run/ws', `${protocol}//${window.location.host}`);

      wsUrl.search = new URLSearchParams({ role: 'judge', eventId: this.store.eventId }).toString();
      this.ws = new WebSocketManager<JudgeClientMessage>(
        wsUrl.toString(),
        this.onStatusChange,
        this.onMessage,
        this.onEventReset
      );
      this.ws.connect();
    }
  };

  cleanup = () => {
    this.ws?.destroy();
  };

  // The answers were erased or the questions unlocked on the server (#26): reload them, keeping the open question.
  onEventReset = async () => {
    const result = await api<{ questions: Question[] }>(`/api/events/${this.store.eventId}/answers`);

    if (!result.ok) {
      return;
    }

    const selectedId = this.store.selectedQuestion?.id;

    this.store.questions = result.data.questions;
    this.store.selectedQuestion =
      result.data.questions.find((question) => question.id === selectedId) ?? result.data.questions[0];
  };

  onStatusChange = (status: WebSocketStatus) => {
    this.store.connectionState = status;
    this.store.activeItem = null;
  };

  onMessage = (message: ServerMessage) => {
    switch (message.type) {
      case 'RUN_STATUS':
        this.store.runStatus = message.status;
        break;
      case 'ACTIVE_ITEM':
        this.handleSET_ACTIVE_ITEM(message.activeItem);
        break;
      case 'POINTS_UPDATED':
        this.handlePOINTS_UPDATED(message.questionId, message.answerId, message.points, message.grader);
        break;
      case 'QUESTION_GRADED':
        this.handleQUESTION_GRADED(message.questionId, message.answerIds, message.grader);
        break;
      case 'QUESTION_LOCKED':
        this.handleQUESTION_LOCKED(message.questionId, message.locked);
        break;
      case 'QUESTION_CHANGED':
        this.handleQUESTION_CHANGED(message.questionId, message.question);
        break;
    }
  };

  // Clears every judge's points and grader on the question (#96). The server tells open Grade pages (QUESTION_CHANGED).
  clearQuestionGrades = async (questionId: string): Promise<MessageResult> => {
    const result = await api(`/api/questions/${questionId}/grades`, { method: 'DELETE' });

    return result.ok ? { ok: true } : { ok: false, error: result.error };
  };

  selectQuestion = (questionId: string) => {
    this.store.selectedQuestion = this.store.questions.find((q) => q.id === questionId);
  };

  selectNextQuestion = () => {
    const currentIndex = this.store.questions.findIndex((q) => q.id === this.store.selectedQuestion?.id);

    if (currentIndex >= 0 && currentIndex < this.store.questions.length - 1) {
      this.store.selectedQuestion = this.store.questions[currentIndex + 1];
    }
  };

  selectPreviousQuestion = () => {
    const currentIndex = this.store.questions.findIndex((q) => q.id === this.store.selectedQuestion?.id);

    if (currentIndex > 0) {
      this.store.selectedQuestion = this.store.questions[currentIndex - 1];
    }
  };

  updatePoints = async (questionId: string, teamId: string, points: number | null): Promise<MessageResult> => {
    const question = this.store.questions.find((q) => q.id === questionId);
    const answer = question?.answers[teamId];

    if (!answer?.answerId) {
      return NO_ANSWER;
    }

    if (points !== null && (Number.isNaN(points) || points < 0 || points > question!.maxPoints)) {
      return { ok: false, error: `Points must be a whole number from 0 to ${question!.maxPoints}.` };
    }

    answer.points = points;

    return await this.notifyPointsUpdated(questionId, answer.answerId, points);
  };

  giveMaxPoints = async (questionId: string, teamId: string): Promise<MessageResult> => {
    const question = this.store.questions.find((q) => q.id === questionId);
    const answer = question?.answers[teamId];

    if (answer && answer.answerId) {
      answer.points = question.maxPoints;

      return await this.notifyPointsUpdated(question.id, answer.answerId, question.maxPoints);
    }

    return NO_ANSWER;
  };

  giveZeroPoints = async (questionId: string, teamId: string): Promise<MessageResult> => {
    const question = this.store.questions.find((q) => q.id === questionId);
    const answer = question?.answers[teamId];

    if (answer && answer.answerId) {
      answer.points = 0;

      return await this.notifyPointsUpdated(question.id, answer.answerId, 0);
    }

    return NO_ANSWER;
  };

  // Keeps an answer's automatic grade (#64) as the judge's points: the one-click confirm.
  confirmAutoPoints = async (questionId: string, teamId: string): Promise<MessageResult> => {
    const answer = this.store.questions.find((q) => q.id === questionId)?.answers[teamId];

    if (!answer?.answerId || answer.autoPoints === null) {
      return NO_ANSWER;
    }

    return await this.updatePoints(questionId, teamId, answer.autoPoints);
  };

  // Confirms every automatic grade on the question that no one has changed or accepted yet.
  confirmAllAutoPoints = async (questionId: string): Promise<MessageResult> => {
    const question = this.store.questions.find((q) => q.id === questionId);
    const pending = Object.values(question?.answers ?? {}).filter(
      (answer) => answer.answerId && answer.points === null && answer.autoPoints !== null && !answer.grader
    );

    for (const answer of pending) {
      const result = await this.updatePoints(questionId, answer.teamId, answer.autoPoints);

      if (!result.ok) {
        return result;
      }
    }

    return { ok: true };
  };

  notifyPointsUpdated = async (questionId: string, answerId: string, points: number | null) => {
    return (await this.ws?.sendMessage({ type: 'UPDATE_POINTS', questionId, answerId, points })) ?? NOT_CONNECTED;
  };

  // Mark graded (#106): records the judge as the grader of every answer in their part that has none yet, automatic
  // points accepted as they are. Only the answers on screen, so one that arrives meanwhile still needs a look.
  markQuestionGraded = async (questionId: string): Promise<MessageResult> => {
    const question = this.store.questions.find((q) => q.id === questionId);
    const answerIds = answersInPart(question?.answers ?? {})
      .filter((answer) => !answer.grader)
      .map((answer) => answer.answerId!);

    return (await this.ws?.sendMessage({ type: 'MARK_QUESTION_GRADED', questionId, answerIds })) ?? NOT_CONNECTED;
  };

  // Locks a question so it can be graded (#23: with auto-lock off, questions stay unlocked until someone locks them).
  // The server refuses one that's open for answers.
  lockQuestion = async (questionId: string): Promise<MessageResult> => {
    return (await this.ws?.sendMessage({ type: 'LOCK_QUESTION', questionId })) ?? NOT_CONNECTED;
  };

  private handleSET_ACTIVE_ITEM = (activeItem: ActiveItem | null) => {
    this.store.activeItem = activeItem;

    if (activeItem) {
      if (activeItem.type === 'question' && activeItem.phase !== 'reading') {
        for (const item of this.store.questions) {
          if (item.id === activeItem.id) {
            item.locked = activeItem.locked;
            item.answers = activeItem.answers;
          }
        }
      }
    }
  };

  // A question edited on the Questions page (#95), such as a corrected key and its new automatic points. Updated in
  // place, so the open question stays selected; one the list can't place reloads the list.
  private handleQUESTION_CHANGED = (questionId: string, question: RunQuestion | null) => {
    const current = this.store.questions.find((q) => q.id === questionId);

    if (question && current && current.number === question.number) {
      Object.assign(current, question);
    } else {
      void this.onEventReset();
    }
  };

  private handlePOINTS_UPDATED = (
    questionId: string,
    answerId: string,
    points: number | null,
    grader: Grader | null
  ) => {
    for (const question of this.store.questions) {
      if (question.id !== questionId) {
        continue;
      }

      for (const teamId in question.answers) {
        if (!Object.hasOwn(question.answers, teamId)) {
          continue;
        }

        const answer = question.answers[teamId];

        if (answer?.answerId === answerId) {
          answer.points = points;
          answer.grader = grader;
          return;
        }
      }

      break;
    }
  };

  private handleQUESTION_GRADED = (questionId: string, answerIds: string[], grader: Grader) => {
    const question = this.store.questions.find((q) => q.id === questionId);

    for (const answer of Object.values(question?.answers ?? {})) {
      if (answer.answerId && answerIds.includes(answer.answerId)) {
        answer.grader = grader;
      }
    }
  };

  private handleQUESTION_LOCKED = (questionId: string, locked: boolean) => {
    for (const question of this.store.questions) {
      if (question.id !== questionId) {
        continue;
      }

      question.locked = locked;
      break;
    }
  };
}
