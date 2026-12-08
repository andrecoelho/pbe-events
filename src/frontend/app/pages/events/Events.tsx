import { alertModal } from '@/frontend/components/AlertModal';
import { Icon } from '@/frontend/components/Icon';
import { toast } from '@/frontend/components/Toast';
import { memo, useMemo } from 'react';
import { useSnapshot } from 'valtio';
import { allTags } from '@/eventTags';
import { plural } from '@/eventReadiness';
import { EventRow } from './EventRow';
import { visibleEvents, type EventSort } from './eventListView';
import { eventNameModal } from './EventNameModal';
import { importEventFile } from '@/frontend/app/eventFileActions';
import { EventsValt, EventsValtContext, useEventsValt } from './eventValt';
import { TagColorsContext, TagPill } from './TagPill';
import { tagColors } from '@/tagColors';

const init = () => {
  const valt = new EventsValt();

  valt.init().then((result) => {
    if (!result.ok) {
      toast.show({ message: result.error, type: 'error', persist: true });
    }
  });

  return valt;
};

const card = 'bg-base-100 rounded-box border border-base-300';

// The tag panel (#116): pick one or more tags to show the events that have any of them, and the Archived filter.
function TagPanel() {
  const valt = useEventsValt();
  const snap = useSnapshot(valt.store);
  const tags = allTags(snap.events);
  const selected = new Set(snap.tags.map((t) => t.toLocaleLowerCase()));
  const selectedTags = tags.filter((t) => selected.has(t.toLocaleLowerCase()));
  const otherTags = tags.filter((t) => !selected.has(t.toLocaleLowerCase()));
  const archivedCount = snap.events.filter((e) => e.archivedAt).length;

  return (
    <aside className={`${card} p-5 lg:sticky lg:top-0`} aria-label='Filters'>
      <h2 className='text-lg font-semibold'>Tags</h2>

      {tags.length === 0 ? (
        <p className='text-sm text-base-content/70 mt-2'>
          Group your events with tags like “2027” or “Regional”: choose Edit tags in an event’s{' '}
          <Icon name='ellipsis-horizontal' className='size-4 inline' aria-label='actions' /> menu.
        </p>
      ) : (
        <>
          <p className='text-sm text-base-content/70 mt-1'>Pick tags to show the events that have any of them.</p>

          {selectedTags.length > 0 && (
            <>
              <div className='flex items-center justify-between mt-4 mb-2'>
                <h3 className='text-sm font-semibold'>Selected ({selectedTags.length})</h3>
                <button className='btn btn-ghost btn-xs' onClick={() => valt.clearTags()}>
                  Clear
                </button>
              </div>
              <ul className='flex flex-wrap gap-2'>
                {selectedTags.map((tag) => (
                  <li key={tag}>
                    <TagPill
                      tag={tag}
                      size='md'
                      selected
                      title={`Stop filtering by “${tag}”`}
                      onClick={() => valt.toggleTag(tag)}
                    >
                      <Icon name='x-mark' className='size-3.5' />
                    </TagPill>
                  </li>
                ))}
              </ul>
            </>
          )}

          {otherTags.length > 0 && (
            <>
              {selectedTags.length > 0 && <h3 className='text-sm font-semibold mt-4 mb-2'>Other tags</h3>}
              <ul className={`flex flex-wrap gap-2 ${selectedTags.length > 0 ? '' : 'mt-4'}`}>
                {otherTags.map((tag) => (
                  <li key={tag}>
                    <TagPill
                      tag={tag}
                      size='md'
                      title={`Show events tagged “${tag}”`}
                      onClick={() => valt.toggleTag(tag)}
                    />
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}

      <div className='border-t border-base-300 mt-5 pt-4'>
        <label className='label text-sm text-base-content cursor-pointer'>
          <input
            type='checkbox'
            className='checkbox checkbox-sm'
            checked={snap.showArchived}
            onChange={(e) => valt.setShowArchived(e.currentTarget.checked)}
          />
          Show archived events{archivedCount > 0 ? ` (${archivedCount})` : ''}
        </label>
      </div>
    </aside>
  );
}

// The user's events (#71, #116): a tag panel beside a searchable list of event cards. Each card opens its event.
export const Events = memo(() => {
  const valt = useMemo(init, []);
  const snap = useSnapshot(valt.store);
  const events = visibleEvents(snap.events, snap);
  const filtering = snap.query.trim() !== '' || snap.tags.length > 0;
  const tagKey = allTags(snap.events).join('\u0000');
  const colorOf = useMemo(() => tagColors(tagKey.split('\u0000')), [tagKey]);

  const handleCreateEvent = async () => {
    const name = await eventNameModal.open();

    if (name) {
      try {
        await valt.createEvent(name);
      } catch (error: unknown) {
        alertModal.open((error as Error).message);
      }
    }
  };

  const handleImport = () => importEventFile(() => valt.init());

  return (
    <EventsValtContext.Provider value={valt}>
      <TagColorsContext.Provider value={colorOf}>
        <div className='bg-slate-100/90 flex-1 overflow-auto p-4 sm:p-8'>
          <div className='max-w-6xl mx-auto'>
            {snap.initialized && snap.events.length === 0 && (
              <div className={`${card} flex flex-col items-center text-center px-6 py-16`}>
                <div className='grid place-items-center size-16 rounded-2xl bg-primary/10 text-primary mb-5'>
                  <Icon name='book-open' className='size-8' />
                </div>
                <h2 className='text-2xl font-semibold'>Your events start here</h2>
                <p className='text-base-content/70 mt-2 mb-6 max-w-xl'>
                  Create your first Bible Experience event, bring in an existing one, and get your teams ready to
                  compete.
                </p>
                <button className='btn btn-primary' onClick={handleCreateEvent}>
                  <Icon name='plus' className='size-4' />
                  Create your first event
                </button>
                <p className='text-sm text-base-content/70 mt-4'>
                  Already have an event file?{' '}
                  <button className='link link-primary font-medium' onClick={handleImport}>
                    Import it
                  </button>
                  .
                </p>
              </div>
            )}

            {snap.events.length > 0 && (
              <div className='grid gap-6 lg:grid-cols-[17rem_minmax(0,1fr)] items-start'>
                <TagPanel />

                <section className='flex flex-col gap-4 min-w-0' aria-label='Events'>
                  <div className={`${card} p-5`}>
                    <div className='flex flex-wrap items-center justify-between gap-x-4 gap-y-2 mb-3'>
                      <div className='flex items-baseline gap-3'>
                        <h2 className='text-lg font-semibold'>Event list</h2>
                        <span role='status' className='text-sm text-base-content/70'>
                          {plural(events.length, 'event')} shown
                        </span>
                      </div>
                      <div className='flex gap-2'>
                        <button className='btn btn-sm' onClick={handleImport}>
                          <Icon name='arrow-down-tray' className='size-4' />
                          Import
                        </button>
                        <button className='btn btn-sm btn-primary' onClick={handleCreateEvent}>
                          <Icon name='plus' className='size-4' />
                          New event
                        </button>
                      </div>
                    </div>
                    <div className='flex flex-wrap gap-2'>
                      <label className='input flex-1 min-w-48'>
                        <Icon name='magnifying-glass' className='size-4 text-base-content/60' />
                        <input
                          type='search'
                          placeholder='Search events by name or tag'
                          aria-label='Search events'
                          value={snap.query}
                          onChange={(e) => valt.setQuery(e.currentTarget.value)}
                        />
                      </label>
                      <select
                        className='select w-44'
                        aria-label='Sort events'
                        value={snap.sort}
                        onChange={(e) => valt.setSort(e.currentTarget.value as EventSort)}
                      >
                        <option value='name'>Name</option>
                        <option value='newest'>Newest first</option>
                        <option value='tag'>By tag</option>
                      </select>
                    </div>
                    {snap.tags.length > 0 && (
                      <div className='flex flex-wrap items-center gap-1.5 mt-3 text-sm text-base-content/70'>
                        Filtering by:
                        {snap.tags.map((tag) => (
                          <TagPill key={tag} tag={tag} />
                        ))}
                      </div>
                    )}
                  </div>

                  {events.length === 0 && (
                    <div className={`${card} p-10 text-center`}>
                      <p className='text-base-content/80'>
                        {filtering
                          ? 'No events match your search or tags.'
                          : 'All your events are archived. Turn on “Show archived events” to see them.'}
                      </p>
                      {filtering && (
                        <button
                          className='btn btn-sm mt-4'
                          onClick={() => {
                            valt.setQuery('');
                            valt.clearTags();
                          }}
                        >
                          Clear search and tags
                        </button>
                      )}
                    </div>
                  )}

                  {events.length > 0 && (
                    <ul className='flex flex-col gap-4'>
                      {events.map((event) => (
                        <EventRow key={event.id} event={event} />
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            )}
          </div>
        </div>
      </TagColorsContext.Provider>
    </EventsValtContext.Provider>
  );
});

Events.displayName = 'Events';
