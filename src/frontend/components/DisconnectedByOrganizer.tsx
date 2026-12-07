import logo from '@/assets/PBE-logo_600px.png';

// Every live screen (run, presenter, grade, results, team) after Disconnect everyone (#100): nothing reconnects until
// the person clicks Reconnect, which reloads the page (also picking up a new deploy) and connects again.
export function DisconnectedByOrganizer() {
  return (
    <div className='fixed inset-0 z-[1000] flex items-center justify-center bg-base-200 p-4'>
      <div role='alert' className='card bg-base-100 shadow-xl w-full max-w-md'>
        <div className='card-body items-center text-center gap-4'>
          <img src={logo} className='h-24' alt='Pathfinder Bible Experience' />
          <h1 className='card-title text-2xl'>Disconnected by an organizer</h1>
          <p className='text-base-content/70'>Wait for the go-ahead, then click Reconnect.</p>
          <button className='btn btn-primary btn-lg w-full' onClick={() => window.location.reload()}>
            Reconnect
          </button>
        </div>
      </div>
    </div>
  );
}

DisconnectedByOrganizer.displayName = 'DisconnectedByOrganizer';
