import { textColorOn } from '@/languageColors';

const SIZES = { sm: 'badge-sm', md: '', lg: 'badge-lg' } as const;

// A language in its color (#8), with black or white text: its code by default, or `label` (its name, say). Used
// wherever a language shows: the Grade, Questions, Teams, Permissions, Results and Connections pages, the question
// screens and the team's own page.
export const LanguageBadge = ({
  code,
  color,
  label,
  size = 'sm'
}: {
  code: string;
  color?: string;
  label?: string;
  size?: keyof typeof SIZES;
}) => (
  <span
    className={`badge ${SIZES[size]} font-bold whitespace-nowrap [overflow-wrap:normal] ${color ? 'border-0' : 'badge-neutral'}`}
    style={color ? { backgroundColor: color, color: textColorOn(color) } : undefined}
  >
    {label ?? code.toUpperCase()}
  </span>
);
