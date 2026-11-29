import { reportFailure } from '@/frontend/utils/api';
import { debounce } from '@/frontend/utils/debounce';
import { memo, useMemo, useRef } from 'react';
import { answerParts, countBlanks } from '@/fillInTheBlank';
import { Icon } from '@/frontend/components/Icon';
import { fillInTheBlankIssues, useQuestionsValt, type IQuestionTranslation, type Question } from './questionsValt';
import { useSnapshot } from 'valtio';

interface Props {
  languageCode: string;
}

export const QuestionTranslation = memo(({ languageCode }: Props) => {
  const questionsValt = useQuestionsValt();
  const snap = useSnapshot(questionsValt.store, { sync: true });

  const promptRef = useRef<HTMLTextAreaElement>(null);
  const clarificationRef = useRef<HTMLInputElement>(null);

  // This snapshot is sync while the editor's isn't, so right after a reload (an import that drops a
  // language) it can be asked for a translation that no longer exists for one render.
  const question = snap.selectedQuestion;
  const translation = question?.translations[languageCode];

  const handleTranslationChange = useMemo(
    () =>
      debounce(
        async (
          changedQuestion: Question,
          changedTranslation: IQuestionTranslation,
          field: 'prompt' | 'answer' | 'clarification',
          value: string
        ) => {
          reportFailure(await questionsValt.upsertTranslation(changedQuestion, changedTranslation, { [field]: value }));
        },
        500
      ),
    [questionsValt]
  );

  if (!question || !translation) {
    return null;
  }

  // Fill in the blank (#14): one answer part per blank, checked as the organizer types.
  const isFillInTheBlank = question.type === 'FB';
  const blankProblem = fillInTheBlankIssues(question).problems[languageCode];
  const blanks = countBlanks(translation.prompt);
  const parts = answerParts(translation.answer).length;

  const handlePromptChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    questionsValt.changeStoreTranslation(question, translation, { prompt: e.target.value });
    handleTranslationChange(question, translation, 'prompt', e.target.value);
  };

  const handleAnswerChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    questionsValt.changeStoreTranslation(question, translation, { answer: e.target.value });
    handleTranslationChange(question, translation, 'answer', e.target.value);
  };

  const handleClarificationChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    questionsValt.changeStoreTranslation(question, translation, { clarification: e.target.value });
    handleTranslationChange(question, translation, 'clarification', e.target.value);
  };

  return (
    <fieldset className='fieldset bg-base-300 border-neutral rounded-box border p-4'>
      <legend className='fieldset-legend'>
        {snap.languages[translation.languageCode]} ({translation.languageCode.toUpperCase()})
      </legend>
      <div className='flex flex-col gap-3'>
        {/* Prompt */}
        <div>
          <label className='label'>
            <span className='label-text'>Prompt</span>
          </label>
          <textarea
            ref={promptRef}
            className='textarea textarea-bordered w-full'
            rows={3}
            placeholder='Enter the question prompt...'
            value={translation?.prompt || ''}
            onChange={handlePromptChange}
          />
        </div>

        <div className='flex gap-8'>
          {/* Answer (a TF question's is set once, with the question's type and points) */}
          {question.type !== 'TF' && (
            <div className='w-full'>
              <label className='label'>
                <span className='label-text'>Answer</span>
              </label>
              <input
                type='text'
                className={`input input-bordered w-full ${blankProblem ? 'input-warning' : ''}`}
                placeholder={isFillInTheBlank ? 'One part per blank, separated by |' : 'Enter the answer...'}
                value={translation?.answer || ''}
                onChange={handleAnswerChange}
              />
              {isFillInTheBlank && translation.prompt.trim() !== '' && (
                <p className={`label mt-1 text-sm ${blankProblem ? 'text-base-content' : ''}`} aria-live='polite'>
                  {blankProblem && <Icon name='exclamation-triangle' className='size-4 shrink-0 text-warning' />}
                  {blankProblem ??
                    `${blanks} ${blanks === 1 ? 'blank' : 'blanks'} · ${parts} ${parts === 1 ? 'answer part' : 'answer parts'}`}
                </p>
              )}
            </div>
          )}

          {/* Clarification (for TF questions only) */}
          {question.type === 'TF' && (
            <div className='w-full'>
              <label className='label'>
                <span className='label-text'>Clarification</span>
              </label>
              <input
                ref={clarificationRef}
                type='text'
                className='input input-bordered w-full'
                value={translation?.clarification || ''}
                onChange={handleClarificationChange}
              />
            </div>
          )}
        </div>
      </div>
    </fieldset>
  );
});

QuestionTranslation.displayName = 'QuestionTranslation';
