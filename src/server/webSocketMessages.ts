// The messages each kind of live run socket may send, as Zod schemas (see docs/WEBSOCKET_ARCHITECTURE.md).
// webSocket.ts parses every frame with parseMessage() before acting on it.
import type {
  ActiveItemRef,
  HostClientMessage,
  JudgeClientMessage,
  PresenterClientMessage,
  TeamClientMessage
} from '@/types';
import { MAX_PAUSE_SECONDS } from '@/types';
import { RunSettingsUpdateSchema } from '@/runSettings';
import { z } from 'zod';

// Largest frame the server accepts; Bun closes the socket (code 1009) on anything bigger.
// Pages send only small messages (#95: SET_ACTIVE_ITEM names the item instead of carrying it).
export const MAX_MESSAGE_BYTES = 64 * 1024;

const RUN_STATUSES = ['not_started', 'in_progress', 'paused', 'completed'] as const;

const id = z.string().min(1);
const ack = z.string().optional();
// A time in ms since 1970, as the server's clock gives it.
const serverTime = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

// Which item the host shows (#95); the server builds it from the database.
export const ActiveItemRefSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('slide'), id: z.string() }),
  z.object({ type: z.literal('question'), id, phase: z.enum(['reading', 'prompt', 'answer']) })
]);

const Ping = z.object({ type: z.literal('PING'), __ACK__: ack });

export const TeamMessage = z.discriminatedUnion('type', [
  Ping,
  // True/false answers arrive as booleans and are saved as 'true' / 'false'.
  z.object({
    type: z.literal('SUBMIT_ANSWER'),
    answer: z.union([z.string().max(2000), z.boolean().transform(String)]),
    // The question it answers (#50): an answer resent after a reconnect may arrive once the host moved on.
    questionId: id.optional(),
    __ACK__: ack
  }),
  z.object({ type: z.literal('SUBMIT_CHALLENGE'), questionId: id, challenged: z.boolean(), __ACK__: ack }),
  // Away detection (#97): server time in ms.
  z.object({ type: z.literal('AWAY_START'), at: serverTime, __ACK__: ack }),
  z.object({ type: z.literal('AWAY_END'), startedAt: serverTime, endedAt: serverTime, __ACK__: ack })
]);

export const HostMessage = z.discriminatedUnion('type', [
  Ping,
  z.object({ type: z.literal('UPDATE_RUN_STATUS'), status: z.enum(RUN_STATUSES), __ACK__: ack }),
  z.object({ type: z.literal('UPDATE_SETTINGS'), settings: RunSettingsUpdateSchema, __ACK__: ack }),
  z.object({ type: z.literal('SET_ACTIVE_ITEM'), item: ActiveItemRefSchema.nullable(), __ACK__: ack }),
  z.object({ type: z.literal('SET_QUESTION_LOCKED'), questionId: id, locked: z.boolean(), __ACK__: ack }),
  z.object({ type: z.literal('START_TIMER'), seconds: z.number().int().min(1).max(3600).optional(), __ACK__: ack }),
  z.object({ type: z.literal('REMOVE_TIMER'), __ACK__: ack }),
  z.object({ type: z.literal('PAUSE_TIMER'), __ACK__: ack }),
  z.object({ type: z.literal('END_TIMER'), __ACK__: ack }),
  z.object({ type: z.literal('RESUME_TIMER'), __ACK__: ack }),
  z.object({
    type: z.literal('START_PAUSE_TIMER'),
    seconds: z.number().int().min(1).max(MAX_PAUSE_SECONDS),
    __ACK__: ack
  }),
  z.object({ type: z.literal('REMOVE_PAUSE_TIMER'), __ACK__: ack }),
  z.object({ type: z.literal('PAUSE_PAUSE_TIMER'), __ACK__: ack }),
  z.object({ type: z.literal('RESUME_PAUSE_TIMER'), __ACK__: ack }),
  z.object({ type: z.literal('REPLACE_PAUSE_SLIDE'), __ACK__: ack }),
  z.object({ type: z.literal('RELEASE_TEAM_DEVICE'), teamId: id, __ACK__: ack }),
  z.object({ type: z.literal('RENEW_JOIN_CODE'), teamId: id, __ACK__: ack }),
  z.object({ type: z.literal('RESET_AWAY'), teamId: id, __ACK__: ack }),
  z.object({ type: z.literal('TAKE_CONTROL'), __ACK__: ack })
]);

export const JudgeMessage = z.discriminatedUnion('type', [
  Ping,
  z.object({
    type: z.literal('UPDATE_POINTS'),
    answerId: id,
    points: z.number().int().min(0).nullable(),
    __ACK__: ack
  }),
  z.object({
    type: z.literal('MARK_QUESTION_GRADED'),
    questionId: id,
    answerIds: z.array(id).max(1000),
    __ACK__: ack
  }),
  z.object({ type: z.literal('LOCK_QUESTION'), questionId: id, __ACK__: ack })
]);

export const PresenterMessage = z.discriminatedUnion('type', [Ping]);

export type ParsedMessage<T extends z.ZodType> =
  | { ok: true; message: z.infer<T> }
  | { ok: false; error: string; ack: string | undefined };

// Parses a frame against a role's schema. On failure, `ack` is the frame's __ACK__ id when it has one,
// so the sender can still be answered.
export function parseMessage<T extends z.ZodType>(schema: T, raw: string | Buffer): ParsedMessage<T> {
  let json: unknown;

  try {
    json = JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8'));
  } catch {
    return { ok: false, error: 'Message is not valid JSON', ack: undefined };
  }

  const result = schema.safeParse(json);

  if (result.success) {
    return { ok: true, message: result.data };
  }

  const ackId = json && typeof json === 'object' && '__ACK__' in json ? json['__ACK__'] : undefined;
  const issue = result.error.issues[0];
  const path = issue?.path.length ? ` (${issue.path.join('.')})` : '';

  return {
    ok: false,
    error: `Invalid message${path}: ${issue?.message ?? 'unknown error'}`,
    ack: typeof ackId === 'string' ? ackId : undefined
  };
}

// The schemas and the shared types in src/types.ts must agree (#55): what the server accepts fits the types
// the server works with, and every message a page can send (typed by those types) passes its role's schema.
type Assert<T extends true> = T;
export type ActiveItemRefSchemaFitsType = Assert<
  z.infer<typeof ActiveItemRefSchema> extends ActiveItemRef ? true : false
>;
export type TeamMessagesFit = Assert<TeamClientMessage extends z.input<typeof TeamMessage> ? true : false>;
export type HostMessagesFit = Assert<HostClientMessage extends z.input<typeof HostMessage> ? true : false>;
export type JudgeMessagesFit = Assert<JudgeClientMessage extends z.input<typeof JudgeMessage> ? true : false>;
export type PresenterMessagesFit = Assert<
  PresenterClientMessage extends z.input<typeof PresenterMessage> ? true : false
>;
