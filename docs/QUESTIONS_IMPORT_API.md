# Questions Import/Export API

## Endpoints

### Import Questions

**POST** `/api/events/:eventId/questions/import`

Imports questions from a YAML file for a specific event. This endpoint replaces all existing questions for the event and brings the event's languages in line with the file (see [Languages Section](#languages-section)). It is all or nothing: if anything fails, the event is left as it was.

### Export Questions

**GET** `/api/events/:eventId/questions/export`

Exports all questions for a specific event as a YAML file. The exported file can be used for backup or to import into another event.

## Requirements

- User must be authenticated (have a valid session)
- User must have `owner` or `admin` role for the event
- File must be a valid YAML file (.yaml or .yml extension)
- File must include a `languages` section defining all languages used in questions

## Request Format

**Content-Type:** `multipart/form-data`

**Form Data:**

- `file` (File): YAML file containing languages and questions
- `teamLanguage` (optional): code of a language in the file. Teams whose language the file leaves out move to it. Send it after a `409` that lists `missingLanguages`.
- `teamLanguages` (optional): JSON object of team id to a language code in the file, e.g. `{"0195…":"en","0196…":"es"}`, to move each stranded team to its own language. It wins over `teamLanguage`, which still covers any team it leaves out.
- `deleteAnswers` (optional): `true` to allow erasing the answers (and grades) already recorded for the event. Send it after a `409` with an `answerCount`.

## YAML File Format

The file must contain an object with two main sections: `languages` and `questions`. See `questions-example.yaml` for a complete example.

### Root Structure

```yaml
languages:
  - code: en
    name: English
  - code: es
    name: Spanish

questions:
  - type: P
    maxPoints: 10
    # ... question details
```

### Languages Section

The `languages` array defines all languages that will be available for the event. Languages are matched to the event's existing ones by `code`:

- A code the event already has keeps that language, so teams using it stay on it. Its name becomes the file's.
- A code the event doesn't have is added.
- An existing language the file leaves out is deleted. If teams still use it, the import is refused with a `409` unless `teamLanguage` says where to move them.

```yaml
languages:
  - code: en # Required: Language code (e.g., en, es, fr)
    name: English # Required: Language display name
  - code: es
    name: Spanish
```

**Language Object:**

- `code`: String - Unique language code (e.g., "en", "es", "fr")
- `name`: String - Display name for the language (e.g., "English", "Spanish")

### Questions Section

An array of question objects.

### Question Object Structure

```yaml
- type: P # Required: Question type (P, TF, or FB)
  maxPoints: 10 # Required for P and TF: Maximum points (positive number). FB is 1 point per blank
  seconds: 30 # Required: Time limit in seconds (positive number)
  translations: # Required: Array of question translations (at least one)
    - lang: en # Required: Language code (must be defined in languages section)
      prompt: Question? # Required: Question text (non-empty string, supports multi-line)
      answer: Answer # Required for P and FB: Answer text (non-empty string)
```

A True/False question has one answer for every language, so it goes on the question rather than on each translation:

```yaml
- type: TF
  answer: false # Required for TF: true or false (not quoted)
  maxPoints: 1
  seconds: 20
  translations:
    - lang: en
      prompt: The Earth is flat.
      clarification: The Earth is round # Optional: shown with the answer
    - lang: es
      prompt: La Tierra es plana.
      clarification: La Tierra es redonda
```

Older files that put `answer: true`/`answer: false` on every translation of a TF question still import, as long as every language has the same answer.

**Note:** Question prompts support multi-line text using YAML's `|` syntax:

```yaml
- type: P
  maxPoints: 10
  seconds: 30
  translations:
    - lang: en
      prompt: |
        This is a multi-line question.

        You can include multiple paragraphs or instructions.
      answer: Your answer here
```

### Question Types

- **P** (Points): Judges award up to `maxPoints` for a free-text answer. Put guidance on how specific the answer must be in `clarification`. Files using the older `PG` (Points General) and `PS` (Points Specific) still import, as `P`.
- **TF** (True/False): One `answer` on the question, `true` or `false`, the same for every language
- **FB** (Fill in the Blank): Mark each blank in the prompt with 2 or more underscores (`____`). The answer has one part per blank, in order, separated by `|` (`answer: Shadrach | Meshach | Abednego`); commas inside a part are fine. Every language must have the same number of blanks. It's worth 1 point per blank, so `maxPoints` can be left out; a different value is replaced by the blank count, and the response's `warnings` say so.

### Multi-language Support

Each question **must** have a translation for **every** language defined in the `languages` section. This ensures consistency across all questions in the event.

**Example with complete translations:**

