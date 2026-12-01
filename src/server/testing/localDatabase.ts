// Shared by the `*.db.test.ts` files: they run against POSTGRES_URL only when it's a database on this machine
// (`mise run db` locally, the Postgres service container in CI). The Railway tunnels are on localhost too, so
// their ports (15432 staging, 15433 production) are refused. Without such a database the tests skip, except in
// CI, which must run every one of them, so there a missing database fails the run instead.
const TUNNEL_PORTS = ['15432', '15433'];

export function isLocalDatabase(postgresUrl = process.env.POSTGRES_URL) {
  try {
    const url = new URL(postgresUrl ?? '');
    return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && !TUNNEL_PORTS.includes(url.port);
  } catch {
    return false;
  }
}

export const hasLocalDatabase = isLocalDatabase();

if (process.env.CI && !hasLocalDatabase) {
  throw new Error('CI needs POSTGRES_URL set to a local database to run the database tests');
}
