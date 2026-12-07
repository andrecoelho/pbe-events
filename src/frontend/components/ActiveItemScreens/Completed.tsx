import logo from '@/assets/PBE-logo_600px.png';

// What every screen shows once the event is completed (#115): the host's completion message.
export const Completed = ({ message }: { message: string }) => {
  return (
    <div className='absolute inset-0 flex flex-col items-center justify-center text-base-100 gap-8 px-10'>
      <img src={logo} className='h-28' />
      <h1 className='text-5xl text-center whitespace-pre-wrap'>{message}</h1>
    </div>
  );
};

Completed.displayName = 'Completed';
