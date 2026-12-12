// Teams join an event with their team's code (#44). The device that joins gets a private token in an HttpOnly
// cookie, which the team's WebSocket sends. A device holds its team only while it's connected (#110): another device
// is refused while the team has an open socket, and otherwise takes the team over (the old token stops working).
// An event's presenter code (#117) opens its presenter screen instead: any number of devices, each remembering the
// code in an HttpOnly cookie that the presenter's WebSocket sends.
import { json, rateLimit } from '@/server/http/middleware';
import { conflict, notFound, route } from '@/server/http/route';
import {
  claimTeamDevice,
  getTeamByJoinCode,
  hashDeviceToken,
  newDeviceToken,
  TEAM_TOKEN_COOKIE
} from '@/server/services/teams';
import { getEventByPresenterCode, PRESENTER_CODE_COOKIE } from '@/server/services/runs';
import type { Routes } from '@/server/types';
import type { WebSocketServer } from '@/server/webSocket';
import { getCookie, httpOnlyCookie } from '@/server/utils/cookies';
import { apiData } from '@/server/utils/responses';
import { normalizeJoinCode } from '@/joinCode';
import { z } from 'zod';

// A year (about the most browsers keep a cookie): the token only stops working when another device takes the team.
const TEAM_TOKEN_MAX_AGE = 365 * 24 * 60 * 60;

const JoinRequest = z.object({ code: z.string({ error: 'Enter your team code' }) });

const unknownCode = () => notFound('That code doesn’t match any team or presenter screen. Check it and try again.');

// wsServer: whether the team has an open socket.
export const createJoinRoutes = (wsServer: WebSocketServer): Routes => ({
  '/api/join': {
    // Generous, since a whole venue can share one address; codes have about 887 million values.
    POST: route(rateLimit({ limit: 60, windowMs: 60_000 }), json(JoinRequest), async ({ req, body }) => {
      const code = normalizeJoinCode(body.code);

      if (!code) {
        throw unknownCode();
      }

      const team = await getTeamByJoinCode(code);

      if (!team) {
        const event = await getEventByPresenterCode(code);

        if (!event) {
          throw unknownCode();
        }

        return apiData(
          { kind: 'presenter', event: { id: event.id, name: event.name } },
          { 'Set-Cookie': httpOnlyCookie(PRESENTER_CODE_COOKIE, code, ` Max-Age=${TEAM_TOKEN_MAX_AGE}`) }
        );
      }

      const joined = { kind: 'team', event: { name: team.event_name }, team: { number: team.number, name: team.name } };
      const heldToken = getCookie(req, TEAM_TOKEN_COOKIE);

      // This device already holds the team (it opened the link again).
      if (heldToken && team.device_token_hash === hashDeviceToken(heldToken)) {
        return joined;
      }

      const token = newDeviceToken();

      // One Bun process, so the team can't connect between this check and the claim (#110).
      if (wsServer.isTeamConnected(team.event_id, team.id)) {
        throw conflict(
          `Team ${team.number} is connected on another device. Close it there first, or ask the host to disconnect it.`
        );
      }

      if (!(await claimTeamDevice(team.id, token))) {
        throw unknownCode();
      }

      return apiData(joined, {
        'Set-Cookie': httpOnlyCookie(TEAM_TOKEN_COOKIE, token, ` Max-Age=${TEAM_TOKEN_MAX_AGE}`)
      });
    })
  }
});
