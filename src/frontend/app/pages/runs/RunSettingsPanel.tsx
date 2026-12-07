// The run's settings on the Run page (#23): each one with its current value, changed in place. Every host screen shows
// the same values (the server sends them back to all of them). They apply from the next question opened.
import { CompletionMessagePane, PauseMessagePane } from '@/frontend/app/pages/runs/PausePanel';
import { useRunValt } from '@/frontend/app/pages/runs/runValt';
import { Icon } from '@/frontend/components/Icon';
import type { RunSettings } from '@/runSettings';
import { useState, type ReactNode } from 'react';
import { useSnapshot } from 'valtio';

type BooleanSetting = { [K in keyof RunSettings]: RunSettings[K] extends boolean ? K : never }[keyof RunSettings];
type SecondsSetting = { [K in keyof RunSettings]: RunSettings[K] extends number ? K : never }[keyof RunSettings];

const MAX_SECONDS = 600;

const Toggle = ({
  setting,
  label,
  hint,
  disabled
}: {
  setting: BooleanSetting;
  label: string;
  hint?: string;
  disabled: boolean;
}) => {
  const valt = useRunValt();
  const settings = useSnapshot(valt.store).settings;

  return (
    <label className='flex items-center justify-between gap-3 py-0.5 cursor-pointer' title={hint}>
      <span className='text-sm'>{label}</span>
      <input
        type='checkbox'
        className='toggle toggle-sm toggle-primary'
        checked={settings[setting]}
        disabled={disabled}
        onChange={(event) => void valt.updateSettings({ [setting]: event.target.checked })}
      />
    </label>
  );
};

// A number of seconds. Sent as soon as it's a valid value; while it's being typed (or left empty) the field keeps
// what's typed, and shows the saved value (perhaps changed on another host screen) once it loses focus.
const Seconds = ({
  setting,
  label,
  hint,
  disabled
}: {
  setting: SecondsSetting;
  label: string;
  hint?: string;
  disabled: boolean;
}) => {
  const valt = useRunValt();
  const saved = useSnapshot(valt.store).settings[setting];
  const [draft, setDraft] = useState<string | null>(null);

  const handleChange = (text: string) => {
    setDraft(text);

    const value = Number(text);

    if (text !== '' && Number.isInteger(value) && value >= 0 && value <= MAX_SECONDS && value !== saved) {
      void valt.updateSettings({ [setting]: value });
    }
  };

  return (
    <label className='flex items-center justify-between gap-3 py-0.5' title={hint}>
      <span className='text-sm'>{label}</span>
      <span className='input input-xs h-6 w-auto gap-1'>
        <input
          type='number'
          className='w-14'
          min={0}
          max={MAX_SECONDS}
          step={1}
          aria-label={label}
          value={draft ?? saved}
          disabled={disabled}
          onChange={(event) => handleChange(event.target.value)}
          onBlur={() => setDraft(null)}
        />
        <span className='opacity-60'>s</span>
      </span>
    </label>
  );
};

// A line above each group, like the pause and completion messages' (a div: a fieldset's border breaks at its legend).
const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className='border-t border-base-300 pt-2'>
    <fieldset className='fieldset py-0'>
      <legend className='fieldset-legend pt-0 pb-0.5 text-xs uppercase tracking-wide opacity-60'>{title}</legend>
      {children}
    </fieldset>
  </div>
);

// `readOnly`: the settings can't be changed from this screen right now (not connected; #93: not the controlling host).
export const RunSettingsPanel = ({ readOnly }: { readOnly: boolean }) => {
  const settings = useSnapshot(useRunValt().store).settings;

  return (
    // Beside the slide on a wide screen; below the teams, its groups side by side, on a narrower one (Run.tsx sizes
    // the column it's in).
    <section aria-label='Run settings' className='card bg-base-100 shadow-md'>
      <div className='card-body p-3 gap-2'>
        <div className='flex items-center gap-1'>
          <h2 className='card-title text-base'>Settings</h2>
          <span
            className='tooltip tooltip-bottom flex'
            data-tip='Changes apply from the next question opened.'
            tabIndex={0}
            aria-label='Changes apply from the next question opened.'
          >
            <Icon name='information-circle' className='size-4 opacity-60' />
          </span>
        </div>

        <div className='grid grid-cols-3 gap-x-6 gap-y-1 min-[75rem]:grid-cols-1'>
          <Group title='Questions'>
            <Toggle
              setting='autoLock'
              label='Auto-lock questions'
              hint='Moving on from a question’s answer locks it, so judges can grade it. Off: lock each one yourself (Complete locks every answered question).'
              disabled={readOnly}
            />
            <Toggle
              setting='timers'
              label='Question timers'
              hint='Questions open with their time limit. Off: no time limit; Restart Timer still starts one.'
              disabled={readOnly}
            />
            <Toggle
              setting='earlyNext'
              label='Allow Next before time is up'
              hint='Show the answer while teams still have time.'
              disabled={readOnly}
            />
          </Group>

          <Group title='After time is up'>
            <Seconds
              setting='gracePeriod'
              label='Grace period'
              hint='Answers are still taken this long after the time is up.'
              disabled={readOnly}
            />
            <Toggle
              setting='autoAdvance'
              label='Auto-advance when it ends'
              hint='Show the answer as soon as the grace period ends.'
              disabled={readOnly}
            />
          </Group>

          <Group title='Away detection'>
            <Toggle
              setting='awayDetection'
              label='Away detection'
              hint='Count the time a team’s page is hidden or loses focus.'
              disabled={readOnly}
            />
            <Seconds
              setting='awayGracePeriod'
              label='Away grace period'
              hint='Only the time beyond this, for each absence, counts.'
              disabled={readOnly || !settings.awayDetection}
            />
          </Group>
        </div>

        <PauseMessagePane readOnly={readOnly} />
        <CompletionMessagePane readOnly={readOnly} />
      </div>
    </section>
  );
};

RunSettingsPanel.displayName = 'RunSettingsPanel';
