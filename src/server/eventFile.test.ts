import {
  checkQuestionLanguages,
  encodeEventFile,
  EventFileError,
  parseEventFile,
  sectionCounts,
  type EventFileData
} from '@/server/eventFile';
import { describe, expect, test } from 'bun:test';

const header = '#,Type,Points,Seconds,True/False,Language,Prompt,Answer,Clarification';

// An event file with a Questions section of these rows.
const questionsFile = (...rows: string[]) => ['[PBE Event],1', '[Questions]', header, ...rows].join('\n');

function problem(text: string) {
  try {
    parseEventFile(text);
  } catch (error) {
    if (error instanceof EventFileError) {
      return error.message;
    }
    throw error;
  }
  throw new Error('Expected the file to be refused');
}

describe('parseEventFile', () => {
  test('accepts the documented example file', async () => {
    const text = await Bun.file(`${import.meta.dir}/../../docs/event-example.csv`).text();
    const { file, warnings } = parseEventFile(text);

    expect(warnings).toEqual([]);
    expect(sectionCounts(file).map((s) => s.name)).toEqual([
      'event',
      'languages',
      'teams',
      'slides',
      'questions',
      'permissions'
    ]);
    expect(() => checkQuestionLanguages(file.questions!, ['en', 'es'], ['en', 'es'])).not.toThrow();
  });

  test('reads every section, in CSV and in TSV', () => {
    const data: EventFileData = {
      event: { name: 'Regional, 2027', titleRemarks: 'Welcome\n"everyone"' },
      languages: [
        { code: 'en', name: 'English' },
        { code: 'es', name: 'Español' }
      ],
      teams: [{ name: 'Eagles', language: 'en' }],
      slides: [{ number: 1, content: '# Welcome\n\nRules, then questions' }],
      questions: [
        {
          number: 1,
          type: 'P',
          maxPoints: 2,
          seconds: 30,
          translations: [
            { lang: 'en', prompt: 'Who?', answer: 'Moses', clarification: 'Accept "the prophet"' },
            { lang: 'es', prompt: '¿Quién?', answer: 'Moisés' }
          ]
        },
        {
          number: 2,
          type: 'TF',
          answer: true,
          maxPoints: 1,
          seconds: 10,
          translations: [
            { lang: 'en', prompt: 'True?', clarification: 'Because' },
            { lang: 'es', prompt: '¿Verdad?' }
          ]
        },
        {
          number: 3,
          type: 'FB',
          maxPoints: 2,
          seconds: 20,
          translations: [
            { lang: 'en', prompt: 'In the ___ God created the ___', answer: 'beginning | heavens' },
            { lang: 'es', prompt: 'En el ___ creó Dios los ___', answer: 'principio | cielos' }
          ]
        }
      ],
      permissions: [{ email: 'judge@example.com', role: 'judge' }]
    };

    for (const delimiter of [',', '\t'] as const) {
      const { file, warnings } = parseEventFile(encodeEventFile(data, delimiter));

      expect(warnings).toEqual([]);
      expect(file.event).toEqual({ name: 'Regional, 2027', titleRemarks: 'Welcome\n"everyone"' });
      expect(file.languages).toEqual(data.languages);
      expect(file.teams).toEqual([{ name: 'Eagles', language: 'en', row: expect.any(Number) }]);
      expect(file.slides).toEqual([{ content: '# Welcome\n\nRules, then questions' }]);
      expect(file.questions!.map(({ row: _row, ...q }) => q)).toEqual(data.questions!.map(({ number: _n, ...q }) => q));
      expect(file.permissions).toEqual(data.permissions);
    }
  });

  test('tells TSV from CSV by the first line, and reads a BOM and CRLF', () => {
    const tsv = '﻿[PBE Event]\t1\r\n[Languages]\r\nCode\tName\r\nen\tEnglish, US\r\n';

    expect(parseEventFile(tsv).file.languages).toEqual([{ code: 'en', name: 'English, US' }]);
  });

  test('reads semicolon CSV, as some spreadsheets save it', () => {
    expect(parseEventFile('[PBE Event];1\n[Languages]\nCode;Name\nen;English').file.languages).toEqual([
      { code: 'en', name: 'English' }
    ]);
  });

  test('tolerates ragged rows, blank rows and padded markers', () => {
    const text =
      '[PBE Event],1,,,\n,,,\n[Languages],,,\nCode,Name,,\nen,English\n\n[Teams],,\nName,Language\nEagles,en,,,\n';
    const { file } = parseEventFile(text);

    expect(file.languages).toEqual([{ code: 'en', name: 'English' }]);
    expect(file.teams?.map((t) => t.name)).toEqual(['Eagles']);
  });

  test('refuses a file without the [PBE Event] row or with a newer version', () => {
    expect(problem('[Questions]\n')).toContain('first row must be [PBE Event]');
    expect(problem('[PBE Event],2\n[Languages]\nCode,Name\n')).toContain('newer');
  });

  test('refuses an unknown or repeated section, and data before the first', () => {
    expect(problem('[PBE Event],1\n[Results]\n')).toContain('isn’t a section');
    expect(problem('[PBE Event],1\n[Languages]\nCode,Name\n[Languages]\nCode,Name')).toContain('two [Languages]');
    expect(problem('[PBE Event],1\nen,English')).toContain('before the first section');
  });

  test('names the missing header columns', () => {
    expect(problem('[PBE Event],1\n[Languages]\nCode\nen')).toContain('missing Name');
  });

  test('warns about columns it ignores', () => {
    expect(parseEventFile('[PBE Event],1\n[Languages]\nCode,Name,Notes\nen,English,x').warnings).toEqual([
      'Languages: ignored the column Notes.'
    ]);
  });

  test('refuses duplicate languages, teams and emails', () => {
    expect(problem('[PBE Event],1\n[Languages]\nCode,Name\nen,English\nEN,English')).toContain('listed twice');
    expect(problem('[PBE Event],1\n[Teams]\nName\nA\na')).toContain('listed twice');
    expect(problem('[PBE Event],1\n[Permissions]\nEmail,Role\nA@x.com,judge\na@x.com,admin')).toContain('listed twice');
  });

  test('reads emails in lower case and refuses unknown roles', () => {
    expect(parseEventFile('[PBE Event],1\n[Permissions]\nEmail,Role\n A@X.com ,Admin').file.permissions).toEqual([
      { email: 'a@x.com', role: 'admin' }
    ]);
    expect(problem('[PBE Event],1\n[Permissions]\nEmail,Role\na@x.com,editor')).toContain('owner, admin or judge');
  });

  test('orders slides by Number', () => {
    const { file } = parseEventFile('[PBE Event],1\n[Slides]\nNumber,Content\n2,Second\n1,First');

    expect(file.slides).toEqual([{ content: 'First' }, { content: 'Second' }]);
  });
});

