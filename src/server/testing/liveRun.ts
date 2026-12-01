// A live run ready to drive in a test: a fresh demo event (testEvent.ts) with its owner on the Run screen (host),
// its admin on the presenter screen, its judge on the Grade screen, and every team joined with its code and
// connected, each having received its first ACTIVE_ITEM.
//
//   const server = await startTestServer();
//   const run = await openLiveRun(server.url, { seconds: 2 });
//   await run.show({ type: 'question', id: run.event.questionIds[0]!, phase: 'prompt' });
//   const ack = await run.teams[0]!.send({ type: 'SUBMIT_ANSWER', answer: 'Ten days' });
//   await run.close();
import type { ActiveItem, ActiveItemRef } from '@/types';
import { ApiClient, joinTeam, LiveClient, signIn } from '@/server/testing/liveClient';
import { createTestEvent, deleteTestEvent, type TestEvent, type TestEventOptions } from '@/server/testing/testEvent';

export type LiveRun = {
  baseUrl: string;
  event: TestEvent;
  // Signed in over HTTP as the event's owner, admin and judge.
  owner: ApiClient;
  admin: ApiClient;
  judgeApi: ApiClient;
  host: LiveClient;
  presenter: LiveClient;
  judge: LiveClient;
  // In team number order, like event.teams.
  teams: LiveClient[];
  // Each team device's cookie (its token), to reconnect as that device.
  teamCookies: string[];
  // The host puts an item on screen (refused items throw); resolves after the ACK.
  show: (item: ActiveItemRef | null) => Promise<void>;
  // Opens question `n` (1-based) for answers.
  openQuestion: (n: number) => Promise<void>;
  // Connects another socket for team `n`'s device (a reload, a reconnect) and waits for its ACTIVE_ITEM.
  reconnectTeam: (n: number) => Promise<LiveClient>;
  // Closes every socket and deletes the event.
  close: () => Promise<void>;
};

export type LiveRunOptions = TestEventOptions & {
  // How many teams join and connect (default all 3).
  teams?: number;
};

export async function openLiveRun(baseUrl: string, options: LiveRunOptions = {}): Promise<LiveRun> {
  const event = await createTestEvent(options);
  const [owner, admin, judgeApi] = await Promise.all([
    signIn(baseUrl, event.owner),
    signIn(baseUrl, event.admin),
    signIn(baseUrl, event.judge)
  ]);
  const clients: LiveClient[] = [];
  const connect = async (role: 'host' | 'presenter' | 'judge' | 'team', cookie: string) => {
    const client = await LiveClient.connect(baseUrl, role, { eventId: event.id, cookie });

    clients.push(client);
    await client.waitFor('ACTIVE_ITEM');

    return client;
  };

  const host = await connect('host', owner.cookie!);
  const presenter = await connect('presenter', admin.cookie!);
  const judge = await connect('judge', judgeApi.cookie!);
  const teamCookies: string[] = [];
  const teams: LiveClient[] = [];

  for (const team of event.teams.slice(0, options.teams ?? event.teams.length)) {
    const joined = await joinTeam(baseUrl, team.joinCode);

    if (!joined.cookie) {
      throw new Error(`Team ${team.number} couldn't join: ${JSON.stringify(joined.data)}`);
    }

    teamCookies.push(joined.cookie);
    teams.push(await connect('team', joined.cookie));
  }

  const show = async (item: ActiveItemRef | null) => {
    await host.ok({ type: 'SET_ACTIVE_ITEM', item });
  };

  return {
    baseUrl,
    event,
    owner,
    admin,
    judgeApi,
    host,
    presenter,
    judge,
    teams,
    teamCookies,
    show,
    openQuestion: (n) => show({ type: 'question', id: event.questionIds[n - 1]!, phase: 'prompt' }),
    reconnectTeam: (n) => connect('team', teamCookies[n - 1]!),
    close: async () => {
      for (const client of clients) client.close();
      await deleteTestEvent(event);
    }
  };
}

// The active item a client got last, narrowed to an open question (throws otherwise), for checking its fields.
export function promptItem(client: LiveClient) {
  const item = client.latest('ACTIVE_ITEM')?.activeItem;

  if (item?.type !== 'question' || item.phase !== 'prompt') {
    throw new Error(`Expected an open question, got ${JSON.stringify(item)}`);
  }

  return item;
}

// Matches an ACTIVE_ITEM for question `id` in `phase`, plus whatever else `also` checks.
export const isItem =
  (
    id: string,
    phase: 'reading' | 'prompt' | 'answer',
    also: (item: ActiveItem & { type: 'question' }) => boolean = () => true
  ) =>
  (message: { activeItem: ActiveItem | null }) =>
    message.activeItem?.type === 'question' &&
    message.activeItem.id === id &&
    message.activeItem.phase === phase &&
    also(message.activeItem);
