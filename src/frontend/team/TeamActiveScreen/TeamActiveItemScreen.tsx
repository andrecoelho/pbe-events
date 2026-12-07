import { Completed } from '@/frontend/components/ActiveItemScreens/Completed';
import { NotStarted } from '@/frontend/components/ActiveItemScreens/NotStarted';
import { Paused } from '@/frontend/components/ActiveItemScreens/Paused';
import { Slide } from '@/frontend/components/ActiveItemScreens/Slide';
import { useTeamValt } from '@/frontend/team/teamValt';
import { useSnapshot } from 'valtio';
import { TeamQuestionPrompt } from '@/frontend/team/TeamActiveScreen/TeamQuestionPrompt';
import { TeamQuestionReading } from '@/frontend/team/TeamActiveScreen/TeamQuestionReading';
import { TeamQuestionAnswer } from '@/frontend/team/TeamActiveScreen/TeamQuestionAnswer';

export const TeamActiveItemScreen = () => {
  const valt = useTeamValt();
  const snap = useSnapshot(valt.store);

  const activeItem = snap.activeItem;

  if (snap.runStatus === 'not_started') {
    return <NotStarted />;
  }

  // Paused (#25): no question, just the pause slide or the pause message.
  if (snap.runStatus === 'paused' && (activeItem?.type !== 'pause' || snap.pause.replaced)) {
    return <Paused pause={snap.pause} />;
  }

  // Completed (#115): the completion message, unless the host keeps the item on screen
  // (and there's one to keep: completed with the message shown clears it).
  if (snap.runStatus === 'completed' && (snap.completion.show || !activeItem)) {
    return <Completed message={snap.completion.message} />;
  }

  if (activeItem?.type === 'slide' || activeItem?.type === 'pause') {
    return <Slide item={activeItem} />;
  }

  if (activeItem?.type === 'question' && activeItem.phase === 'reading') {
    return <TeamQuestionReading />;
  }

  if (activeItem?.type === 'question' && activeItem.phase === 'prompt') {
    return <TeamQuestionPrompt />;
  }

  if (activeItem?.type === 'question' && activeItem.phase === 'answer') {
    return <TeamQuestionAnswer />;
  }

  return null;
};

TeamActiveItemScreen.displayName = 'TeamActiveItemScreen';
