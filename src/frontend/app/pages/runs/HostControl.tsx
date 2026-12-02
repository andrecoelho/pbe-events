import { describeController, isInControl, useRunValt } from '@/frontend/app/pages/runs/runValt';
import { confirmModal } from '@/frontend/components/ConfirmModal';
import { Icon } from '@/frontend/components/Icon';
import { useSnapshot } from 'valtio';

// One controlling host (#93): whether this device controls the run or observes it, who is in control, and Take
// control, which is always there for an observer (usually because the device in control died or lost its connection).
export const HostControl = () => {
  const valt = useRunValt();
  const snap = useSnapshot(valt.store);

  if (!snap.hostId) {
    return null;
  }

  if (isInControl(snap)) {
    return (
      <div role='status' aria-label='Run control' className='flex items-center gap-2 mb-2 text-sm'>
        <span className='badge badge-success badge-sm'>In control</span>
        This device runs the event. Other host devices only observe.
      </div>
    );
  }

  const controller = snap.controller;

  const handleTakeControl = async () => {
    // With nobody in control there's no one to take it from, so no need to ask.
    if (
      controller &&
      !(await confirmModal.open(
        `Take control of the run from ${describeController(controller)}? That device will only observe.`
      ))
    ) {
      return;
    }

    await valt.takeControl();
  };

  return (
    <div role='status' aria-label='Run control' className='alert alert-info alert-soft mb-2 py-2'>
      <Icon name='information-circle' className='size-5' />
      <div>
        <div className='font-semibold'>Observing</div>
        <div className='text-sm'>
          {controller
            ? `${describeController(controller)} is in control of the run.`
            : 'No device is in control of the run.'}
        </div>
        {controller && <div className='text-sm'>Browse freely: nothing here changes it.</div>}
      </div>
      <button className='btn btn-sm btn-primary' onClick={handleTakeControl}>
        Take control
      </button>
    </div>
  );
};
