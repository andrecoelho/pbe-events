// The questions table's columns and look (#66), shared with the Grade page (#28), which shows the open question as
// a read-only block of the same table. #112 will turn the editable tables into common components.
import { cellText, COLUMNS, QUESTION_COLUMNS, type GridQuestion } from '@/frontend/app/pages/questions/questionsGrid';
import { Icon } from '@/frontend/components/Icon';
import { LanguageBadge } from '@/frontend/components/LanguageBadge';
import './QuestionsTable.css';

// A narrow column's abbreviated or icon header, with its full name as a floating tooltip (the page renders FloatingTip).
export const ShortHeader = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <span className='inline-flex h-[1lh] items-center align-top' data-float-tip={label} aria-label={label}>
    {children}
  </span>
);

// The column widths and headers.
export const QuestionsTableColumns = () => (
  <>
    <colgroup>
      <col className='w-10' />
      {/* Fits "Fill in the blank" on one line. */}
      <col className='w-32' />
      <col className='w-14' />
      <col className='w-14' />
      <col className='w-16' />
      <col className='w-14' />
      <col />
      <col className='w-1/4' />
    </colgroup>
    <thead>
      <tr>
        <th className='col-number'>
          <ShortHeader label='Question number'>#</ShortHeader>
        </th>
        <th>Type</th>
        <th className='col-maxPoints'>
          <ShortHeader label='Points'>Pts</ShortHeader>
        </th>
        <th className='col-seconds'>
          <ShortHeader label='Seconds'>
            <Icon name='clock' className='size-4' />
          </ShortHeader>
        </th>
        <th className='col-trueFalse'>
          <ShortHeader label='True/False'>T/F</ShortHeader>
        </th>
        <th className='col-language'>
          <ShortHeader label='Language'>
            <Icon name='language' className='size-4' />
          </ShortHeader>
        </th>
        <th>Prompt</th>
        <th>Answer / Clarification</th>
      </tr>
    </thead>
  </>
);

// One question, read-only, as the Questions page shows it: its own cells span its rows, one row per language. With
// `badges` (the Grade page), language codes are badges in their language's color (#8) and each language's key sits in
// a green badge with its clarification.
export const QuestionRows = ({
  question,
  languages,
  badges = false,
  languageColor
}: {
  question: GridQuestion;
  languages: readonly string[];
  badges?: boolean;
  languageColor?: (code: string) => string | undefined;
}) => {
  const n = Math.max(1, languages.length);

  return (
    <tbody>
      {(languages.length > 0 ? languages : ['']).map((language, index) => (
        <tr key={language} className={index === n - 1 ? 'question-end' : ''}>
          {index === 0 &&
            COLUMNS.slice(0, QUESTION_COLUMNS).map((column) => (
              <td key={column} rowSpan={n} className={`col-${column} merged`}>
                {column === 'number' ? (
                  <span className='number'>{cellText(question, column, language)}</span>
                ) : (
                  cellText(question, column, language)
                )}
              </td>
            ))}
          {COLUMNS.slice(QUESTION_COLUMNS).map((column) => (
            <td key={column} className={column === 'language' ? 'col-language language' : ''}>
              {column === 'answer' && badges ? (
                <AnswerBadge question={question} language={language} />
              ) : column === 'language' && badges ? (
                <LanguageBadge code={language} color={languageColor?.(language)} />
              ) : (
                cellText(question, column, language)
              )}
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  );
};

// The key and its clarification in a badge, as the Grade page always showed it.
const AnswerBadge = ({ question, language }: { question: GridQuestion; language: string }) => {
  const translation = question.translations[language];
  const answer = question.type === 'TF' ? (question.trueFalseAnswer ? 'True' : 'False') : (translation?.answer ?? '');
  const clarification = translation?.clarification;

  return (
    <span className='badge bg-success/20 h-auto py-0.5 whitespace-normal'>
      {answer}
      {clarification ? ` (${clarification})` : ''}
    </span>
  );
};
