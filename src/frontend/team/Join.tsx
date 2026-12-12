// Where a team joins its event (#44): typing the team's code at /join, or opening the link /join/K7P4QX.
// The server remembers this device in a cookie, then the team screen opens. An event's presenter code (#117) opens
// its presenter screen instead.
import { Icon } from '@/frontend/components/Icon';
import { rememberedJoinCode, rememberJoinCode } from '@/frontend/team/rememberedJoinCode';
import { api } from '@/frontend/utils/api';
import { formatJoinCode, formatJoinCodeInput, normalizeJoinCode } from '@/joinCode';
import logo from '@/assets/PBE-logo_600px.png';
import { useEffect, useRef, useState } from 'react';
import '../base.css';

type Joined = { kind: 'team' } | { kind: 'presenter'; event: { id: string } };

async function join(code: string) {
  return await api<Joined>('/api/join', { method: 'POST', json: { code } });
}

// The code in a /join/K7P4QX link, as stored ('K7P4QX'), or null.
function codeFromPath() {
  return normalizeJoinCode(decodeURIComponent(window.location.pathname.split('/')[2] ?? ''));
}

// The link's code, else the one this device last joined with (#110), filled in for one click, as shown ('K7P-4QX').
function initialCode() {
  const code = codeFromPath() ?? normalizeJoinCode(rememberedJoinCode() ?? '');

  return code ? formatJoinCode(code) : '';
}

export const Join = () => {
  const [code, setCode] = useState(initialCode);
  const [error, setError] = useState('');
  const [joining, setJoining] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const autoJoined = useRef(false);

  const submit = async (value: string) => {
    setJoining(true);
    setError('');

    const result = await join(value);

    if (result.ok && result.data.kind === 'presenter') {
      window.location.replace(`/event-run/presenter?eventId=${encodeURIComponent(result.data.event.id)}`);
      return;
    }

    if (result.ok) {
      rememberJoinCode(value);
      window.location.replace('/event-run/team');
      return;
    }

    setJoining(false);
    setError(result.error);
    inputRef.current?.focus();
  };

  // A /join/K7P4QX link joins straight away.
  useEffect(() => {
    const linkCode = codeFromPath();

    if (linkCode && !autoJoined.current) {
      autoJoined.current = true;
      void submit(linkCode);
    }
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submit(code);
  };

  return (
    <div className='fixed inset-0 flex justify-center items-center bg-primary p-4'>
      <form className='card bg-base-100 shadow-xl w-full max-w-md' onSubmit={handleSubmit}>
        <div className='card-body items-center text-center gap-4'>
          <img src={logo} className='h-24' alt='Pathfinder Bible Experience' />
          <h1 className='card-title text-2xl'>Join your team</h1>
          <p className='text-base-content/70'>Enter the team or presenter code from your host.</p>
          <input
            ref={inputRef}
            className='input input-lg w-full text-center font-mono text-3xl tracking-widest uppercase'
            aria-label='Join code'
            placeholder='K7P-4QX'
            autoFocus
            autoComplete='off'
            autoCapitalize='characters'
            spellCheck={false}
            maxLength={7}
            value={code}
            disabled={joining}
            onChange={(e) => setCode(formatJoinCodeInput(e.target.value))}
          />
          {error && (
            <div role='alert' className='alert alert-error alert-soft w-full text-left'>
              <Icon name='x-circle' className='size-5' />
              <span>{error}</span>
            </div>
          )}
          <button className='btn btn-primary btn-lg w-full' disabled={joining || !code.trim()}>
            {joining ? <span className='loading loading-spinner' /> : 'Join'}
          </button>
        </div>
      </form>
    </div>
  );
};

Join.displayName = 'Join';
