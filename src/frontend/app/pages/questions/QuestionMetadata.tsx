import { reportFailure } from '@/frontend/utils/api';
import { memo } from 'react';
import { useSnapshot } from 'valtio';
import { useQuestionsValt, type QuestionType } from './questionsValt';

const QUESTION_TYPES = [
  { value: 'P', label: 'Points' },
  { value: 'TF', label: 'True/False' },
  { value: 'FB', label: 'Fill in the Blank' }
];

export const QuestionMetadata = memo(() => {
  const questionsValt = useQuestionsValt();
  const snap = useSnapshot(questionsValt.store, { sync: true });
  const question = snap.selectedQuestion;

  if (!question) {
    return null;
  }

  const handleQuestionTypeChange = async (type: QuestionType) => {
    reportFailure(await questionsValt.updateQuestion(question, { type }));
  };

  const handleMaxPointsChange = async (maxPoints: number) => {
    reportFailure(await questionsValt.updateQuestion(question, { maxPoints }));
  };

  const handleSecondsChange = async (seconds: number) => {
    reportFailure(await questionsValt.updateQuestion(question, { seconds }));
  };

  const handleTrueFalseAnswerChange = async (trueFalseAnswer: boolean) => {
    reportFailure(await questionsValt.updateQuestion(question, { trueFalseAnswer }));
  };

  const isTrueFalse = question.type === 'TF';
  const answerIsTrue = question.trueFalseAnswer === true;

  return (
    <fieldset className='fieldset bg-base-300 border-neutral rounded-box border p-4 mb-6'>
      <div className={`grid gap-4 ${isTrueFalse ? 'grid-cols-4' : 'grid-cols-3'}`}>
        {/* Question Type */}
        <div>
          <label className='label'>
            <span className='label-text font-semibold'>Question Type</span>
          </label>
          <select
            className='select select-bordered w-full'
            value={question.type}
            onChange={(e) => handleQuestionTypeChange(e.target.value as QuestionType)}
          >
            {QUESTION_TYPES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        {/* Max Points */}
        <div>
          <label className='label'>
            <span className='label-text font-semibold'>Max Points</span>
          </label>
          <input
            type='number'
            className='input input-bordered w-full'
            min='1'
            value={question.maxPoints}
            onChange={(e) => handleMaxPointsChange(Number(e.target.value))}
          />
        </div>

        {/* Seconds */}
        <div>
          <label className='label'>
            <span className='label-text font-semibold'>Seconds</span>
          </label>
          <input
            type='number'
            className='input input-bordered w-full'
            min='1'
            value={question.seconds}
            onChange={(e) => handleSecondsChange(Number(e.target.value))}
          />
        </div>

        {/* True/False answer: one for every language */}
        {isTrueFalse && (
          <div>
            <label className='label'>
              <span className='label-text font-semibold'>Answer</span>
            </label>
            <label className='label cursor-pointer justify-start gap-2 flex place-items-center mt-2'>
              <input
                type='checkbox'
                className={`toggle ${answerIsTrue ? 'toggle-success' : 'toggle-error'}`}
                checked={answerIsTrue}
                onChange={(e) => handleTrueFalseAnswerChange(e.target.checked)}
              />
              <span className={`badge ${answerIsTrue ? 'badge-success' : 'badge-error'}`}>
                {answerIsTrue ? 'True' : 'False'}
              </span>
            </label>
          </div>
        )}
      </div>
    </fieldset>
  );
});

QuestionMetadata.displayName = 'QuestionMetadata';
