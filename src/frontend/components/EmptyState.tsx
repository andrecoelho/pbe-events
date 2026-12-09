// A page with nothing to show yet (Questions, Teams): what's missing, and the buttons that start it, in place of the
// toolbar and table.
export const EmptyState = ({ message, children }: { message: string; children: React.ReactNode }) => (
  <div className='flex justify-center pt-24'>
    <div className='surface text-center px-8 py-6 max-w-xl'>
      <p className='text-base-content/80 text-lg mb-4'>{message}</p>
      <div className='flex flex-wrap justify-center gap-2'>{children}</div>
    </div>
  </div>
);
