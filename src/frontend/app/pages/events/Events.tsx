import { alertModal } from '@/frontend/components/AlertModal';
import { Icon } from '@/frontend/components/Icon';
import { toast } from '@/frontend/components/Toast';
import { memo, useMemo, useRef } from 'react';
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

const panel = 'rounded-box border border-slate-300 bg-base-100';
const plainButton = 'btn bg-base-100 border-slate-300 hover:bg-slate-100';

// The tag filter and the Archived switch (#116): in the rail beside the list, and in the Filters drawer on narrower
// screens. Several tags show the events that have all of them.
function FilterControls() {
  const valt = useEventsValt();
  const snap = useSnapshot(valt.store);
  const tags = allTags(snap.events);
  const selected = new Set(snap.tags.map((t) => t.toLocaleLowerCase()));
  const archivedCount = snap.events.filter((e) => e.archivedAt).length;
  const filtering = snap.tags.length > 0 || snap.query.trim() !== '' || snap.showArchived;

  return (
    <>
      <div className='flex items-center justify-between gap-2'>
        <h2 className='font-semibold'>Filter by tag</h2>
        {filtering && (
          <button className='link link-hover link-primary text-xs font-semibold' onClick={() => valt.clearFilters()}>
            Clear all
          </button>
        )}
      </div>

      {tags.length === 0 ? (
        <p className='text-sm text-base-content/70'>
          Group your events with tags like “2027” or “Regional”: choose Edit tags in an event’s menu.
        </p>
      ) : (
        // Scrolls on its own when there are many tags, the heading and Archived switch staying in view; the padding
        // keeps a selected tag's ring from being cut off.
        <ul className='flex flex-wrap gap-2 min-h-0 overflow-y-auto -m-1 p-1'>
          {tags.map((tag) => {
            const isSelected = selected.has(tag.toLocaleLowerCase());

            return (
              <li key={tag}>
                <TagPill
                  tag={tag}
                  size='md'
                  selected={isSelected}
                  title={isSelected ? `Stop filtering by “${tag}”` : `Show events tagged “${tag}”`}
                  onClick={() => valt.toggleTag(tag)}
                />
              </li>
            );
          })}
        </ul>
      )}

      <label className='flex items-center justify-between gap-3 border-t border-slate-300 pt-5 cursor-pointer'>
        <span className='flex flex-col'>
          <span className='text-sm font-semibold'>Show archived</span>
          <span className='text-sm text-base-content/70'>
            {archivedCount === 0 ? 'No archived events' : plural(archivedCount, 'archived event')}
          </span>
        </span>
        <input
          type='checkbox'
          role='switch'
          className='toggle toggle-primary'
          checked={snap.showArchived}
          onChange={(e) => valt.setShowArchived(e.currentTarget.checked)}
        />
      </label>
    </>
  );
}

