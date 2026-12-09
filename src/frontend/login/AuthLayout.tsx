import logo from '@/assets/PBE-logo_600px.png';
import type { ReactNode } from 'react';

// The signed-out pages' frame: the PBE logo beside the page's form (the logo is left out on narrow screens).
export function AuthLayout({ title, wide, children }: { title: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className='min-h-dvh flex justify-center items-center p-4'>
      <div className='card md:card-side shadow-md overflow-hidden w-full md:w-auto max-w-4xl'>
        <div className='card-body p-12 glass hidden md:flex justify-center'>
          <img src={logo} alt='Pathfinder Bible Experience' className='w-96 h-64 object-contain' />
        </div>
        <div className={`card-body bg-base-300 justify-center p-8 md:p-12 ${wide ? 'md:w-lg' : 'md:w-md'}`}>
          <h1 className='card-title text-2xl mb-4'>{title}</h1>
          {children}
        </div>
      </div>
    </div>
  );
}

AuthLayout.displayName = 'AuthLayout';
