import type { ActiveItem } from '@/types';
import { LanguageBadge } from '@/frontend/components/LanguageBadge';
import logo from '@/assets/PBE-logo_600px.png';
import type { Snapshot } from 'valtio';

interface Props {
  item: Snapshot<Extract<ActiveItem, { type: 'question'; phase: 'answer' }>>;
  languages: Snapshot<Record<string, { id: string; code: string; name: string; color: string }>>;
}

export const QuestionAnswer = ({ item, languages }: Props) => {
  return (
    <div className='absolute inset-0 flex flex-col text-base-100 gap-8 px-10'>
      <div className='flex items-center gap-10 mt-10'>
        <img src={logo} className='h-28' />
        <h1 className='text-5xl uppercase text-center font-serif'>Question #{item.number}</h1>
      </div>
      <h2 className='text-4xl font-serif font-semibold border-b border-accent pb-4'>Answers:</h2>
      {item.translations.map((t) => (
        <div key={t.languageCode} className='text-2xl font-serif flex items-baseline gap-4'>
          <LanguageBadge
            code={t.languageCode}
            color={languages[t.languageCode]?.color}
            label={languages[t.languageCode]?.name}
            size='lg'
          />
          <span>
            {t.answer} {t.clarification && <> ({t.clarification})</>}
          </span>
        </div>
      ))}
    </div>
  );
};

QuestionAnswer.displayName = 'QuestionAnswer';
