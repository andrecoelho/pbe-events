import { createRoot } from 'react-dom/client';
import { AnnouncementBanner } from '@/frontend/components/AnnouncementBanner';
import { ForgotPassword } from '@/frontend/login/ForgotPassword';
import { Login } from '@/frontend/login/Login';
import { FORGOT_PASSWORD_PATH, SIGNUP_PATH, useLoginPath } from '@/frontend/login/loginRouter';
import { ResetPassword } from '@/frontend/login/ResetPassword';
import { SignUp } from '@/frontend/login/SignUp';
import '../base.css';

// The signed-out page for the URL; any app URL signs in, and signing in reloads it.
function LoginPage() {
  const path = useLoginPath();
  const resetToken = path.match(/^\/reset-password\/([^/]+)/)?.[1];

  if (resetToken) {
    return <ResetPassword token={resetToken} />;
  }

  if (path === SIGNUP_PATH) {
    return <SignUp />;
  }

  if (path === FORGOT_PASSWORD_PATH) {
    return <ForgotPassword />;
  }

  return <Login />;
}

function start() {
  const rootEl = createRoot(document.getElementById('root')!);

  rootEl.render(
    <>
      <LoginPage />
      <div className='absolute top-0 inset-x-0'>
        <AnnouncementBanner />
      </div>
    </>
  );
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', start);
} else {
  start();
}
