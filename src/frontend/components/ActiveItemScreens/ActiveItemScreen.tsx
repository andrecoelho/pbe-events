import { Completed } from '@/frontend/components/ActiveItemScreens/Completed';
import { NotStarted } from '@/frontend/components/ActiveItemScreens/NotStarted';
import { Paused } from '@/frontend/components/ActiveItemScreens/Paused';
import { QuestionAnswer } from '@/frontend/components/ActiveItemScreens/QuestionAnswer';
import { QuestionPrompt } from '@/frontend/components/ActiveItemScreens/QuestionPrompt';
import { QuestionReading } from '@/frontend/components/ActiveItemScreens/QuestionReading';
import { Slide } from '@/frontend/components/ActiveItemScreens/Slide';
import type { ActiveItem, RunCompletion, RunPause } from '@/types';
import { type Snapshot } from 'valtio';

export const ActiveItemScreen = (props: {
  runStatus: 'not_started' | 'in_progress' | 'paused' | 'completed';
  languages: Snapshot<Record<string, { id: string; code: string; name: string; color: string }>>;
  activeItem: Snapshot<ActiveItem> | null;
  pause: Snapshot<RunPause>;
  completion: Snapshot<RunCompletion>;
  // The Run page showing an item that isn't live (#24).
  preview?: boolean;
  // The presenter shows 0 on plain red through the grace period; only the Run page counts it up.
  hideGrace?: boolean;
}) => {
  const activeItem = props.activeItem;

  if (props.runStatus === 'not_started') {
    return <NotStarted />;
  }

  // Paused (#25): the pause slide on screen, unless the host replaced it with the pause message.
  if (props.runStatus === 'paused' && (activeItem?.type !== 'pause' || props.pause.replaced)) {
    return <Paused pause={props.pause} />;
  }

  // Completed (#115): the completion message, unless the host keeps the item on screen
  // (and there's one to keep: completed with the message shown clears it).
  if (props.runStatus === 'completed' && (props.completion.show || !props.activeItem)) {
    return <Completed message={props.completion.message} />;
  }

  if (activeItem?.type === 'slide' || activeItem?.type === 'pause') {
    return <Slide item={activeItem} />;
  }

  if (activeItem?.type === 'question' && activeItem.phase === 'reading') {
    return <QuestionReading item={activeItem} languages={props.languages} />;
  }

  if (activeItem?.type === 'question' && activeItem.phase === 'prompt') {
    return (
      <QuestionPrompt
        item={activeItem}
        languages={props.languages}
        preview={props.preview}
        hideGrace={props.hideGrace}
      />
    );
  }

  if (activeItem?.type === 'question' && activeItem.phase === 'answer') {
    return <QuestionAnswer item={activeItem} languages={props.languages} />;
  }

  return null;
};

ActiveItemScreen.displayName = 'ActiveItemScreen';
