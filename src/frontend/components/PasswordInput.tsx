import { useState } from 'react';
import { Icon } from './Icon';

type Props = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'className'> & {
  // Classes for the field (daisyUI `input`), such as `w-full` or `input-error`.
  className?: string;
};

// A password field with a button to show what was typed (#74), which catches typos better than a second "confirm"
// field, and a note while Caps Lock is on.
export function PasswordInput({ className = '', onKeyDown, onKeyUp, onBlur, ...props }: Props) {
  const [visible, setVisible] = useState(false);
  const [capsLock, setCapsLock] = useState(false);

  const checkCapsLock = (event: React.KeyboardEvent) => setCapsLock(event.getModifierState('CapsLock'));

  return (
    <div className='flex flex-col gap-1'>
      <label className={`input ${className}`}>
        <input
          {...props}
          type={visible ? 'text' : 'password'}
          autoCapitalize='off'
          autoCorrect='off'
          spellCheck={false}
          onKeyDown={(event) => {
            checkCapsLock(event);
            onKeyDown?.(event);
          }}
          onKeyUp={(event) => {
            checkCapsLock(event);
            onKeyUp?.(event);
          }}
          onBlur={(event) => {
            setCapsLock(false);
            onBlur?.(event);
          }}
        />
        <button
          type='button'
          className='btn btn-ghost btn-xs btn-square -me-1'
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-pressed={visible}
          title={visible ? 'Hide password' : 'Show password'}
          onClick={() => setVisible(!visible)}
        >
          <Icon name={visible ? 'eye-slash' : 'eye'} className='size-5' />
        </button>
      </label>
      {capsLock && <span className='badge badge-warning badge-sm'>Caps Lock is on</span>}
    </div>
  );
}

PasswordInput.displayName = 'PasswordInput';
