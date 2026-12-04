// Clients for driving a live run in tests, as the pages do: sign in over HTTP, join a team with its code, and
// connect to the live-run WebSocket as host, presenter, judge, results screen or team. See
// docs/WEBSOCKET_ARCHITECTURE.md for the protocol and src/server/liveRun.test.ts for examples.
import type { AckMessage, ServerMessage } from '@/types';

type MessageOf<T extends ServerMessage['type']> = Extract<ServerMessage, { type: T }>;

const TIMEOUT_MS = 5000;

// Every request gets its own client address (the server trusts X-Real-IP from Railway's proxy), so the per-address
// rate limits on joining and signing in never trip across a test run.
const randomIp = () => `10.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}`;

export type ApiResult<T = any> = { status: number; data: T };

// An HTTP client for the API, signed in when it has a cookie.
export class ApiClient {
  constructor(
    readonly baseUrl: string,
    readonly cookie: string | null = null
  ) {}

  async request<T = any>(method: string, path: string, body?: unknown): Promise<ApiResult<T>> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Real-IP': randomIp(),
        ...(this.cookie ? { Cookie: this.cookie } : {})
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await res.text();
    let data: any = text;

    try {
      data = JSON.parse(text);
    } catch {}

    return { status: res.status, data };
  }

  get = <T = any>(path: string) => this.request<T>('GET', path);
  post = <T = any>(path: string, body?: unknown) => this.request<T>('POST', path, body ?? {});
  patch = <T = any>(path: string, body: unknown) => this.request<T>('PATCH', path, body);
  put = <T = any>(path: string, body: unknown) => this.request<T>('PUT', path, body);
  delete = <T = any>(path: string) => this.request<T>('DELETE', path);
}

