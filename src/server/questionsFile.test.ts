import { describe, expect, test } from 'bun:test';

import { validateQuestionsData } from '@/server/questionsFile';

describe('validateQuestionsData', () => {
  test('accepts the documented example file', async () => {
    const data = Bun.YAML.parse(await Bun.file(`${import.meta.dir}/../../docs/questions-example.yaml`).text());
    const result = validateQuestionsData(data);

    expect(result.error).toBeUndefined();
    expect(result.valid).toBe(true);
  });

  test('turns a numeric answer into a string', () => {
    const result = validateQuestionsData(
      Bun.YAML.parse(`
languages:
  - code: en
    name: English
questions:
  - type: PG
    maxPoints: 5
    seconds: 30
    translations:
      - lang: en
        prompt: In what year did World War II end?
        answer: 1945
`)
    );

    expect(result.valid).toBe(true);
    expect(result.questions?.[0]?.translations[0]?.answer).toBe('1945');
  });

  test('reads the old PG and PS types as P', () => {
    const question = (type: string) => ({
      type,
      maxPoints: 2,
      seconds: 30,
      translations: [{ lang: 'en', prompt: 'Q?', answer: 'A' }]
    });
    const result = validateQuestionsData({
      languages: [{ code: 'en', name: 'English' }],
      questions: [question('PG'), question('PS'), question('P')]
    });

    expect(result.valid).toBe(true);
    expect(result.questions?.map((q) => q.type)).toEqual(['P', 'P', 'P']);
  });

  describe('True/False answers (one per question)', () => {
    const file = (question: object) => ({
      languages: [
        { code: 'en', name: 'English' },
        { code: 'es', name: 'Spanish' }
      ],
      questions: [{ type: 'TF', maxPoints: 1, seconds: 20, ...question }]
    });
    const prompts = [
      { lang: 'en', prompt: 'True?' },
      { lang: 'es', prompt: '¿Verdad?' }
    ];

    test('takes the answer from the question and leaves the translations without one', () => {
      const result = validateQuestionsData(file({ answer: true, translations: prompts }));

      expect(result.error).toBeUndefined();
      expect(result.questions?.[0]?.answer).toBe(true);
      expect(result.questions?.[0]?.translations.map((t) => t.answer)).toEqual([undefined, undefined]);
    });

    test('still reads older files with the same answer on every translation', () => {
      const result = validateQuestionsData(file({ translations: prompts.map((t) => ({ ...t, answer: false })) }));

      expect(result.error).toBeUndefined();
      expect(result.questions?.[0]?.answer).toBe(false);
      expect(result.questions?.[0]?.translations.map((t) => t.answer)).toEqual([undefined, undefined]);
    });

    test('rejects translations that disagree', () => {
      const result = validateQuestionsData(
        file({
          translations: [
            { ...prompts[0], answer: true },
            { ...prompts[1], answer: false }
          ]
        })
      );

      expect(result.valid).toBe(false);
      expect(result.error).toContain('True/False answers differ (en: true, es: false)');
    });

    test('rejects a translation that disagrees with the question', () => {
      const result = validateQuestionsData(
        file({ answer: true, translations: [prompts[0], { ...prompts[1], answer: false }] })
      );

      expect(result.error).toContain('(the question: true, es: false)');
    });

    test('rejects a question with no answer, or a string one', () => {
      expect(validateQuestionsData(file({ translations: prompts })).error).toContain('needs an answer');
      expect(validateQuestionsData(file({ answer: 'true', translations: prompts })).error).toContain(
        'must be a boolean'
      );
    });

    test('rejects a question-level answer on other types', () => {
      const result = validateQuestionsData({
        languages: [{ code: 'en', name: 'English' }],
        questions: [
          {
            type: 'P',
            answer: true,
            maxPoints: 1,
            seconds: 20,
            translations: [{ lang: 'en', prompt: 'Q?', answer: 'A' }]
          }
        ]
      });

      expect(result.error).toContain('Only True/False questions have an answer on the question');
    });
  });

  describe('Fill in the blank (#14)', () => {
    const file = (translations: object[]) => ({
      languages: [
        { code: 'en', name: 'English' },
        { code: 'es', name: 'Spanish' }
      ],
      questions: [{ type: 'FB', maxPoints: 2, seconds: 30, translations }]
    });

    test('accepts one part per blank in every language', () => {
      const result = validateQuestionsData(
        file([
          { lang: 'en', prompt: '____ and ____', answer: 'Mesach | Abednego' },
          { lang: 'es', prompt: '____ y ____', answer: 'Mesac|Abed-nego' }
        ])
      );

      expect(result.error).toBeUndefined();
    });

    test('rejects an answer with fewer parts than blanks, naming the language', () => {
      const result = validateQuestionsData(
        file([
          { lang: 'en', prompt: '____, ____ and ____', answer: 'Own, one, well-being' },
          { lang: 'es', prompt: '____, ____ y ____', answer: 'a | b | c' }
        ])
      );

      expect(result.error).toContain('Question 1 ("____, ____ and ____") (en): 3 blanks but 1 answer part');
    });

    test('rejects a prompt with no blanks', () => {
      const result = validateQuestionsData(
        file([
          { lang: 'en', prompt: 'No blank', answer: 'a' },
          { lang: 'es', prompt: '____', answer: 'a' }
        ])
      );

      expect(result.error).toContain('(en): The prompt has no blanks');
    });

    test('sets the points to 1 per blank and warns when the file said otherwise (#63)', () => {
      const translations = [
        { lang: 'en', prompt: '____ and ____', answer: 'a | b' },
        { lang: 'es', prompt: '____ y ____', answer: 'a | b' }
      ];
      const stated = validateQuestionsData(file(translations));
      const left = validateQuestionsData({
        ...file(translations),
        questions: [{ type: 'FB', seconds: 30, translations }]
      });

      expect(stated.questions?.[0]?.maxPoints).toBe(2);
      expect(stated.warnings).toEqual([]);
      expect(left.error).toBeUndefined();
      expect(left.questions?.[0]?.maxPoints).toBe(2);

      const wrong = validateQuestionsData({
        ...file(translations),
        questions: [{ type: 'FB', maxPoints: 8, seconds: 30, translations }]
      });

      expect(wrong.questions?.[0]?.maxPoints).toBe(2);
      expect(wrong.warnings).toEqual([
        'Question 1 ("____ and ____"): 2 points, not 8, since fill in the blank is 1 point per blank.'
      ]);
    });

    test('rejects languages with different numbers of blanks', () => {
      const result = validateQuestionsData(
        file([
          { lang: 'en', prompt: '____ and ____', answer: 'a | b' },
          { lang: 'es', prompt: '____', answer: 'a' }
        ])
      );

      expect(result.error).toContain('different numbers of blanks (en: 2, es: 1)');
    });
  });

  test('rejects an unknown type', () => {
    const result = validateQuestionsData({
      languages: [{ code: 'en', name: 'English' }],
      questions: [{ type: 'XX', maxPoints: 2, seconds: 30, translations: [{ lang: 'en', prompt: 'Q?', answer: 'A' }] }]
    });

    expect(result.error).toContain('Invalid type "XX"');
  });

  test('still rejects a missing answer', () => {
    const result = validateQuestionsData({
      languages: [{ code: 'en', name: 'English' }],
      questions: [{ type: 'PG', maxPoints: 5, seconds: 30, translations: [{ lang: 'en', prompt: 'Q?' }] }]
    });

    expect(result.valid).toBe(false);
    expect(result.error).toContain('answer must be a non-empty string');
  });
});
