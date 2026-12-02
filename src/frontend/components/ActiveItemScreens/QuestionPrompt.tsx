import { QuestionTimer } from '@/frontend/components/ActiveItemScreens/QuestionTimer';
import type { ActiveItem } from '@/types';
import logo from '@/assets/PBE-logo_600px.png';
import type { Snapshot } from 'valtio';

interface Props {
  item: Snapshot<Extract<ActiveItem, { type: 'question'; phase: 'prompt' }>>;
  // A host browsing away from the live item (#24): the question's full time, not running.
  preview?: boolean;
  // 0 on plain red through the grace period instead of counting it up (the presenter).
  hideGrace?: boolean;
}

export const QuestionPrompt = ({ item, preview = false, hideGrace = false }: Props) => {
  return (
    <div className='absolute inset-0 flex flex-col text-base-100 gap-8 px-10'>
      <QuestionTimer
        active={!preview}
        locked={item.locked}
        seconds={item.seconds}
        endsAt={item.endsAt}
        pausedMs={item.pausedMs}
        gracePeriod={item.gracePeriod}
        isTimeUp={item.isTimeUp}
        hideGrace={hideGrace}
      />
      <div className='flex items-center gap-10 mt-10'>
        <img src={logo} className='h-28' />
        <h1 className='text-5xl uppercase text-center font-serif'>Question #{item.number}</h1>
      </div>
      {item.translations.map((t) => (
        <div key={t.languageCode} className='text-2xl font-serif'>
          ({item.maxPoints} pts.) &nbsp;
          {t.prompt}
        </div>
      ))}
    </div>
  );
};

QuestionPrompt.displayName = 'QuestionPrompt';
