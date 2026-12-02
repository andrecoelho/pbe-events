import { HostMessage, JudgeMessage, parseMessage, PresenterMessage, TeamMessage } from '@/server/webSocketMessages';
import { describe, expect, test } from 'bun:test';

const frame = (value: unknown) => JSON.stringify(value);

describe('parseMessage', () => {
  test('refuses a frame that is not JSON', () => {
    expect(parseMessage(TeamMessage, '{nope')).toEqual({
      ok: false,
      error: 'Message is not valid JSON',
      ack: undefined
    });
  });

  test('accepts the messages the clients send', () => {
    const accepted = [
      [TeamMessage, { type: 'PING', __ACK__: 'a' }],
      [TeamMessage, { type: 'SUBMIT_ANSWER', answer: 'Ten days', __ACK__: 'a' }],
      [TeamMessage, { type: 'SUBMIT_ANSWER', answer: true, __ACK__: 'a' }],
      [TeamMessage, { type: 'SUBMIT_CHALLENGE', questionId: 'q1', challenged: true, __ACK__: 'a' }],
      [HostMessage, { type: 'UPDATE_RUN_STATUS', status: 'in_progress', __ACK__: 'a' }],
      [HostMessage, { type: 'UPDATE_SETTINGS', settings: { gracePeriod: 3, autoLock: false }, __ACK__: 'a' }],
      [HostMessage, { type: 'SET_ACTIVE_ITEM', item: null, __ACK__: 'a' }],
      [HostMessage, { type: 'SET_ACTIVE_ITEM', item: { type: 'slide', id: 's1' } }],
      [HostMessage, { type: 'START_PAUSE_TIMER', seconds: 300 }],
      [HostMessage, { type: 'REMOVE_PAUSE_TIMER' }],
      [HostMessage, { type: 'PAUSE_PAUSE_TIMER' }],
      [HostMessage, { type: 'RESUME_PAUSE_TIMER' }],
      [HostMessage, { type: 'REPLACE_PAUSE_SLIDE' }],
      [HostMessage, { type: 'SET_ACTIVE_ITEM', item: { type: 'question', id: 'q1', phase: 'prompt' } }],
      [HostMessage, { type: 'SET_ACTIVE_ITEM', item: { type: 'question', id: 'q1', phase: 'answer' } }],
      [HostMessage, { type: 'SET_QUESTION_LOCKED', questionId: 'q1', locked: true }],
      [HostMessage, { type: 'START_TIMER' }],
      [HostMessage, { type: 'START_TIMER', seconds: 45 }],
      [HostMessage, { type: 'REMOVE_TIMER' }],
      [HostMessage, { type: 'PAUSE_TIMER' }],
      [HostMessage, { type: 'END_TIMER' }],
      [HostMessage, { type: 'RESUME_TIMER' }],
      [JudgeMessage, { type: 'UPDATE_POINTS', questionId: 'q1', answerId: 'a1', points: 2, __ACK__: 'a' }],
      [JudgeMessage, { type: 'UPDATE_POINTS', answerId: 'a1', points: null }],
      [JudgeMessage, { type: 'MARK_QUESTION_GRADED', questionId: 'q1', answerIds: ['a1', 'a2'] }],
      [JudgeMessage, { type: 'LOCK_QUESTION', questionId: 'q1', __ACK__: 'a' }],
      [JudgeMessage, { type: 'MARK_QUESTION_GRADED', questionId: 'q1', answerIds: [] }],
      [PresenterMessage, { type: 'PING', __ACK__: 'a' }]
    ] as const;

    for (const [schema, message] of accepted) {
      expect(parseMessage(schema, frame(message))).toMatchObject({ ok: true });
    }
  });

  test('refuses wrong shapes, keeping the ACK id', () => {
    const refused = [
      [TeamMessage, { type: 'UPDATE_POINTS', answerId: 'a1', points: 2, __ACK__: 'x' }],
      [TeamMessage, { type: 'SUBMIT_ANSWER', answer: 42, __ACK__: 'x' }],
      [TeamMessage, { type: 'SUBMIT_ANSWER', answer: 'a'.repeat(2001), __ACK__: 'x' }],
      [HostMessage, { type: 'UPDATE_RUN_STATUS', status: 'deleted', __ACK__: 'x' }],
      [HostMessage, { type: 'UPDATE_SETTINGS', settings: { gracePeriod: -1 }, __ACK__: 'x' }],
      [JudgeMessage, { type: 'LOCK_QUESTION', __ACK__: 'x' }],
      [HostMessage, { type: 'SET_ACTIVE_ITEM', item: { type: 'question', id: 'q1' }, __ACK__: 'x' }],
      [HostMessage, { type: 'SET_ACTIVE_ITEM', item: { type: 'question', id: 'q1', phase: 'graded' }, __ACK__: 'x' }],
      // Pages no longer send the item itself (#95).
      [
        HostMessage,
        { type: 'SET_ACTIVE_ITEM', activeItem: { type: 'slide', id: 's1', number: 1, content: 'T' }, __ACK__: 'x' }
      ],
      // The title screen and slides by number are gone (#25); a pause countdown is 1 s to 99:59.
      [HostMessage, { type: 'SET_ACTIVE_ITEM', item: { type: 'title' }, __ACK__: 'x' }],
      [HostMessage, { type: 'SET_ACTIVE_ITEM', item: { type: 'slide', number: 1 }, __ACK__: 'x' }],
      [HostMessage, { type: 'START_PAUSE_TIMER', seconds: 0, __ACK__: 'x' }],
      [HostMessage, { type: 'START_PAUSE_TIMER', seconds: 6000, __ACK__: 'x' }],
      [JudgeMessage, { type: 'UPDATE_POINTS', answerId: 'a1', points: 'lots', __ACK__: 'x' }],
      [JudgeMessage, { type: 'UPDATE_POINTS', answerId: 'a1', points: 1.5, __ACK__: 'x' }],
      [JudgeMessage, { type: 'SET_QUESTION_LOCKED', questionId: 'q1', locked: true, __ACK__: 'x' }],
      // The per-question mark is gone (#106): Mark graded names the answers it grades.
      [JudgeMessage, { type: 'SET_QUESTION_GRADED', questionId: 'q1', graded: true, __ACK__: 'x' }],
      [JudgeMessage, { type: 'MARK_QUESTION_GRADED', questionId: 'q1', __ACK__: 'x' }],
      [PresenterMessage, { type: 'SET_ACTIVE_ITEM', item: null, __ACK__: 'x' }]
    ] as const;

    for (const [schema, message] of refused) {
      expect(parseMessage(schema, frame(message))).toMatchObject({ ok: false, ack: 'x' });
    }
  });

  test('turns a true/false answer into the text that is saved', () => {
    expect(parseMessage(TeamMessage, frame({ type: 'SUBMIT_ANSWER', answer: false }))).toEqual({
      ok: true,
      message: { type: 'SUBMIT_ANSWER', answer: 'false' }
    });
  });

  test('names the bad field', () => {
    const result = parseMessage(JudgeMessage, frame({ type: 'UPDATE_POINTS', answerId: 'a1', points: 'lots' }));

    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toStartWith('Invalid message (points): ');
  });
});
