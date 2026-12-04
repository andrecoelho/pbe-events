// Time away and point deductions on the Results page (#108): organizers see each team's absences and resets, and
// decide a deduction. Nothing here is shown to teams or projected.
import { describeAbsenceItem, formatAwaySeconds } from '@/away';
import { toast } from '@/frontend/components/Toast';
import { useState } from 'react';
import { useResultsValt, type TeamResult } from './resultsValt';

const formatClockTime = (ms: number) =>
  new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' });

// The deduction (#108), typed straight into its beige cell as on the Grade page. Enter or leaving the cell saves it,
// an empty cell clears it, and Esc puts back the saved one.
export const DeductionCell = ({ team }: { team: TeamResult }) => {
  const valt = useResultsValt();
  const saved = team.deduction ? String(team.deduction.points) : '';
  const [draft, setDraft] = useState<string | null>(null);

  const save = async (input: HTMLInputElement) => {
    const text = input.value.trim();
    const points = Number(text);

    setDraft(null);

    if (text !== '' && (!Number.isInteger(points) || points < 1 || points > 10000)) {
      toast.show({ type: 'error', message: 'A deduction is a whole number of points, from 1 to 10000.' });
      return;
    }

    const result = await valt.saveDeduction(team.id, text === '' || points === 0 ? null : points);

    if (!result.ok) {
      toast.show({ type: 'error', message: result.error });
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.currentTarget.blur();
    } else if (event.key === 'Escape') {
      setDraft(saved);
      event.currentTarget.value = saved;
      event.currentTarget.blur();
    }
  };

  return (
    <td
      className='editable editable-tint deduction text-right'
      title={team.deduction?.updatedByName ? `Set by ${team.deduction.updatedByName}` : undefined}
      // Anywhere in the cell starts typing, as on the Grade page.
      onClick={(event) => event.currentTarget.querySelector('input')?.focus()}
    >
      <input
        type='number'
        className='deduction-input'
        min={1}
        max={10000}
        step={1}
        aria-label={`Deduction for ${team.name}`}
        value={draft ?? saved}
        onFocus={() => setDraft(saved)}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={handleKeyDown}
        onBlur={(event) => save(event.currentTarget)}
      />
    </td>
  );
};

DeductionCell.displayName = 'DeductionCell';

// A team's time away entry by entry, as rows under its own: each absence that counted and each reset by a host. Each
// one's time sits in the Time Away column, lined up with the totals (a reset takes off what the team had, so a team's
// entries add up to its total); when and what was on screen are to its left, how long it was away to its right.
// `before` and `after`: how many columns come before and after Time Away.
export const AwayLogRows = ({ team, before, after }: { team: TeamResult; before: number; after: number }) =>
  team.awayLog.map((entry, index) => (
    <tr key={index} className='away-detail bg-sky-50'>
      <td colSpan={2} />
      <td colSpan={before - 2}>
        <span className='tabular-nums text-base-content/70 mr-3'>{formatClockTime(entry.startedAt)}</span>
        {entry.kind === 'reset' ? `Reset by ${entry.userName || 'a host'}` : describeAbsenceItem(entry.item)}
      </td>
      <td className='text-right tabular-nums whitespace-nowrap'>
        {/* The arrow's slot, so these line up with the totals above. */}
        <span className='inline-flex items-center gap-1.5'>
          {entry.kind === 'reset' ? `−${formatAwaySeconds(entry.awayMs)}` : formatAwaySeconds(entry.countedMs)}
          <span className='size-3' aria-hidden />
        </span>
      </td>
      <td colSpan={after} className='text-base-content/70'>
        {entry.kind === 'absence' && `away ${formatAwaySeconds(entry.awayMs)} in all, with the grace period`}
      </td>
    </tr>
  ));