// Signs in with email and password; the client sends the session cookie.
export async function signIn(baseUrl: string, user: { email: string; password: string }): Promise<ApiClient> {
  const res = await fetch(`${baseUrl}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Real-IP': randomIp() },
    body: JSON.stringify({ email: user.email, password: user.password })
  });

  if (!res.ok) {
    throw new Error(`Sign-in as ${user.email} failed: ${res.status} ${await res.text()}`);
  }

  return new ApiClient(baseUrl, res.headers.get('set-cookie')!.split(';')[0]!);
}

// Joins a team with its code, as /join does. `cookie` is the device's team cookie on success (null when refused);
// pass a device's earlier cookie as `deviceCookie` to join again from that device.
export async function joinTeam(baseUrl: string, code: string, deviceCookie?: string) {
  const res = await fetch(`${baseUrl}/api/join`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Real-IP': randomIp(),
      ...(deviceCookie ? { Cookie: deviceCookie } : {})
    },
    body: JSON.stringify({ code })
  });
  const setCookie = res.headers.get('set-cookie');

  return {
    status: res.status,
    data: (await res.json()) as any,
    cookie: setCookie ? setCookie.split(';')[0]! : (deviceCookie ?? null)
  };
}

export type Role = 'host' | 'presenter' | 'judge' | 'results' | 'team';

// One live-run WebSocket, as a page holds it. `messages` keeps everything the server sent except ACKs.
export class LiveClient {
  readonly messages: ServerMessage[] = [];
  readonly closed: Promise<{ code: number; reason: string }>;
  private acks = new Map<string, (ack: AckMessage) => void>();
  private waiters = new Set<() => void>();
  private nextAck = 1;
  // waitFor only looks at messages from here on (see mark()).
  private from = 0;

  private constructor(readonly ws: WebSocket) {
    ws.addEventListener('message', (e) => {
      const message = JSON.parse(String(e.data)) as ServerMessage | AckMessage;

      if (message.type === 'ACK') {
        this.acks.get(message.id)?.(message);
        this.acks.delete(message.id);
      } else {
        this.messages.push(message);
        for (const wake of this.waiters) wake();
      }
    });
    this.closed = new Promise((resolve) =>
      ws.addEventListener('close', (e) => {
        resolve({ code: e.code, reason: e.reason });
        for (const wake of this.waiters) wake();
      })
    );
  }

  // Opens /event-run/ws?role=… with a cookie (a session for signed-in roles, a team device's cookie for teams).
  static async connect(baseUrl: string, role: Role, options: { eventId?: string; cookie?: string | null } = {}) {
    const query = new URLSearchParams({ role, ...(options.eventId ? { eventId: options.eventId } : {}) });
    const ws = new WebSocket(
      `${baseUrl.replace(/^http/, 'ws')}/event-run/ws?${query}`,
      options.cookie ? ({ headers: { Cookie: options.cookie } } as any) : undefined
    );
    const client = new LiveClient(ws);

    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve());
      ws.addEventListener('error', () => reject(new Error(`WebSocket ${role} failed to open`)));
    });

    return client;
  }

  // Sends a message with an `__ACK__` id, as WebSocketManager does, and resolves with the server's ACK.
  send(message: { type: string; [key: string]: unknown }): Promise<AckMessage> {
    const id = `t${this.nextAck++}`;
    const ack = new Promise<AckMessage>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`No ACK for ${message.type} within ${TIMEOUT_MS} ms`)),
        TIMEOUT_MS
      );

      this.acks.set(id, (a) => {
        clearTimeout(timer);
        resolve(a);
      });
    });

    this.ws.send(JSON.stringify({ ...message, __ACK__: id }));

    return ack;
  }

  // Sends a message and fails unless the server accepted it.
  async ok(message: { type: string; [key: string]: unknown }) {
    const ack = await this.send(message);

    if (!ack.ok) {
      throw new Error(`${message.type} was refused: ${ack.error}`);
    }

    return ack;
  }

  // Resolves once everything the server queued for this socket before now has arrived: the server handles an
  // event's messages in order, so a PING's ACK comes after them. Use it before checking a message did NOT come.
  async sync() {
    await this.send({ type: 'PING' });
  }

  // From now on, waitFor ignores the messages already received.
  mark() {
    this.from = this.messages.length;
  }

  // The first message of `type` (since the last mark()) that matches, waiting for it if needed.
  waitFor<T extends ServerMessage['type']>(
    type: T,
    match: (message: MessageOf<T>) => boolean = () => true,
    timeoutMs = TIMEOUT_MS
  ): Promise<MessageOf<T>> {
    const find = () =>
      this.messages.slice(this.from).find((m): m is MessageOf<T> => m.type === type && match(m as MessageOf<T>));

    return new Promise((resolve, reject) => {
      const found = find();

      if (found) {
        return resolve(found);
      }

      const wake = () => {
        const m = find();

        if (m) {
          done();
          resolve(m);
        } else if (this.ws.readyState === WebSocket.CLOSED) {
          done();
          reject(new Error(`Socket closed while waiting for ${type}; got ${this.describe()}`));
        }
      };
      const timer = setTimeout(() => {
        done();
        reject(new Error(`No matching ${type} within ${timeoutMs} ms; got ${this.describe()}`));
      }, timeoutMs);
      const done = () => {
        clearTimeout(timer);
        this.waiters.delete(wake);
      };

      this.waiters.add(wake);
    });
  }

  // The last message of `type` received, if any.
  latest<T extends ServerMessage['type']>(type: T): MessageOf<T> | undefined {
    return this.messages.findLast((m): m is MessageOf<T> => m.type === type);
  }

  // Every message of `type` since the last mark().
  all<T extends ServerMessage['type']>(type: T): MessageOf<T>[] {
    return this.messages.slice(this.from).filter((m): m is MessageOf<T> => m.type === type);
  }

  private describe() {
    return this.messages
      .slice(this.from)
      .map((m) => m.type)
      .join(', ');
  }

  // `code`: 1001 ("going away") as a browser sends when its page is closed, reloaded or navigated elsewhere.
  close(code?: number) {
    this.ws.close(code);
  }
}
