// Judge assignments (#28): stored on the judge's permission row. `src/judgeAssignments.ts` reads question sets and
// resolves parts; this is the SQL.
import { hasAssignment, resolvePart, type Assignment, type Part } from '@/judgeAssignments';
import { sql } from 'bun';

export type AssignmentQuestion = { id: string; number: number };
export type AssignmentTeam = { id: string; number: number; name: string; languageId: string };
export type AssignmentLanguage = { id: string; code: string; name: string; color: string };

// What assignments are made of: the event's questions, teams and languages.
export type AssignmentContext = {
  questions: AssignmentQuestion[];
  teams: AssignmentTeam[];
  languages: AssignmentLanguage[];
};

export type JudgeAssignment = { userId: string; firstName: string; lastName: string; assignment: Assignment };

export async function getAssignmentContext(eventId: string): Promise<AssignmentContext> {
  const [questions, teams, languages] = await Promise.all([
    sql`SELECT id, number FROM questions WHERE event_id = ${eventId} ORDER BY number`,
    sql`SELECT id, number, name, language_id AS "languageId" FROM teams WHERE event_id = ${eventId} ORDER BY number`,
    sql`SELECT id, code, name, color FROM languages WHERE event_id = ${eventId} ORDER BY code`
  ]);

  return { questions, teams, languages };
}

// Every judge on the event with their assignment; team and language ids that are gone are left out.
export async function listJudgeAssignments(eventId: string): Promise<JudgeAssignment[]> {
  const rows: {
    user_id: string;
    first_name: string;
    last_name: string;
    assigned_questions: string;
    team_ids: string[];
    language_ids: string[];
  }[] = await sql`
    SELECT p.user_id, u.first_name, u.last_name, p.assigned_questions,
      ARRAY(SELECT t.id FROM teams t WHERE t.event_id = p.event_id AND t.id = ANY(p.assigned_team_ids)
        ORDER BY t.number) AS team_ids,
      ARRAY(SELECT l.id FROM languages l WHERE l.event_id = p.event_id AND l.id = ANY(p.assigned_language_ids)
        ORDER BY l.code) AS language_ids
    FROM permissions p
    JOIN users u ON u.id = p.user_id
    WHERE p.event_id = ${eventId} AND p.role_id = 'judge'
    ORDER BY u.first_name, u.last_name, u.email
  `;

  return rows.map((row) => ({
    userId: row.user_id,
    firstName: row.first_name,
    lastName: row.last_name,
    assignment: { questions: row.assigned_questions, teamIds: row.team_ids, languageIds: row.language_ids }
  }));
}

export async function setJudgeAssignment(eventId: string, userId: string, assignment: Assignment) {
  await sql`
    UPDATE permissions
    SET assigned_questions = ${assignment.questions},
      assigned_team_ids = ${sql.array(assignment.teamIds, 'TEXT')},
      assigned_language_ids = ${sql.array(assignment.languageIds, 'TEXT')}
    WHERE event_id = ${eventId} AND user_id = ${userId}
  `;
}

// What the Grade page needs to show parts (#28), without team names: judges never see them.
export type GradingParts = {
  teams: { id: string; number: number; languageId: string }[];
  languages: AssignmentLanguage[];
  // The signed-in judge's part; null for owners and admins, who grade everything.
  myPart: Part | null;
  // Owners and admins: every judge's part, for the per-judge views, the judges popover and coverage gaps.
  judges: { userId: string; name: string; hasAssignment: boolean; part: Part }[] | null;
};

export async function getGradingParts(eventId: string, userId: string, isManager: boolean): Promise<GradingParts> {
  const [context, judges] = await Promise.all([getAssignmentContext(eventId), listJudgeAssignments(eventId)]);
  const part = (assignment: Assignment) => resolvePart(assignment, context.questions, context.teams);
  const mine = judges.find((judge) => judge.userId === userId);

  return {
    teams: context.teams.map(({ id, number, languageId }) => ({ id, number, languageId })),
    languages: context.languages,
    myPart: isManager || !mine ? null : part(mine.assignment),
    judges: isManager
      ? judges.map((judge) => ({
          userId: judge.userId,
          name: `${judge.firstName} ${judge.lastName}`.trim(),
          hasAssignment: hasAssignment(judge.assignment),
          part: part(judge.assignment)
        }))
      : null
  };
}
