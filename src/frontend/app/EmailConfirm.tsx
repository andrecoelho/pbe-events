// Confirming the account's email with an emailed code, or changing it to a new one the same way (#20): the banner
// for accounts whose email isn't confirmed, and the pop-up it and Settings open.
import { useAppValt } from '@/frontend/app/appValt';
import { Icon } from '@/frontend/components/Icon';
import { modal } from '@/frontend/components/Modal';
import { api } from '@/frontend/utils/api';
import { useEffect, useState, type FormEvent } from 'react';
import { useSnapshot } from 'valtio';

type CodeSent = { sentAt: string; sent: boolean };

// Pages where nothing should come up in front of a live event.
const LIVE_PAGES = /^\/app\/events\/[^/]+\/(run|grade)\/?$/;

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

// Opens the pop-up; once the email is confirmed, the app shows it as confirmed (and changed, if it was).
export async function openEmailConfirm(appValt: ReturnType<typeof useAppValt>, mode: 'confirm' | 'change') {
  const email = await modal.open<string | undefined>(
    <EmailConfirmModal currentEmail={appValt.store.user.email} mode={mode} />
  );

  if (email) {
    appValt.store.user.email = email;
    appValt.store.user.emailVerified = true;
  }

  return email;
}

export function EmailConfirmBanner({ pathname }: { pathname: string }) {
  const appValt = useAppValt();
  const snap = useSnapshot(appValt.store);

  if (snap.user.emailVerified || LIVE_PAGES.test(pathname)) {
    return null;
  }

  return (
    <div role='status' className='alert alert-warning rounded-none justify-center py-2 z-10 flex-wrap'>
      <Icon name='envelope' className='size-5' />
      <span>
        Confirm your email, <strong>{snap.user.email}</strong>, so you can always get back into your account.
      </span>
      <div className='flex gap-2'>
        <button type='button' className='btn btn-sm' onClick={() => openEmailConfirm(appValt, 'confirm')}>
          Send me a code
        </button>
        <button type='button' className='btn btn-sm btn-ghost' onClick={() => openEmailConfirm(appValt, 'change')}>
          That’s not my email
        </button>
      </div>
    </div>
  );
}

EmailConfirmBanner.displayName = 'EmailConfirmBanner';

