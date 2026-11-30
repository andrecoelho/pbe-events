import type { ApiResult } from '@/frontend/utils/api';

export type SaveStateValue = 'idle' | 'saving' | 'saved' | 'failed';

// "Saving…", "Saved" or "Not saved", beside a click-to-edit table's toolbar.
export const SaveState = ({ state }: { state: SaveStateValue }) => {
  if (state === 'idle') {
    return null;
  }

  return (
    <span className={`text-sm ${state === 'failed' ? 'text-error' : 'text-base-content/60'}`} aria-live='polite'>
      {state === 'saving' && 'Saving…'}
      {state === 'saved' && 'Saved'}
      {state === 'failed' && 'Not saved'}
    </span>
  );
};

// Wraps a valt's API calls so every change drives `store.saveState`: saving while any are in flight, then saved,
// or failed if any of them failed.
export function trackSaves(store: { saveState: SaveStateValue }) {
  let saving = 0;
  let failed = false;

  return async <T,>(request: Promise<ApiResult<T>>): Promise<ApiResult<T>> => {
    saving++;
    store.saveState = 'saving';

    const result = await request;

    saving--;
    failed ||= !result.ok;

    if (saving === 0) {
      store.saveState = failed ? 'failed' : 'saved';
      failed = false;
    }

    return result;
  };
}
