import { eventIdFromPath } from '@/eventUrls';
import { confirmModal } from '@/frontend/components/ConfirmModal';
import { CellEditor, useGridEditing } from '@/frontend/components/GridTable';
import { Icon } from '@/frontend/components/Icon';
import { SaveState } from '@/frontend/components/SaveState';
import { toast } from '@/frontend/components/Toast';
import { reportFailure, type Outcome } from '@/frontend/utils/api';
import { useMemo, useRef } from 'react';
import { useSnapshot } from 'valtio';
import './Slides.css';
import { SlidesValt, type Slide } from './slidesValt';

const TITLE = 'title';

const init = () => {
  const valt = new SlidesValt();
  const url = new URL(window.location.href);
  const eventId = eventIdFromPath(url.pathname);

  if (eventId) {
    valt.init(eventId).then((result) => {
      if (!result.ok) {
        toast.show({ message: result.error, type: 'error', persist: true });
      }
    });
  }

  return { valt };
};

export function Slides() {
  const { valt } = useMemo(init, []);
  const snap = useSnapshot(valt.store);
  const tableRef = useRef<HTMLTableElement>(null);

  // Tab past the last slide adds one and starts on it.
  const addSlide = async () => {
    const result = await valt.addSlide();

    reportFailure(result);

    return result.ok ? result.id : null;
  };

  const { editing, setEditing, handleMouseUp, move, close } = useGridEditing(tableRef, addSlide);

  const handleAdd = async () => {
    const id = await addSlide();

    if (id) {
      setEditing({ key: id, caret: 'all' });
    }
  };

  const handleDelete = async (slide: Slide) => {
    if (await confirmModal.open(`Delete slide ${slide.number}?`)) {
      reportFailure(await valt.deleteSlide(slide.id));
    }
  };

  const renderContent = (key: string, text: string, placeholder: string, save: (text: string) => Promise<Outcome>) => (
    <td data-key={key} data-placeholder={placeholder} className={`editable ${editing?.key === key ? 'editing' : ''}`}>
      {editing?.key === key ? (
        <CellEditor
          text={text}
          caret={editing.caret}
          placeholder={placeholder}
          multiline
          onDone={async (value) => reportFailure(await save(value))}
          onClose={() => close(key)}
          onMove={move}
        />
      ) : (
        text
      )}
    </td>
  );

  return (
    <div className='Slides bg-base-100/95 flex-1 relative flex flex-col overflow-auto'>
      <div className='flex-1 min-h-0 flex flex-col p-8 w-full max-w-4xl mx-auto'>
        {snap.initialized && (
          <>
            <div className='flex items-center gap-4 mb-3'>
              <p className='text-sm text-base-content/60'>
                Click a slide to change it. Shift+Enter starts a new line; Tab past the last slide adds one.
              </p>
              <div className='flex-1' />
              <SaveState state={snap.saveState} />
            </div>

            <div className='flex-1 min-h-0 overflow-auto'>
              <table ref={tableRef} className='GridTable table table-sm table-pin-rows' onMouseUp={handleMouseUp}>
                <colgroup>
                  <col className='w-16' />
                  <col />
                  <col className='w-12' />
                </colgroup>
                <thead>
                  <tr>
                    <th className='text-center'>#</th>
                    <th>Content</th>
                    <th>
                      <span className='sr-only'>Delete</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className='muted text-center'>Title</td>
                    {renderContent(TITLE, snap.titleRemarks, 'Opening remarks shown on the title slide', (value) =>
                      valt.saveTitleRemarks(value)
                    )}
                    <td className='col-delete' />
                  </tr>
                  {snap.slides.map((slide) => (
                    <tr key={slide.id}>
                      <td className='text-center'>{slide.number}</td>
                      {renderContent(slide.id, slide.content, 'Slide content', (value) =>
                        valt.saveSlide(slide.id, value)
                      )}
                      <td className='col-delete'>
                        <button
                          type='button'
                          className='btn btn-ghost btn-xs btn-square text-error tooltip tooltip-left tooltip-neutral'
                          data-tip='Delete slide'
                          aria-label={`Delete slide ${slide.number}`}
                          onClick={() => handleDelete(slide)}
                        >
                          <Icon name='trash' className='size-3.5' />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      <footer className='bg-base-200 text-base-content p-4 flex flex-none justify-end shadow-md-top'>
        <button className='btn btn-primary' disabled={!snap.initialized} onClick={handleAdd}>
          <Icon name='plus' className='size-4' />
          Add Slide
        </button>
      </footer>
    </div>
  );
}

Slides.displayName = 'Slides';
