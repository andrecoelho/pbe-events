import { modal } from '../components/Modal';

// What to do about a forgotten password until it can be reset by email (#20): an administrator sends a reset link.
export function ForgotPasswordModal() {
  return (
    <div className='modal-box max-w-md'>
      <h3 className='font-bold text-lg mb-4'>Forgot your password?</h3>
      <div className='flex flex-col gap-3'>
        <p>Passwords can’t be reset by email yet.</p>
        <p>
          Ask a PBE Events administrator for a password reset link, or ask the person who runs your event to pass the
          request on. Tell them the email you signed up with.
        </p>
        <p>The link lets you choose a new password. It works once and signs you out on your other devices.</p>
      </div>
      <div className='modal-action'>
        <button type='button' className='btn btn-primary' onClick={() => modal.close()}>
          OK
        </button>
      </div>
    </div>
  );
}

ForgotPasswordModal.displayName = 'ForgotPasswordModal';
