import { api } from '@/frontend/utils/api';
import { useState } from 'react';
import '../base.css';

import logo from '@/assets/PBE-logo_600px.png';
import { modal } from '../components/Modal';
import { PasswordInput } from '../components/PasswordInput';
import { CreateAccountModal } from './CreateAccountModal';
import { ForgotPasswordModal } from './ForgotPasswordModal';

export function Login() {
  const [error, setError] = useState('');
  const [signingIn, setSigningIn] = useState(false);

  const handleCreateAccount = () => {
    modal.open(<CreateAccountModal />);
  };

  // Starts from the email typed in the login form, if any.
  const handleForgotPassword = () => {
    const email = (document.getElementById('login-email') as HTMLInputElement | null)?.value.trim() ?? '';

    modal.open(<ForgotPasswordModal email={email} />);
  };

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
    <div className='absolute inset-0 flex justify-center items-center'>
      <div className='card card-side shadow-md overflow-hidden'>
        <div className='card-body p-12 glass'>
          <img src={logo} className='w-96 h-64' />
        </div>
        <div className='card-body bg-base-300 place-items-center justify-center p-12 rounded-r-lg'>
          <h1 className='card-title text-2xl mb-8'>PBE Events Login</h1>
          <form onSubmit={handleSubmit} className='grid grid-cols-[auto_1fr] gap-4 max-w-sm mx-auto'>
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
                {signingIn ? <span className='loading loading-spinner loading-sm' /> : 'Login'}
              </button>
            </div>

            <div className='col-span-2 flex flex-col items-center gap-2'>
              <button type='button' className='link link-hover text-sm' onClick={handleForgotPassword}>
                Forgot password?
              </button>
              <button type='button' className='link link-hover text-sm' onClick={handleCreateAccount}>
                Don't have an account? Create one
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

Login.displayName = 'Login';
