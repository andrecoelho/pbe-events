import { api } from '@/frontend/utils/api';
import { useState, type FormEvent } from 'react';
import { modal } from '../components/Modal';

// Emails a link to choose a new password (#20). The answer is the same whether or not the email has an account.
export function ForgotPasswordModal({ email: initialEmail = '' }: { email?: string }) {
  const [email, setEmail] = useState(initialEmail);
  const [sentTo, setSentTo] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();

    setError('');
    setSending(true);

    const address = email.trim();
    const result = await api('/api/password-reset/request', { method: 'POST', json: { email: address } });

    setSending(false);

    if (result.ok) {
      setSentTo(address);
    } else {
      setError(result.error);
    }
  };

  return (
    <div className='modal-box max-w-md'>
      <h3 className='font-bold text-lg mb-4'>Forgot your password?</h3>
      {sentTo ? (
        <div className='flex flex-col gap-3'>
          <p>
            If <strong>{sentTo}</strong> has an account, we’ve emailed it a link to choose a new password. The link
            works for 1 hour.
          </p>
          <p>Nothing after a few minutes? Check your spam folder and that the email is the one you signed up with.</p>
          <div className='modal-action'>
            <button type='button' className='btn btn-primary' onClick={() => modal.close()}>
              OK
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className='flex flex-col gap-3'>
          <p>Enter the email you signed up with, and we’ll send you a link to choose a new password.</p>
          <label className='floating-label'>
            <span>Email</span>
            <input
              type='email'
              className='input w-full'
              placeholder='Email'
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setError('');
              }}
              autoComplete='username'
              required
              autoFocus
            />
          </label>
          {error && (
            <div role='alert' className='alert alert-error'>
              {error}
            </div>
          )}
          <div className='modal-action'>
            <button type='button' className='btn' onClick={() => modal.close()} disabled={sending}>
              Cancel
            </button>
            <button type='submit' className='btn btn-primary' disabled={sending}>
              {sending ? <span className='loading loading-spinner loading-sm' /> : 'Send link'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

ForgotPasswordModal.displayName = 'ForgotPasswordModal';
