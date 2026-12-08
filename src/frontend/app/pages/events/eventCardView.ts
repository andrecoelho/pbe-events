// What an event's card in the list says (#116): one line about where it stands (its status, then the details), and
// the one thing the user most likely wants to do next.
import { plural, setupProblems } from '@/eventReadiness';
import type { IconName } from '@/frontend/components/Icon';
import type { EventListEntry } from '@/types';

type Entry = Pick<EventListEntry, 'roleId' | 'archivedAt' | 'runStatus' | 'counts' | 'progress'>;

export type StatusTone = 'ready' | 'setup' | 'live' | 'paused' | 'grading' | 'done';

export interface EventStatus {
  label: string;
  tone: StatusTone;
}

// The page an action opens: one of the event's pages ('' for its home page).
export interface EventAction {
  label: string;
  icon: IconName;
  page: '' | 'run' | 'grade' | 'results';
  // primary: the usual next step; plain: nothing pressing.
  tone: 'primary' | 'plain';
}

const allGraded = ({ progress }: Entry) => progress.questions > 0 && progress.questionsGraded === progress.questions;

// 'no languages, no teams' → 'No languages, no teams'.
const sentence = (parts: string[]) => {
  const text = parts.join(', ');

  return text.charAt(0).toUpperCase() + text.slice(1);
};

export function eventStatus(event: Entry): EventStatus {
  switch (event.runStatus) {
    case 'in_progress':
      return { label: 'Live', tone: 'live' };
    case 'paused':
      return { label: 'Paused', tone: 'paused' };
    case 'completed':
      return allGraded(event) ? { label: 'Finished', tone: 'done' } : { label: 'Finished', tone: 'grading' };
  }

  // Judges don't see what the event still needs.
  if (!event.counts) {
    return { label: 'Not started', tone: 'done' };
  }

  return setupProblems(event.counts).length === 0
    ? { label: 'Ready to run', tone: 'ready' }
    : { label: 'Not started', tone: 'setup' };
}

// 'Live · Question 18 of 90 · 12 of 14 teams joined'.
export function eventStatusLine(event: Entry): string {
  const summary = eventSummary(event);
  const label = event.archivedAt ? 'Archived' : eventStatus(event).label;

  return summary ? `${label} · ${summary}` : label;
}

export function eventSummary(event: Entry): string {
  const { counts, progress, runStatus } = event;

  if (runStatus === 'not_started') {
    if (!counts) {
      return plural(progress.questions, 'question');
    }

    const problems = setupProblems(counts);

    if (problems.length > 0) {
      return sentence(problems);
    }

    const judges = counts.judges === 0 ? 'no judges' : plural(counts.judges, 'judge');

    return `${plural(counts.questions, 'question')} · ${plural(counts.teams, 'team')} · ${judges}`;
  }

  const parts: string[] = [];

  if (runStatus !== 'completed' && progress.currentQuestion !== null) {
    parts.push(`Question ${progress.currentQuestion} of ${progress.questions}`);
  }

  if (runStatus !== 'completed' && counts) {
    parts.push(`${counts.teamsJoined} of ${plural(counts.teams, 'team')} joined`);
  }

  if (runStatus === 'completed' && progress.questions > 0) {
    parts.push(
      allGraded(event)
        ? `All ${plural(progress.questions, 'question')} graded`
        : `${progress.questionsGraded} of ${plural(progress.questions, 'question')} graded`
    );
  }

  return parts.join(' · ');
}

export function eventAction(event: Entry): EventAction {
  const graded = allGraded(event);

  if (event.roleId === 'judge') {
    return event.progress.questionsGraded > 0 && !graded
      ? { label: 'Continue grading', icon: 'scale', page: 'grade', tone: 'primary' }
      : { label: 'Grade', icon: 'scale', page: 'grade', tone: 'primary' };
  }

  switch (event.runStatus) {
    case 'in_progress':
    case 'paused':
      return { label: 'Open live event', icon: 'signal', page: 'run', tone: 'primary' };
    case 'completed':
      return graded
        ? { label: 'Results', icon: 'chart-bar', page: 'results', tone: 'plain' }
        : { label: 'Continue grading', icon: 'scale', page: 'grade', tone: 'primary' };
  }

  return event.counts && setupProblems(event.counts).length === 0
    ? { label: 'Run event', icon: 'play-circle', page: 'run', tone: 'primary' }
    : { label: 'Finish setup', icon: 'pencil-square', page: '', tone: 'plain' };
}
