import {
  checkQuestionLanguages,
  encodeEventFile,
  EventFileError,
  parseEventFile,
  sectionCounts,
  type EventFileData
} from '@/server/eventFile';
import type { RunSlide } from '@/types';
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

const slide = (
  number: number,
  type: 'slide' | 'pause',
  content: string,
  seconds: number,
  beforeQuestion: number | null
): RunSlide => ({ id: `s${number}`, number, type, content, seconds, beforeQuestion, beforeQuestionId: null });

describe('parseEventFile', () => {
  test('accepts the documented example file', async () => {
    const text = await Bun.file(`${import.meta.dir}/../../docs/event-example.csv`).text();
    const { file, warnings } = parseEventFile(text);

    expect(warnings).toEqual([]);
    expect(sectionCounts(file).map((s) => s.name)).toEqual(['event', 'languages', 'teams', 'questions', 'permissions']);
    expect(() => checkQuestionLanguages(file.questions!, ['en', 'es'], ['en', 'es'])).not.toThrow();
    // Two slides before question 1, a pause slide and a "get ready" slide before question 4 (#25).
    expect(file.slides!.map((s) => [s.type, s.beforeQuestion, s.seconds])).toEqual([
      ['slide', 1, 0],
      ['slide', 1, 0],
      ['pause', 4, 300],
      ['slide', 4, 0]
    ]);
  });

  // The docs page's examples (#83) are what organizers and AI assistants copy, so each must import as written.
  test('accepts every example file on the event file docs page', async () => {
    const page = await Bun.file(`${import.meta.dir}/../../site/docs/event-file.md`).text();
    const examples = [...page.matchAll(/```csv\n([\s\S]*?)```/g)].map((match) => match[1]!);

    expect(examples.length).toBe(2);

    for (const example of examples) {
      const { file, warnings } = parseEventFile(example);

      expect(warnings).toEqual([]);
      expect(() => checkQuestionLanguages(file.questions!, ['en', 'es'], ['en', 'es'])).not.toThrow();
    }
  });

  test('reads every section, in CSV and in TSV', () => {
    const data: EventFileData = {
      event: { name: 'Regional, 2027' },
      languages: [
        { code: 'en', name: 'English' },
        { code: 'es', name: 'Español' }
      ],
      teams: [{ name: 'Eagles', language: 'en' }],
      // Among the questions (#25): before question 1, before question 3, and at the end.
      slides: [
        slide(1, 'slide', '# Welcome\n\nRules, then questions', 0, 1),
        slide(2, 'pause', 'Break, "5 minutes"', 330, 3),
        slide(3, 'slide', 'Thanks', 0, null)
      ],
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
      expect(file.event).toEqual({ name: 'Regional, 2027' });
      expect(file.languages).toEqual(data.languages);
      expect(file.teams).toEqual([{ name: 'Eagles', language: 'en', row: expect.any(Number) }]);
      expect(file.slides).toEqual([
        {
          type: 'slide',
          content: '# Welcome\n\nRules, then questions',
          seconds: 0,
          beforeQuestion: 1,
          row: expect.any(Number)
        },
        { type: 'pause', content: 'Break, "5 minutes"', seconds: 330, beforeQuestion: 3, row: expect.any(Number) },
        { type: 'slide', content: 'Thanks', seconds: 0, beforeQuestion: 4, row: expect.any(Number) }
      ]);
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

  test('reads a language’s color (#8), optional, as #rrggbb', () => {
    const { file } = parseEventFile(
      '[PBE Event],1\n[Languages]\nCode,Name,Color\nen,English,#2563EB\nes,Spanish,\nfr,French,#abc'
    );
    expect(file.languages).toEqual([
      { code: 'en', name: 'English', color: '#2563eb' },
      { code: 'es', name: 'Spanish' },
      { code: 'fr', name: 'French', color: '#aabbcc' }
    ]);
    expect(problem('[PBE Event],1\n[Languages]\nCode,Name,Color\nen,English,blue')).toContain('“blue” isn’t a color');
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

  test('has no [Slides] section or title remarks any more (#25)', () => {
    expect(problem('[PBE Event],1\n[Slides]\nNumber,Content\n1,First')).toContain('isn’t a section');
    expect(parseEventFile('[PBE Event],1\n[Event]\nName,X\nTitle remarks,Y').warnings).toEqual([
      'Event, row 4: ignored “Title remarks” (the field is Name).'
    ]);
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

  test('needs positive points and seconds', () => {
    expect(problem(questionsFile('1,P,0,30,,en,A,B,'))).toContain('Points must be a positive number');
    expect(problem(questionsFile('1,P,1,,,en,A,B,'))).toContain('Seconds must be a positive number');
  });

  // The questions page saves a question still being written, so an export of it must import back.
  test('takes an empty Prompt or Answer as it is, with a warning', () => {
    const { file, warnings } = parseEventFile(
      questionsFile('1,P,1,30,,en,A,,', '1,P,1,30,,es,,,', '2,TF,1,10,True,en,,,', '3,FB,1,10,,en,,,')
    );

    expect(file.questions!.map((q) => q.translations)).toEqual([
      [
        { lang: 'en', prompt: 'A', answer: '' },
        { lang: 'es', prompt: '', answer: '' }
      ],
      [{ lang: 'en', prompt: '' }],
      [{ lang: 'en', prompt: '', answer: '' }]
    ]);
    // One warning per empty row: an empty Prompt says it for its Answer too.
    expect(warnings).toEqual([
      'Questions, row 4 (“A”): the en Answer is empty.',
      'Questions, row 5: the es Prompt is empty.',
      'Questions, row 6: the en Prompt is empty.',
      'Questions, row 7: the en Prompt is empty.'
    ]);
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

    // The questions page saves these and flags them, so the file takes them with a warning (a real event had
    // "Cart rope" for two blanks).
    test('takes an answer with fewer parts than blanks, warning and naming the language', () => {
      const { file, warnings } = parseEventFile(questionsFile('1,FB,,30,,en,The ___ and ___,Cart rope,'));

      expect(file.questions![0]).toMatchObject({
        maxPoints: 2,
        translations: [{ lang: 'en', prompt: 'The ___ and ___', answer: 'Cart rope' }]
      });
      expect(warnings).toEqual([
        'Questions, row 4 (“The ___ and ___”) (en): 2 blanks but 1 answer part: give one part per blank, separated by commas.'
      ]);
    });

    test('takes a prompt with no blanks, with a warning', () => {
      const { file, warnings } = parseEventFile(questionsFile('1,FB,,30,,en,No blanks,A,'));

      expect(file.questions![0]!.maxPoints).toBe(1);
      expect(warnings).toEqual([expect.stringContaining('(en): The prompt has no blanks')]);
    });

    test('takes languages with different numbers of blanks, with a warning, at the largest count', () => {
      const { file, warnings } = parseEventFile(
        questionsFile('1,FB,,30,,en,The ___ and ___,A | B,', '1,FB,,30,,es,El ___,A,')
      );

      expect(file.questions![0]!.maxPoints).toBe(2);
      expect(warnings).toEqual([expect.stringContaining('different numbers of blanks (en: 2, es: 1)')]);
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

describe('slide rows (#25)', () => {
  test('a slide is one row before the next question; rows after it start a new question', () => {
    const { file, warnings } = parseEventFile(
      questionsFile(
        'S1,Slide,,,,,Welcome,,',
        '1,P,2,30,,en,Who?,Moses,',
        ',Pause,,2:30,,,Break,,',
        ',P,1,20,,en,What?,Bread,',
        ',Slide,,,,,The end,,'
      )
    );

    expect(warnings).toEqual([]);
    expect(file.questions!.map((q) => q.translations[0]!.prompt)).toEqual(['Who?', 'What?']);
    expect(file.slides!.map(({ row: _row, ...s }) => s)).toEqual([
      { type: 'slide', content: 'Welcome', seconds: 0, beforeQuestion: 1 },
      { type: 'pause', content: 'Break', seconds: 150, beforeQuestion: 2 },
      { type: 'slide', content: 'The end', seconds: 0, beforeQuestion: 3 }
    ]);
  });

  test('reads a pause slide’s countdown as m:ss or seconds, and a slide ignores Seconds', () => {
    const seconds = (cell: string, type = 'Pause') =>
      parseEventFile(questionsFile(`,${type},,${cell},,,Break,,`)).file.slides![0]!.seconds;

    expect(seconds('5:00')).toBe(300);
    expect(seconds('90')).toBe(90);
    expect(seconds(':45')).toBe(45);
    expect(seconds('')).toBe(0);
    expect(seconds('5:00', 'Slide')).toBe(0);
  });

  // Events from before #25 can have an empty slide, and their files must import back.
  test('takes a slide without text as an empty slide, with a warning', () => {
    const { file, warnings } = parseEventFile(questionsFile('S1,Slide,,,,,,,', 'S2,Pause,,1:00,,,,,'));

    expect(file.slides).toEqual([
      { type: 'slide', content: '', seconds: 0, beforeQuestion: 1, row: 4 },
      { type: 'pause', content: '', seconds: 60, beforeQuestion: 1, row: 5 }
    ]);
    expect(warnings).toEqual([
      'Questions, row 4: the slide has no text in Prompt, so it shows an empty screen.',
      'Questions, row 5: the slide has no text in Prompt, so it shows an empty screen.'
    ]);
  });

  test('refuses a countdown past 99:59', () => {
    expect(problem(questionsFile(',Pause,,100:00,,,Break,,'))).toContain('up to 99:59');
    expect(problem(questionsFile(',Pause,,soon,,,Break,,'))).toContain('up to 99:59');
  });
});
