import { api } from '@/frontend/utils/api';
import { useRef, useState } from 'react';
import { Icon } from '../components/Icon';
import { AuthLayout } from './AuthLayout';
import { linkTo } from './loginRouter';
import { PasswordInput } from '../components/PasswordInput';
import { suggestEmail } from './emailTypo';

// /signup: the form, then the code emailed to confirm the address (#20). The account is created, and signed in
// (#73), only once the code is right.
export function SignUp() {
  const [email, setEmail] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [password, setPassword] = useState('');
  // A likely typo fix for the email ("…@gmail.com" for "…@gmial.com"), and the address the person said is right.
  const [emailSuggestion, setEmailSuggestion] = useState<string | null>(null);
  const [keptEmail, setKeptEmail] = useState('');
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // 'code' once the confirmation code is emailed.
  const [step, setStep] = useState<'form' | 'code'>('form');
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState('');
  const [codeResent, setCodeResent] = useState(false);
  const [sentAt, setSentAt] = useState('');

  // Validation error states
  const [avatarError, setAvatarError] = useState('');
  const [emailError, setEmailError] = useState('');
  const [firstNameError, setFirstNameError] = useState('');
  const [lastNameError, setLastNameError] = useState('');
  const [passwordError, setPasswordError] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleAvatarClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setAvatarError('');

    // Validate file type
    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    if (!allowedTypes.includes(file.type)) {
      setAvatarError('Invalid file type. Allowed: JPEG, PNG, WebP, GIF');
      return;
    }

    // Validate file size (max 500KB)
    const maxSize = 500 * 1024;
    if (file.size > maxSize) {
      setAvatarError('The picture must be smaller than 500 KB.');
      return;
    }

    setAvatarFile(file);

    // Create preview
    const reader = new FileReader();
    reader.addEventListener('load', () => {
      setAvatarPreview(reader.result as string);
    });
    reader.readAsDataURL(file);

    // Reset input so the same file can be selected again
    e.target.value = '';
  };

  const handleRemoveAvatar = () => {
    setAvatarFile(null);
    setAvatarPreview(null);
  };

  // Shows a suggestion when the email's domain looks mistyped, unless the person already kept this address.
  const checkEmail = () => {
    const trimmed = email.trim();
    const suggestion = trimmed === keptEmail ? null : suggestEmail(trimmed);

    setEmailSuggestion(suggestion);

    return suggestion !== null;
  };

  const handleUseSuggestion = () => {
    setEmail(emailSuggestion!);
    setEmailSuggestion(null);
  };

  const handleKeepEmail = () => {
    setKeptEmail(email.trim());
    setEmailSuggestion(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // Clear all errors
    setEmailError('');
    setFirstNameError('');
    setLastNameError('');
    setPasswordError('');

    let hasError = false;

    if (!email.trim()) {
      setEmailError('Email is required');
      hasError = true;
    }

    if (!firstName.trim()) {
      setFirstNameError('First name is required');
      hasError = true;
    }

    if (!lastName.trim()) {
      setLastNameError('Last name is required');
      hasError = true;
    }

    if (!password) {
      setPasswordError('Password is required');
      hasError = true;
    } else if (password.length < 8) {
      setPasswordError('Password must be at least 8 characters');
      hasError = true;
    }

    if (hasError) return;

    // Asks once about a likely typo before sending the code.
    if (checkEmail()) return;

    setSaving(true);

    // A code that still works for this email is reopened rather than sent again.
    const sent = await sendCode(false);

    setSaving(false);

    if (sent) {
      setCode('');
      setCodeError('');
      setCodeResent(false);
      setStep('code');
    }
  };

  // Emails a confirmation code (a new one when `resend`). Errors go next to the email field, or the code field once
  // it's shown.
  const sendCode = async (resend: boolean) => {
    const result = await api<{ sentAt: string; sent: boolean }>('/api/signup/code', {
      method: 'POST',
      json: { email: email.trim(), resend }
    });

    if (result.ok) {
      setSentAt(result.data.sentAt);
    }

    if (!result.ok) {
      if (step === 'code' && !result.error.toLowerCase().includes('in use')) {
        setCodeError(result.error);
      } else {
        setEmailError(result.error);
        setStep('form');
      }
    }

    return result.ok;
  };

  const handleResendCode = async () => {
    setCodeError('');
    setSaving(true);

    if (await sendCode(true)) {
      setCode('');
      setCodeResent(true);
    }

    setSaving(false);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();

    setCodeError('');

    if (!/^\d{6}$/.test(code.replace(/\s/g, ''))) {
      setCodeError('Enter the 6-digit code from the email.');
      return;
    }

    setSaving(true);

    try {
      const formData = new FormData();
      formData.append('email', email.trim());
      formData.append('firstName', firstName.trim());
      formData.append('lastName', lastName.trim());
      formData.append('password', password);
      formData.append('code', code.replace(/\s/g, ''));

      if (avatarFile) {
        formData.append('avatar', avatarFile);
      }

      const result = await api('/api/signup', { method: 'POST', body: formData });

      if (result.ok) {
        // Signup signed the new account in (#73).
        location.assign('/app');
        return;
      } else if (result.error.toLowerCase().includes('code')) {
        setCodeError(result.error);
      } else {
        // Server-side validation errors go back to the form, next to the field they're about.
        if (result.error.toLowerCase().includes('email')) {
          setEmailError(result.error);
        } else {
          setPasswordError(result.error);
        }

        setStep('form');
      }
    } finally {
      setSaving(false);
    }
  };

  const initials = firstName && lastName ? `${firstName.charAt(0)}${lastName.charAt(0)}`.toUpperCase() : '';

  if (step === 'code') {
    return (
      <AuthLayout title='Confirm your email' wide>
        <form onSubmit={handleCreate} className='flex flex-col gap-4'>
          <p>
            We emailed a 6-digit code to <strong>{email.trim()}</strong>
            {sentAt && ` at ${new Date(sentAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`}. Type
            it below to create your account. It works for 15 minutes.
          </p>

          <fieldset className='form-control w-full'>
            <label className='label text-base-content/80' htmlFor='signup-code'>
              <span className='label-text'>Code</span>
            </label>
            <input
              id='signup-code'
              type='text'
              inputMode='numeric'
              autoComplete='one-time-code'
              maxLength={7}
              className={`input input-bordered w-full text-xl tracking-widest ${codeError ? 'input-error' : ''}`}
              value={code}
              onChange={(e) => {
                setCode(e.target.value);
                setCodeError('');
              }}
              disabled={saving}
              autoFocus
            />
            {codeError && <p className='text-error text-sm mt-1'>{codeError}</p>}
            {codeResent && !codeError && <p className='text-sm mt-1'>We sent a new code. Only the newest one works.</p>}
          </fieldset>

          <p className='text-sm'>
            No email? Check your spam folder, or{' '}
            <button type='button' className='link' onClick={handleResendCode} disabled={saving}>
              send a new code
            </button>
            .
          </p>

          <div className='flex justify-end gap-2'>
            <button type='button' className='btn' onClick={() => setStep('form')} disabled={saving}>
              Back
            </button>
            <button type='submit' className='btn btn-primary' disabled={saving}>
              {saving ? <span className='loading loading-spinner loading-sm' /> : 'Create account'}
            </button>
          </div>
        </form>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title='Create an account' wide>
      <form onSubmit={handleSubmit} className='flex flex-col gap-4'>
        {/* Avatar Section */}
        <fieldset className='flex flex-col gap-2'>
          <div className='flex items-center gap-4'>
            <div className='relative'>
              {avatarPreview ? (
                <div className='avatar'>
                  <div className='w-20 rounded-full'>
                    <img src={avatarPreview} alt='Profile preview' />
                  </div>
                </div>
              ) : (
                <div className='avatar avatar-placeholder'>
                  <div className='bg-neutral text-neutral-content w-20 rounded-full'>
                    <span className='text-xl'>{initials || '?'}</span>
                  </div>
                </div>
              )}
            </div>
            <div className='flex flex-col gap-2'>
              <button type='button' className='btn btn-secondary btn-sm' onClick={handleAvatarClick} disabled={saving}>
                <Icon name='camera' className='size-4' />
                {avatarPreview ? 'Change Photo' : 'Upload Photo'}
              </button>
              {avatarPreview && (
                <button
                  type='button'
                  className='btn btn-ghost btn-sm text-error'
                  onClick={handleRemoveAvatar}
                  disabled={saving}
                >
                  <Icon name='trash' className='size-4' />
                  Remove
                </button>
              )}
              <input
                ref={fileInputRef}
                type='file'
                accept='image/jpeg,image/png,image/webp,image/gif'
                onChange={handleFileChange}
                className='hidden'
              />
            </div>
          </div>
          {avatarError && <p className='text-error text-sm'>{avatarError}</p>}
        </fieldset>

        {/* Email */}
        <fieldset className='form-control w-full'>
          <label className='label text-base-content/80' htmlFor='signup-email'>
            <span className='label-text'>Email</span>
          </label>
          <input
            id='signup-email'
            type='email'
            className={`input input-bordered w-full ${emailError ? 'input-error' : ''}`}
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setEmailError('');
              setEmailSuggestion(null);
            }}
            onBlur={() => email.trim() && checkEmail()}
            autoComplete='email'
            disabled={saving}
          />
          {emailError && <p className='text-error text-sm mt-1'>{emailError}</p>}
          {emailSuggestion && (
            <div role='alert' className='alert alert-warning mt-2 flex flex-wrap'>
              <span>
                Did you mean <strong>{emailSuggestion}</strong>?
              </span>
              <div className='flex gap-2'>
                <button type='button' className='btn btn-sm' onClick={handleUseSuggestion}>
                  Use it
                </button>
                <button type='button' className='btn btn-sm btn-ghost' onClick={handleKeepEmail}>
                  No, mine is right
                </button>
              </div>
            </div>
          )}
        </fieldset>

        {/* Name Fields */}
        <div className='flex gap-4'>
          <fieldset className='form-control flex-1'>
            <label className='label text-base-content/80' htmlFor='signup-first-name'>
              <span className='label-text'>First Name</span>
            </label>
            <input
              id='signup-first-name'
              type='text'
              className={`input input-bordered w-full ${firstNameError ? 'input-error' : ''}`}
              value={firstName}
              onChange={(e) => {
                setFirstName(e.target.value);
                setFirstNameError('');
              }}
              disabled={saving}
            />
            {firstNameError && <p className='text-error text-sm mt-1'>{firstNameError}</p>}
          </fieldset>

          <fieldset className='form-control flex-1'>
            <label className='label text-base-content/80' htmlFor='signup-last-name'>
              <span className='label-text'>Last Name</span>
            </label>
            <input
              id='signup-last-name'
              type='text'
              className={`input input-bordered w-full ${lastNameError ? 'input-error' : ''}`}
              value={lastName}
              onChange={(e) => {
                setLastName(e.target.value);
                setLastNameError('');
              }}
              disabled={saving}
            />
            {lastNameError && <p className='text-error text-sm mt-1'>{lastNameError}</p>}
          </fieldset>
        </div>

        {/* Password */}
        <fieldset className='form-control w-full'>
          <label className='label text-base-content/80' htmlFor='signup-password'>
            <span className='label-text'>Password</span>
          </label>
          <PasswordInput
            id='signup-password'
            className={`input-bordered w-full ${passwordError ? 'input-error' : ''}`}
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              setPasswordError('');
            }}
            placeholder='At least 8 characters'
            autoComplete='new-password'
            disabled={saving}
          />
          {passwordError && <p className='text-error text-sm mt-1'>{passwordError}</p>}
        </fieldset>

        <button type='submit' className='btn btn-primary' disabled={saving}>
          {saving ? <span className='loading loading-spinner loading-sm' /> : 'Continue'}
        </button>
        <a className='link link-hover text-sm self-center' {...linkTo('/app')}>
          Already have an account? Sign in
        </a>
      </form>
    </AuthLayout>
  );
}

SignUp.displayName = 'SignUp';