```yaml
languages:
  - code: en
    name: English
  - code: es
    name: Spanish
  - code: fr
    name: French

questions:
  - type: P
    maxPoints: 10
    seconds: 30
    translations:
      # All three languages are required for every question
      - lang: en
        prompt: What is the capital of France?
        answer: Paris
      - lang: es
        prompt: ¿Cuál es la capital de Francia?
        answer: París
      - lang: fr
        prompt: Quelle est la capitale de la France?
        answer: Paris
```

**Important:**

- Each question must include a translation for all languages
- Duplicate translations for the same language in a question are not allowed
- The validation will fail if any question is missing a translation for any defined language

## Response Format

### Success Response

**Status:** 200 OK

```json
{
  "ok": true,
  "message": "Questions and languages imported successfully",
  "languageCount": 2,
  "questionCount": 7,
  "warnings": [
    "Question 4 (\"The _____ is the largest planet...\"): 1 point, not 8, since fill in the blank is 1 point per blank."
  ]
}
```

`warnings` lists what the import changed rather than refused (empty when nothing).

### Error Responses

**Status:** 400 Bad Request

```json
{
  "error": "No file provided"
}
```

```json
{
  "error": "File must be a YAML file (.yaml or .yml)"
}
```

```json
{
  "error": "Invalid YAML format: unexpected token"
}
```

```json
{
  "error": "YAML file must contain an object with languages and questions"
}
```

```json
{
  "error": "At least one language must be defined"
}
```

```json
{
  "error": "Language 2: Duplicate language code \"en\""
}
```

```json
{
  "error": "Question 3: Invalid type \"XX\". Must be P, TF, or FB (PG and PS are read as P)"
}
```

```json
{
  "error": "Question 2, Translation 1: Invalid or unknown language code \"de\""
}
```

```json
{
  "error": "Question 3: Missing translations for language(s): es, fr"
}
```

```json
{
  "error": "Question 2: Duplicate translation for language \"en\""
}
```

```json
{
  "error": "Language \"de\" is not in the file"
}
```

**Status:** 409 Conflict

The import would strand teams on a deleted language and/or erase recorded answers, so nothing was changed. The response lists everything that needs a decision; send the same file again with `teamLanguages` (or `teamLanguage`) and/or `deleteAnswers=true` to go ahead. The questions page does this through a dialog.

```json
{
  "error": "Can't import yet: teams use Español (es), which the file leaves out; importing would erase 12 recorded answers.",
  "missingLanguages": [
    {
      "code": "es",
      "name": "Español",
      "teamCount": 2,
      "teams": [
        { "id": "0195…", "number": 2, "name": "Eagles" },
        { "id": "0196…", "number": 5, "name": "Hawks" }
      ]
    }
  ],
  "answerCount": 12,
  "fileLanguages": [{ "code": "en", "name": "English" }]
}
```

- `missingLanguages`: languages the file leaves out that teams still use, each with the `teams` that still need a language, by number (empty when resolved or not an issue)
- `answerCount`: answers that importing would erase (0 when resolved or there are none)
- `fileLanguages`: the file's languages, to choose `teamLanguages` / `teamLanguage` from

**Status:** 401 Unauthorized

```json
{
  "error": "Unauthorized"
}
```

**Status:** 403 Forbidden

```json
{
  "error": "Forbidden"
}
```

**Status:** 500 Internal Server Error

```json
{
  "error": "Something went wrong on our side. Please try again.",
  "requestId": "..."
}
```

## Validation Rules

1. **File Type:** Must be .yaml or .yml
2. **YAML Structure:** Must be a valid YAML object with `languages` and `questions` properties
3. **Languages Section:** Must be a non-empty array
4. **Language Code:** Must be a non-empty string and unique within the file
5. **Language Name:** Must be a non-empty string
6. **Questions Section:** Must be an array
7. **Question Type:** Must be one of: P, TF, FB (the old PG and PS are read as P)
8. **Max Points:** Must be a positive number (optional for FB, which is worth 1 point per blank)
9. **Seconds:** Must be a positive number
10. **Translations Array:** Must have at least one entry
11. **Complete Translations:** Each question must have a translation for **every** language defined in the languages section
12. **No Duplicate Translations:** Each question cannot have multiple translations for the same language
13. **Language Code in Question:** Must match a language code defined in the languages section
14. **Question Prompt:** Must be a non-empty string
15. **Answer:** For P and FB, each translation's answer must be a non-empty string
16. **Fill in the Blank:** Each prompt has at least one blank (2+ underscores), each answer has one `|`-separated part per blank, and every language has the same number of blanks
17. **True/False Answers:** For TF, the question's `answer` must be `true` or `false` (a boolean, not a string). Answers left on the translations by older files must all match it.

