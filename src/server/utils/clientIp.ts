import type { Server } from 'bun';

// The client's address. Railway's proxy sends it in X-Real-IP; locally it's the socket's address.
export function requestIp(req: Request, server: Server<unknown>) {
  return req.headers.get('x-real-ip') ?? server.requestIP(req)?.address ?? 'unknown';
}