// 'confirm' sends a code to the current email straight away; 'change' asks for the new email first. Closes with the
// confirmed email.
export function EmailConfirmModal({ currentEmail, mode }: { currentEmail: string; mode: 'confirm' | 'change' }) {
  const [step, setStep] = useState<'email' | 'code'>(mode === 'confirm' ? 'code' : 'email');
  const [email, setEmail] = useState(mode === 'confirm' ? currentEmail : '');
  const [sentAt, setSentAt] = useState<string | null>(null);
  const [resent, setResent] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Emails a code to `address`, or reopens the one that still works. False when it couldn't, with the reason shown
  // on the email step.
  const requestCode = async (address: string, resend: boolean) => {
    setBusy(true);
    setError('');

    const result = await api<CodeSent>('/api/users/me/email/code', {
      method: 'POST',
      json: { email: address, resend }
    });

    setBusy(false);

    if (!result.ok) {
      setError(result.error);

      if (step === 'code' && !/can’t receive|in use|valid email/.test(result.error)) {
        return false;
      }

      setStep('email');
      return false;
    }

    setSentAt(result.data.sentAt);
    setResent(resend);
    setCode('');
    setStep('code');

    return true;
  };

  // Sends (or reopens) the code once, when the pop-up opens to confirm the current email.
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect
    if (mode === 'confirm') requestCode(currentEmail, false);
    // oxlint-disable-next-line react-hooks/exhaustive-deps, react/exhaustive-effect-dependencies
  }, []);

  const handleEmailSubmit = async (event: FormEvent) => {
    event.preventDefault();

    const address = email.trim();

    setEmail(address);
    await requestCode(address, false);
  };

  const handleCodeSubmit = async (event: FormEvent) => {
    event.preventDefault();

    if (!/^\d{6}$/.test(code.replace(/\s/g, ''))) {
      setError('Enter the 6-digit code from the email.');
      return;
    }

    setBusy(true);
    setError('');

    const result = await api<{ email: string }>('/api/users/me/email', {
      method: 'POST',
      json: { email, code: code.replace(/\s/g, '') }
    });

    setBusy(false);

    if (result.ok) {
      modal.close(result.data.email);
    } else {
      setError(result.error);
    }
  };

  const changing = email.trim().toLowerCase() !== currentEmail.toLowerCase();

  if (step === 'email') {
    const cantReceive = mode === 'confirm' && /can’t receive/.test(error) && email === currentEmail;

    return (
      <div className='modal-box max-w-md'>
        <h3 className='font-bold text-lg mb-4'>{cantReceive ? 'Fix your email' : 'Change your email'}</h3>
        <form onSubmit={handleEmailSubmit} className='flex flex-col gap-4'>
          {cantReceive ? (
            <div role='alert' className='alert alert-error'>
              We can’t send email to {currentEmail}: that address can’t receive mail. Enter the email you use, and we’ll
              send a code there.
            </div>
          ) : (
            <p>
              Enter the email you use. We’ll send a code there, and your email changes once you type it in. Right now
              it’s <strong>{currentEmail}</strong>.
            </p>
          )}
          <label className='floating-label'>
            <span>Email</span>
            <input
              type='email'
              className={`input w-full ${error && !cantReceive ? 'input-error' : ''}`}
              placeholder='Email'
              value={cantReceive ? '' : email}
              onChange={(e) => {
                setEmail(e.target.value);
                setError('');
              }}
              autoComplete='email'
              disabled={busy}
              required
              autoFocus
            />
          </label>
          {error && !cantReceive && <p className='text-error text-sm'>{error}</p>}
          <div className='modal-action'>
            <button type='button' className='btn' onClick={() => modal.close()} disabled={busy}>
              Cancel
            </button>
            <button type='submit' className='btn btn-primary' disabled={busy}>
              {busy ? <span className='loading loading-spinner loading-sm' /> : 'Send code'}
            </button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className='modal-box max-w-md'>
      <h3 className='font-bold text-lg mb-4'>{changing ? 'Confirm your new email' : 'Confirm your email'}</h3>
      <form onSubmit={handleCodeSubmit} className='flex flex-col gap-4'>
        {sentAt ? (
          <p>
            We emailed a 6-digit code to <strong>{email}</strong> at {time(sentAt)}. Type it below; it works for 15
            minutes.
          </p>
        ) : (
          <p className='flex items-center gap-2'>
            <span className='loading loading-spinner loading-sm' /> Sending a code to <strong>{email}</strong>…
          </p>
        )}
        <fieldset className='form-control w-full'>
          <label className='label' htmlFor='email-confirm-code'>
            <span className='label-text'>Code</span>
          </label>
          <input
            id='email-confirm-code'
            type='text'
            inputMode='numeric'
            autoComplete='one-time-code'
            maxLength={7}
            className={`input input-bordered w-full text-xl tracking-widest ${error ? 'input-error' : ''}`}
            value={code}
            onChange={(e) => {
              setCode(e.target.value);
              setError('');
            }}
            disabled={busy || !sentAt}
            autoFocus
          />
          {error && <p className='text-error text-sm mt-1'>{error}</p>}
          {resent && !error && <p className='text-sm mt-1'>We sent a new code. Only the newest one works.</p>}
        </fieldset>
        <p className='text-sm'>
          No email? Check your spam folder, or{' '}
          <button type='button' className='link' onClick={() => requestCode(email, true)} disabled={busy}>
            send a new code
          </button>
          .{' '}
          <button
            type='button'
            className='link'
            onClick={() => {
              setEmail(mode === 'change' ? email : '');
              setError('');
              setStep('email');
            }}
            disabled={busy}
          >
            Use a different email
          </button>
        </p>
        <div className='modal-action'>
          <button type='button' className='btn' onClick={() => modal.close()} disabled={busy}>
            Cancel
          </button>
          <button type='submit' className='btn btn-primary' disabled={busy || !sentAt}>
            {busy ? <span className='loading loading-spinner loading-sm' /> : 'Confirm'}
          </button>
        </div>
      </form>
    </div>
  );
}

EmailConfirmModal.displayName = 'EmailConfirmModal';