## Example Usage

### Using cURL

```bash
curl -X POST \
  -H "Cookie: sessionId=your-session-id" \
  -F "file=@questions.yaml" \
  http://localhost:3000/api/events/123e4567-e89b-12d3-a456-426614174000/questions/import
```

### Using JavaScript Fetch API

```javascript
const fileInput = document.querySelector('input[type="file"]');
const file = fileInput.files[0];

const formData = new FormData();
formData.append('file', file);

const response = await fetch(`/api/events/${eventId}/questions/import`, {
  method: 'POST',
  body: formData
});

const result = await response.json();

if (result.ok) {
  console.log(`Imported ${result.languageCount} languages and ${result.questionCount} questions`);
} else {
  console.error(`Error: ${result.error}`);
}
```

## Export Endpoint Details

### Requirements (Export)

- User must be authenticated (have a valid session)
- User must have `owner` or `admin` role for the event
- Event must have at least one question

### Response Format (Export)

**Success Response**

**Status:** 200 OK

**Content-Type:** `application/x-yaml`

**Content-Disposition:** `attachment; filename="questions-{event-name}.yaml"`

Returns a YAML file in the same format used for import. The file will be automatically downloaded by the browser. The filename is based on the event name, converted to a safe filename format (lowercase, alphanumeric with hyphens, max 50 characters).

**Error Responses**

**Status:** 400 Bad Request

```json
{
  "error": "Nothing to export - event has no languages or questions configured"
}
```

```json
{
  "error": "Language \"de\" is not in the file"
}
```

**Status:** 409 Conflict

The import would strand teams on a deleted language and/or erase recorded answers, so nothing was changed. The response lists everything that needs a decision; send the same file again with `teamLanguages` (or `teamLanguage`) and/or `deleteAnswers=true` to go ahead. The questions page does this through a dialog.

```json
{
  "error": "Can't import yet: teams use Español (es), which the file leaves out; importing would erase 12 recorded answers.",
  "missingLanguages": [
    {
      "code": "es",
      "name": "Español",
      "teamCount": 2,
      "teams": [
        { "id": "0195…", "number": 2, "name": "Eagles" },
        { "id": "0196…", "number": 5, "name": "Hawks" }
      ]
    }
  ],
  "answerCount": 12,
  "fileLanguages": [{ "code": "en", "name": "English" }]
}
```

- `missingLanguages`: languages the file leaves out that teams still use, each with the `teams` that still need a language, by number (empty when resolved or not an issue)
- `answerCount`: answers that importing would erase (0 when resolved or there are none)
- `fileLanguages`: the file's languages, to choose `teamLanguages` / `teamLanguage` from

**Status:** 401 Unauthorized

```json
{
  "error": "Unauthorized"
}
```

**Status:** 403 Forbidden

```json
{
  "error": "Forbidden"
}
```

**Status:** 500 Internal Server Error

```json
{
  "error": "Failed to generate YAML file"
}
```

### Example Usage (Export)

#### Using cURL

```bash
curl -X GET \
  -H "Cookie: sessionId=your-session-id" \
  -o questions.yaml \
  http://localhost:3000/api/events/123e4567-e89b-12d3-a456-426614174000/questions/export
```

#### Using JavaScript Fetch API

```javascript
const response = await fetch(`/api/events/${eventId}/questions/export`);

if (response.ok) {
  // Create a blob from the response
  const blob = await response.blob();

  // Create download link
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  // Filename is automatically set from Content-Disposition header
  a.download = ''; // Browser will use the filename from the header
  document.body.appendChild(a);
  a.click();
  window.URL.revokeObjectURL(url);
  document.body.removeChild(a);
} else {
  const error = await response.json();
  console.error(`Error: ${error.error}`);
}
```

## Important Notes

- **Destructive Operation (Import):** The import endpoint deletes all existing questions AND languages for the event before importing new ones
- **Language Override (Import):** The languages section in the YAML file completely replaces all event languages
- **Transaction Safety (Import):** The import operation is wrapped in a database transaction, so either everything is imported or nothing is (atomic operation)
- **Cascade Deletion:** Deleting languages will cascade delete related questions and question translations due to foreign key constraints
- **No Language Prerequisite:** You don't need to set up languages beforehand - they are defined in the import file
- **File Size (Import):** Bun handles multipart form data efficiently, but consider reasonable file sizes for browser uploads
- **Export Format:** The export endpoint generates YAML in the exact same format as the import endpoint expects, including languages
- **Backup Use Case:** Export can be used to create complete backups of questions and languages before making changes
