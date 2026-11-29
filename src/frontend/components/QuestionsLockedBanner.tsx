import { eventUrl } from '@/eventUrls';
import { Icon } from '@/frontend/components/Icon';

// Shown on the questions and languages pages while the event's run is in progress or paused (#12): the server
// refuses changes then, so the page is read-only.
export function QuestionsLockedBanner({ eventId }: { eventId: string }) {
  return (
    <div role='alert' className='alert alert-warning mb-6'>
      <Icon name='lock-closed' className='size-5 shrink-0' />
      <span>
        <strong>The event is running, so questions and languages are locked.</strong> You can change them again once the
        run is completed or reset on the{' '}
        <a href={eventUrl(eventId, 'run')} className='link'>
          Run page
        </a>
        .
      </span>
    </div>
  );
}
