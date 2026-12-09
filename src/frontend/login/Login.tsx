import { api } from '@/frontend/utils/api';
import { useState } from 'react';
import '../base.css';

import { PasswordInput } from '../components/PasswordInput';
import { AuthLayout } from './AuthLayout';
import { FORGOT_PASSWORD_PATH, linkTo, SIGNUP_PATH } from './loginRouter';

export function Login() {
  const [error, setError] = useState('');
  const [signingIn, setSigningIn] = useState(false);

  // Forgot password starts from the email typed here, if any.
  const typedEmail = () => ({
    email: (document.getElementById('login-email') as HTMLInputElement | null)?.value.trim() ?? ''
  });

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();

    const form = event.target as HTMLFormElement;
    const formData = new FormData(form);
    const email = (formData.get('email') as string).trim();
    const password = formData.get('password') as string;

    setError('');
    setSigningIn(true);

    const result = await api('/api/login', { method: 'POST', json: { email, password } });

    if (result.ok) {
      location.reload();
    } else {
      setError(result.error);
      setSigningIn(false);
    }
  };

  return (
    <AuthLayout title='Sign in'>
      <form onSubmit={handleSubmit} className='grid grid-cols-[auto_1fr] gap-4'>
        <label htmlFor='login-email' className='self-center text-right'>
          Email:
        </label>
        <input
          id='login-email'
          type='email'
          name='email'
          className='input bg-base-300'
          autoComplete='username'
          onChange={() => setError('')}
          required
        />

        <label htmlFor='login-password' className='self-start mt-2.5 text-right'>
          Password:
        </label>
        <PasswordInput
          id='login-password'
          name='password'
          className='bg-base-300'
          autoComplete='current-password'
          onChange={() => setError('')}
          required
        />

        {error && (
          <div role='alert' className='alert alert-error col-span-2'>
            {error}
          </div>
        )}

        <div className='col-span-2'>
          <button type='submit' className='btn btn-primary w-full' disabled={signingIn}>
            {signingIn ? <span className='loading loading-spinner loading-sm' /> : 'Sign in'}
          </button>
        </div>

        <div className='col-span-2 flex flex-col items-center gap-2'>
          <a className='link link-hover text-sm' {...linkTo(FORGOT_PASSWORD_PATH, typedEmail)}>
            Forgot password?
          </a>
          <a className='link link-hover text-sm' {...linkTo(SIGNUP_PATH)}>
            Don’t have an account? Create one
          </a>
        </div>
      </form>
    </AuthLayout>
  );
}

Login.displayName = 'Login';
