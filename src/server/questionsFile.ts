// The YAML questions file (docs/QUESTIONS_IMPORT_API.md): its types and validation.
import { blankCountMismatch, fillInTheBlankPoints, translationProblem } from '@/fillInTheBlank';
import type { QuestionType } from '@/types';

// Types for the YAML import
export interface LanguageDefinition {
  code: string;
  name: string;
}

export interface QuestionTranslation {
  lang: string;
  prompt: string;
  // Each language's answer, for P and FB questions. TF questions have one answer, on the question.
  answer?: string;
  clarification?: string;
}

export interface QuestionImport {
  type: QuestionType;
  // The answer of a TF question, the same in every language (#9). Other types leave it out.
  answer?: boolean;
  maxPoints: number;
  seconds: number;
  translations: QuestionTranslation[];
}

export interface QuestionsFileFormat {
  languages: LanguageDefinition[];
  questions: QuestionImport[];
}

/**
 * Validates the YAML structure and data
 */
export function validateQuestionsData(data: unknown): {
  valid: boolean;
  error?: string;
  // Things the import changed rather than refused, to show the organizer.
  warnings?: string[];
  languages?: LanguageDefinition[];
  questions?: QuestionImport[];
} {
  // Check if data is an object with languages and questions
  if (typeof data !== 'object' || data === null) {
    return { valid: false, error: 'YAML file must contain an object with languages and questions' };
  }

  const fileData = data as any;

  // Validate languages array
  if (!Array.isArray(fileData.languages)) {
    return { valid: false, error: 'YAML file must contain a languages array' };
  }

  if (fileData.languages.length === 0) {
    return { valid: false, error: 'At least one language must be defined' };
  }

  const languages: LanguageDefinition[] = [];
  const validLanguageCodes = new Set<string>();

  // Validate each language
  for (let i = 0; i < fileData.languages.length; i++) {
    const lang = fileData.languages[i];

    if (typeof lang !== 'object' || lang === null) {
      return { valid: false, error: `Language ${i + 1}: Must be an object` };
    }

    // Validate code
    if (typeof lang.code !== 'string' || lang.code.trim() === '') {
      return { valid: false, error: `Language ${i + 1}: code must be a non-empty string` };
    }

    // Validate name
    if (typeof lang.name !== 'string' || lang.name.trim() === '') {
      return { valid: false, error: `Language ${i + 1}: name must be a non-empty string` };
    }

    const code = lang.code.trim();

    // Check for duplicate language codes
    if (validLanguageCodes.has(code)) {
      return { valid: false, error: `Language ${i + 1}: Duplicate language code "${code}"` };
    }

    validLanguageCodes.add(code);
    languages.push({ code, name: lang.name.trim() });
  }

  // Check if questions is an array
  if (!Array.isArray(fileData.questions)) {
    return { valid: false, error: 'YAML file must contain a questions array' };
  }

  const questions: QuestionImport[] = [];
  const warnings: string[] = [];
  const validTypes = new Set<string>(['P', 'TF', 'FB']);

  for (let i = 0; i < fileData.questions.length; i++) {
    const q = fileData.questions[i];

    // Validate question structure
    if (typeof q !== 'object' || q === null) {
      return { valid: false, error: `Question ${i + 1}: Must be an object` };
    }

    // Helper to get a prompt for error messages (use first translation if available)
    const getPromptHint = (): string => {
      if (Array.isArray(q.translations) && q.translations.length > 0) {
        const firstTranslation = q.translations[0];

        if (firstTranslation && typeof firstTranslation.prompt === 'string') {
          const prompt = firstTranslation.prompt.trim();
          const maxLength = 60;

          return prompt.length > maxLength ? ` ("${prompt.substring(0, maxLength)}...")` : ` ("${prompt}")`;
        }
      }

      return '';
    };

    // Validate type. PG and PS were merged into P (Points); older files still use them.
    if (q.type === 'PG' || q.type === 'PS') {
      q.type = 'P';
    }

    if (!validTypes.has(q.type)) {
      return {
        valid: false,
        error: `Question ${i + 1}${getPromptHint()}: Invalid type "${q.type}". Must be P, TF, or FB (PG and PS are read as P)`
      };
    }

    // Validate maxPoints. A Fill in the blank question is worth its blanks, so its maxPoints is optional (#63).
    if (q.type !== 'FB' && (typeof q.maxPoints !== 'number' || q.maxPoints <= 0)) {
      return {
        valid: false,
        error: `Question ${i + 1}${getPromptHint()}: maxPoints must be a positive number`
      };
    }

    // Validate seconds
    if (typeof q.seconds !== 'number' || q.seconds <= 0) {
      return {
        valid: false,
        error: `Question ${i + 1}${getPromptHint()}: seconds must be a positive number`
      };
    }

    // Validate info array
    if (!Array.isArray(q.translations) || q.translations.length === 0) {
      return {
        valid: false,
        error: `Question ${i + 1}: Must have at least one translation entry`
      };
    }

    // Track which languages have translations for this question
    const questionLanguages = new Set<string>();

    // Validate each translation entry
    for (let j = 0; j < q.translations.length; j++) {
      const translation = q.translations[j];

      if (typeof translation !== 'object' || translation === null) {
        return {
          valid: false,
          error: `Question ${i + 1}${getPromptHint()}, Translation ${j + 1}: Must be an object`
        };
      }

      // Validate language code
      if (typeof translation.lang !== 'string' || !validLanguageCodes.has(translation.lang)) {
        return {
          valid: false,
          error: `Question ${i + 1}${getPromptHint()}, Translation ${j + 1}: Invalid or unknown language code "${
            translation.lang
          }"`
        };
      }

      // Check for duplicate language in this question
      if (questionLanguages.has(translation.lang)) {
        return {
          valid: false,
          error: `Question ${i + 1}${getPromptHint()}: Duplicate translation for language "${translation.lang}"`
        };
      }

      questionLanguages.add(translation.lang);

      // Validate prompt
      if (typeof translation.prompt !== 'string' || translation.prompt.trim() === '') {
        return {
          valid: false,
          error: `Question ${i + 1}${getPromptHint()}, Translation ${j + 1}: prompt must be a non-empty string`
        };
      }

      // Validate answer
      if (q.type === 'TF') {
        // Older files put a TF answer on every translation; it's checked against the others below.
        if (translation.answer !== undefined && typeof translation.answer !== 'boolean') {
          return {
            valid: false,
            error: `Question ${i + 1}${getPromptHint()}, Translation ${
              j + 1
            }: True/False answer must be a boolean (true or false, not a string)`
          };
        }
      } else {
        // YAML reads an unquoted answer like `1945` as a number; keep it as the text the author wrote
        if (typeof translation.answer === 'number' && Number.isFinite(translation.answer)) {
          translation.answer = String(translation.answer);
        }

        // For other question types, answer must be a non-empty string
        if (typeof translation.answer !== 'string' || translation.answer.trim() === '') {
          return {
            valid: false,
            error: `Question ${i + 1}${getPromptHint()}, Translation ${j + 1}: answer must be a non-empty string`
          };
        }
      }
    }

    // Validate that all languages are present in this question
    const missingLanguages = Array.from(validLanguageCodes).filter((code) => !questionLanguages.has(code));

    if (missingLanguages.length > 0) {
      return {
        valid: false,
        error: `Question ${i + 1}${getPromptHint()}: Missing translations for language(s): ${missingLanguages.join(
          ', '
        )}`
      };
    }

    if (q.type === 'TF') {
      if (q.answer !== undefined && typeof q.answer !== 'boolean') {
        return {
          valid: false,
          error: `Question ${i + 1}${getPromptHint()}: True/False answer must be a boolean (true or false, not a string)`
        };
      }

      // One answer for every language: the question's, and any the translations still carry must agree with it.
      const answers = [
        ...(q.answer !== undefined ? [{ from: 'the question', answer: q.answer as boolean }] : []),
        ...(q.translations as { lang: string; answer?: unknown }[])
          .filter((t) => typeof t.answer === 'boolean')
          .map((t) => ({ from: t.lang, answer: t.answer as boolean }))
      ];

      if (answers.length === 0) {
        return {
          valid: false,
          error: `Question ${i + 1}${getPromptHint()}: True/False question needs an answer: add \`answer: true\` or \`answer: false\``
        };
      }

      if (answers.some((a) => a.answer !== answers[0]!.answer)) {
        return {
          valid: false,
          error: `Question ${i + 1}${getPromptHint()}: True/False answers differ (${answers
            .map((a) => `${a.from}: ${a.answer}`)
            .join(', ')}). A True/False question has one answer for every language.`
        };
      }

      q.answer = answers[0]!.answer;

      for (const translation of q.translations) {
        delete translation.answer;
      }
    } else if (q.answer !== undefined) {
      return {
        valid: false,
        error: `Question ${i + 1}${getPromptHint()}: Only True/False questions have an answer on the question; put each language's answer on its translation`
      };
    }

    // Fill in the blank: one answer part per blank, and the same number of blanks in every language (#14).
    if (q.type === 'FB') {
      for (const translation of q.translations as { lang: string; prompt: string; answer: string }[]) {
        const problem = translationProblem(translation.prompt, translation.answer);

        if (problem) {
          return { valid: false, error: `Question ${i + 1}${getPromptHint()} (${translation.lang}): ${problem}` };
        }
      }

      const mismatch = blankCountMismatch(q.translations);

      if (mismatch) {
        return {
          valid: false,
          error: `Question ${i + 1}${getPromptHint()}: The languages have different numbers of blanks (${mismatch}). Every language needs the same number.`
        };
      }

      // 1 point per blank (#63), whatever the file says.
      const points = fillInTheBlankPoints(q.translations.map((t: { prompt: string }) => t.prompt));

      if (q.maxPoints !== undefined && q.maxPoints !== points) {
        warnings.push(
          `Question ${i + 1}${getPromptHint()}: ${points} ${points === 1 ? 'point' : 'points'}, not ${q.maxPoints}, since fill in the blank is 1 point per blank.`
        );
      }

      q.maxPoints = points;
    }

    questions.push(q as QuestionImport);
  }

  return { valid: true, warnings, languages, questions };
}

/**
 * Converts an event name to a safe filename format
 */
export function toSafeFilename(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-') // Replace non-alphanumeric with hyphens
    .replace(/^-+|-+$/g, '') // Remove leading/trailing hyphens
    .slice(0, 50); // Limit length to 50 characters
}
