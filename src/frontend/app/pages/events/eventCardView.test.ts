import { describe, expect, test } from 'bun:test';
import type { EventCounts, RunStatus } from '@/types';
import { eventAction, eventStatus, eventStatusLine, eventSummary } from './eventCardView';

const readyCounts: EventCounts = {
  languages: 2,
  questions: 90,
  questionsMissingTranslations: 0,
  questionsWithBlankProblems: 0,
  teams: 14,
  teamsJoined: 12,
  slides: 0,
  judges: 3
};

const event = ({
  roleId = 'owner',
  runStatus = 'not_started',
  counts = readyCounts,
  currentQuestion = null,
  questionsGraded = 0
}: {
  roleId?: 'owner' | 'admin' | 'judge';
  runStatus?: RunStatus;
  counts?: EventCounts | null;
  currentQuestion?: number | null;
  questionsGraded?: number;
} = {}) => ({
  roleId,
  archivedAt: null,
  runStatus,
  counts,
  progress: { questions: 90, currentQuestion, questionsGraded }
});

describe('before the run', () => {
  test('a ready event can be run', () => {
    expect(eventStatus(event())).toEqual({ label: 'Ready to run', tone: 'ready' });
    expect(eventStatusLine(event())).toBe('Ready to run · 90 questions · 14 teams · 3 judges');
    expect(eventAction(event()).page).toBe('run');
  });

  test('an event missing things says what and opens its home page', () => {
    const missing = event({ counts: { ...readyCounts, languages: 0, teams: 0 } });

    expect(eventStatus(missing).tone).toBe('setup');
    expect(eventStatusLine(missing)).toBe('Not started · No languages, no teams');
    expect(eventAction(missing)).toEqual({ label: 'Finish setup', icon: 'pencil-square', page: '', tone: 'plain' });
  });

  test('judges see neither problems nor run buttons', () => {
    const judging = event({ roleId: 'judge', counts: null });

    expect(eventStatus(judging).label).toBe('Not started');
    expect(eventSummary(judging)).toBe('90 questions');
    expect(eventAction(judging)).toEqual({ label: 'Grade', icon: 'scale', page: 'grade', tone: 'primary' });
  });
});

describe('during and after the run', () => {
  test('a live event shows the question and the teams that joined', () => {
    const live = event({ runStatus: 'in_progress', currentQuestion: 18 });

    expect(eventStatusLine(live)).toBe('Live · Question 18 of 90 · 12 of 14 teams joined');
    expect(eventAction(live).label).toBe('Open live event');
  });

  test('a finished event is graded, then shows its results', () => {
    const grading = event({ runStatus: 'completed', questionsGraded: 86 });
    const graded = event({ runStatus: 'completed', questionsGraded: 90 });

    expect(eventStatusLine(grading)).toBe('Finished · 86 of 90 questions graded');
    expect(eventAction(grading)).toMatchObject({ page: 'grade', tone: 'primary' });
    expect(eventStatusLine(graded)).toBe('Finished · All 90 questions graded');
    expect(eventAction(graded)).toMatchObject({ page: 'results', tone: 'plain' });
    expect(eventStatusLine({ ...graded, archivedAt: '2026-12-01T00:00:00Z' })).toBe(
      'Archived · All 90 questions graded'
    );
  });

  test('judges continue grading where they left off', () => {
    expect(eventAction(event({ roleId: 'judge', runStatus: 'completed', questionsGraded: 10 })).label).toBe(
      'Continue grading'
    );
  });
});