// The user's events (#71, #116): a filter rail beside a searchable list of event cards. Each card's name opens it.
export const Events = memo(() => {
  const valt = useMemo(init, []);
  const snap = useSnapshot(valt.store);
  const filtersRef = useRef<HTMLDialogElement>(null);
  const events = visibleEvents(snap.events, snap);
  const tagKey = allTags(snap.events).join('\u0000');
  const colorOf = useMemo(() => tagColors(tagKey.split('\u0000')), [tagKey]);
  const archivedCount = snap.events.filter((e) => e.archivedAt).length;
  const filterCount = snap.tags.length + (snap.showArchived ? 1 : 0);

  const summary =
    `Showing ${plural(events.length, 'event')}` +
    (!snap.showArchived && archivedCount > 0 ? ` · ${archivedCount} archived hidden` : '');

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
        <div className='flex-1 overflow-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8'>
          <div className='max-w-7xl mx-auto'>
            {snap.initialized && snap.events.length === 0 && (
              <div className={`${panel} flex flex-col items-center text-center px-6 py-16`}>
                <div className='grid place-items-center size-16 rounded-box bg-primary/10 text-primary mb-5'>
                  <Icon name='book-open' className='size-8' />
                </div>
                <h2 className='text-2xl font-semibold'>Your events start here</h2>
                <p className='text-base-content/70 mt-2 mb-6 max-w-xl'>
                  Create your first Bible Experience event, bring in an existing one, and get your teams ready to
                  compete.
                </p>
                <button className='btn btn-primary' onClick={handleCreateEvent}>
                  <Icon name='plus' className='size-5' />
                  Create your first event
                </button>
                <p className='text-sm text-base-content/70 mt-4'>
                  Already have an event file?{' '}
                  <button className='link link-primary font-medium' onClick={handleImport}>
                    Import it
                  </button>
                  .
                </p>
                <p className='text-sm text-base-content/70 mt-1'>
                  New to Run PBE?{' '}
                  <a href='/docs/run-an-event' target='_blank' className='link link-primary font-medium'>
                    How to run an event
                  </a>
                  .
                </p>
              </div>
            )}

            {snap.events.length > 0 && (
              <div className='grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)] items-start'>
                <aside
                  className='hidden lg:flex flex-col gap-6 p-5 rounded-box bg-slate-100 border border-slate-300 lg:sticky lg:top-0 lg:max-h-[calc(100dvh-8rem)]'
                  aria-label='Event filters'
                >
                  <FilterControls />
                </aside>

                <section className='flex flex-col gap-4 min-w-0' aria-label='Events'>
                  <div className='rounded-box border border-slate-300 bg-slate-100 p-4 sm:p-5 flex flex-col gap-4'>
                    <div className='flex flex-wrap items-center justify-between gap-3'>
                      <div>
                        <h1 className='text-2xl font-bold'>Events</h1>
                        <p role='status' className='text-sm text-base-content/70 mt-0.5'>
                          {summary}
                        </p>
                      </div>
                      <div className='flex flex-wrap gap-2'>
                        <button className={plainButton} onClick={handleImport}>
                          <Icon name='arrow-down-tray' className='size-5' />
                          Import event
                        </button>
                        <button className='btn btn-primary' onClick={handleCreateEvent}>
                          <Icon name='plus' className='size-5' />
                          New event
                        </button>
                      </div>
                    </div>

                    <div className='flex flex-col sm:flex-row sm:items-center gap-3'>
                      <label className='input w-full sm:flex-1 border-slate-300'>
                        <Icon name='magnifying-glass' className='size-5 text-base-content/70' />
                        <input
                          type='search'
                          placeholder='Search events by name or tag'
                          aria-label='Search events'
                          value={snap.query}
                          onChange={(e) => valt.setQuery(e.currentTarget.value)}
                        />
                      </label>
                      <div className='flex items-center gap-2 shrink-0'>
                        <button className={`${plainButton} lg:hidden`} onClick={() => filtersRef.current?.showModal()}>
                          <Icon name='adjustments-horizontal' className='size-5' />
                          Filters
                          {filterCount > 0 && <span className='badge badge-sm badge-primary'>{filterCount}</span>}
                        </button>
                        <select
                          className='select w-auto border-slate-300'
                          aria-label='Sort events'
                          value={snap.sort}
                          onChange={(e) => valt.setSort(e.currentTarget.value as EventSort)}
                        >
                          <option value='newest'>Sort: Newest</option>
                          <option value='name'>Sort: Name (A–Z)</option>
                          <option value='tag'>Sort: By tag</option>
                        </select>
                      </div>
                    </div>

                    {(snap.tags.length > 0 || snap.showArchived) && (
                      <div className='flex flex-wrap items-center gap-2'>
                        <span className='text-xs font-semibold text-base-content/70'>Active filters:</span>
                        {snap.tags.map((tag) => (
                          <TagPill key={tag} tag={tag} />
                        ))}
                        {snap.showArchived && (
                          <span className='rounded-full bg-slate-200 text-slate-900 text-xs font-semibold px-2.5 py-0.5'>
                            Archived included
                          </span>
                        )}
                        <button
                          className='link link-hover link-primary text-xs font-semibold px-1'
                          onClick={() => valt.clearFilters()}
                        >
                          Clear all
                        </button>
                      </div>
                    )}
                  </div>

                  {events.length === 0 && (
                    <div className={`${panel} flex flex-col items-center text-center gap-3 p-8 sm:p-10`}>
                      <div className='grid place-items-center size-12 rounded-full bg-slate-100 text-base-content/70'>
                        <Icon name='magnifying-glass' className='size-6' />
                      </div>
                      <h2 className='text-lg font-semibold'>No matching events</h2>
                      <p className='text-sm text-base-content/70 max-w-md'>
                        {snap.tags.length > 1
                          ? 'No event has all of the selected tags. Try unselecting a tag, clearing your search or including archived events.'
                          : 'No events match your search or selected tag. Try clearing a filter or including archived events.'}
                      </p>
                      <button className={`${plainButton} mt-2`} onClick={() => valt.clearFilters()}>
                        Reset filters
                      </button>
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

        {/* The filters on screens too narrow for the rail. */}
        <dialog ref={filtersRef} className='modal modal-end' aria-label='Filters'>
          <div className='modal-box h-full max-h-none w-full max-w-xs rounded-none flex flex-col gap-6'>
            <div className='flex items-center justify-between'>
              <h2 className='text-lg font-semibold'>Filters</h2>
              <button
                className='btn btn-ghost btn-square'
                aria-label='Close filters'
                onClick={() => filtersRef.current?.close()}
              >
                <Icon name='x-mark' className='size-5' />
              </button>
            </div>
            <div className='flex flex-col gap-6 flex-1 overflow-y-auto'>
              <FilterControls />
            </div>
            <button className='btn btn-primary' onClick={() => filtersRef.current?.close()}>
              Done
            </button>
          </div>
          <form method='dialog' className='modal-backdrop'>
            <button>Close</button>
          </form>
        </dialog>
      </TagColorsContext.Provider>
    </EventsValtContext.Provider>
  );
});

Events.displayName = 'Events';