describe('Questions section', () => {
  test('groups rows by #, and a row without # joins the question above unless its language repeats', () => {
    const { file } = parseEventFile(
      questionsFile(
        '1,P,2,30,,en,Who?,Moses,',
        ',,,,,es,¿Quién?,Moisés,',
        ',P,1,30,,en,Where?,Egypt,',
        ',,,,,es,¿Dónde?,Egipto,'
      )
    );

    expect(file.questions!.map((q) => q.translations.map((t) => t.prompt))).toEqual([
      ['Who?', '¿Quién?'],
      ['Where?', '¿Dónde?']
    ]);
    expect(file.questions!.map((q) => q.maxPoints)).toEqual([2, 1]);
  });

  test('reads the old PG and PS types and the labels', () => {
    const { file } = parseEventFile(
      questionsFile('1,PG,1,30,,en,A,B,', '2,ps,1,30,,en,A,B,', '3,Fill in the blank,,30,,en,A __,B,')
    );

    expect(file.questions!.map((q) => q.type)).toEqual(['P', 'P', 'FB']);
  });

  test('refuses an unknown type, and rows that disagree', () => {
    expect(problem(questionsFile('1,Essay,1,30,,en,A,B,'))).toContain('isn’t a type');
    expect(problem(questionsFile('1,P,1,30,,en,A,B,', '1,P,2,30,,es,A,B,'))).toContain('disagree on Points');
  });

  test('needs positive points and seconds, and an answer', () => {
    expect(problem(questionsFile('1,P,0,30,,en,A,B,'))).toContain('Points must be a positive number');
    expect(problem(questionsFile('1,P,1,,,en,A,B,'))).toContain('Seconds must be a positive number');
    expect(problem(questionsFile('1,P,1,30,,en,A,,'))).toContain('Answer is empty');
    expect(problem(questionsFile('1,P,1,30,,en,,B,'))).toContain('Prompt is empty');
  });

  test('refuses two rows for one language', () => {
    expect(problem(questionsFile('1,P,1,30,,en,A,B,', '1,P,1,30,,EN,A,B,'))).toContain('two EN rows');
  });

  describe('True/False (one answer per question)', () => {
    test('takes the answer from True/False and keeps the clarification', () => {
      const { file } = parseEventFile(
        questionsFile('1,TF,1,10,True,en,Sky is blue?,,Usually', '1,TF,1,10,,es,¿Cielo?,,')
      );

      expect(file.questions![0]).toMatchObject({
        type: 'TF',
        answer: true,
        translations: [
          { lang: 'en', prompt: 'Sky is blue?', clarification: 'Usually' },
          { lang: 'es', prompt: '¿Cielo?' }
        ]
      });
      expect(file.questions![0]!.translations[0]).not.toHaveProperty('answer');
    });

    test('reads the questions table’s copy, which puts the clarification in Answer', () => {
      const { file } = parseEventFile(
        [
          '[PBE Event],1',
          '[Questions]',
          '#,Type,Points,Seconds,True/False,Language,Prompt,Answer',
          '1,True/False,1,10,False,EN,Q,Why'
        ].join('\n')
      );

      expect(file.questions![0]).toMatchObject({ answer: false, translations: [{ lang: 'EN', clarification: 'Why' }] });
    });

    test('takes True or False from Answer when True/False is empty', () => {
      expect(parseEventFile(questionsFile('1,TF,1,10,,en,Q,false,')).file.questions![0]!.answer).toBe(false);
    });

    test('refuses a question with no answer, or rows that disagree', () => {
      expect(problem(questionsFile('1,TF,1,10,,en,Q,,'))).toContain('needs True or False');
      expect(problem(questionsFile('1,TF,1,10,True,en,Q,,', '1,TF,1,10,False,es,Q,,'))).toContain(
        'disagree on True/False'
      );
      expect(problem(questionsFile('1,TF,1,10,Maybe,en,Q,,'))).toContain('True/False must be True or False');
    });
  });

  describe('Fill in the blank (#14, #63)', () => {
    test('accepts one part per blank in every language', () => {
      const { file } = parseEventFile(
        questionsFile('1,FB,2,30,,en,The ___ and ___,A | B,', '1,FB,2,30,,es,El ___ y ___,A | B,')
      );

      expect(file.questions![0]!.maxPoints).toBe(2);
    });

    test('rejects an answer with fewer parts than blanks, naming the language', () => {
      expect(problem(questionsFile('1,FB,,30,,en,The ___ and ___,A,'))).toContain('(en)');
    });

    test('rejects a prompt with no blanks', () => {
      expect(problem(questionsFile('1,FB,,30,,en,No blanks,A,'))).toContain('(en)');
    });

    test('rejects languages with different numbers of blanks', () => {
      expect(problem(questionsFile('1,FB,,30,,en,The ___ and ___,A | B,', '1,FB,,30,,es,El ___,A,'))).toContain(
        'different numbers of blanks'
      );
    });

    test('sets the points to 1 per blank and warns when the file said otherwise', () => {
      const { file, warnings } = parseEventFile(questionsFile('1,FB,5,30,,en,The ___ and ___,A | B,'));

      expect(file.questions![0]!.maxPoints).toBe(2);
      expect(warnings).toEqual([expect.stringContaining('2 points, not 5')]);
    });
  });
});

describe('checkQuestionLanguages', () => {
  const { file } = parseEventFile(questionsFile('1,P,1,30,,EN,A,B,'));

  test('takes the codes as the event spells them', () => {
    expect(checkQuestionLanguages(file.questions!, ['en'], ['en'])[0]!.translations[0]!.lang).toBe('en');
  });

  test('refuses a language that is neither in the file nor the event', () => {
    expect(() => checkQuestionLanguages(file.questions!, [], ['es'])).toThrow('isn’t in [Languages] or the event');
  });

  test('refuses a question missing a required language', () => {
    expect(() => checkQuestionLanguages(file.questions!, ['en', 'es'], ['en', 'es'])).toThrow(
      'missing the translation for es'
    );
  });
});
