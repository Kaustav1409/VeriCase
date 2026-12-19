export type AnswerTextPart =
  | { type: 'text'; value: string }
  | { type: 'citation'; number: number; raw: string };

/**
 * Splits grounded answer prose on inline `[n]` markers.
 * Only markers present in `validCitationNumbers` become interactive citation buttons;
 * any other bracketed text renders safely as plain text.
 */
export function parseAnswerWithCitations(
  answerText: string,
  validCitationNumbers: Set<number>,
): AnswerTextPart[] {
  if (!answerText) return [];

  const parts: AnswerTextPart[] = [];
  const regex = /\[(\d+)\]/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(answerText)) !== null) {
    const start = match.index;
    const raw = match[0];
    const num = Number(match[1]);

    if (start > lastIdx) {
      parts.push({ type: 'text', value: answerText.slice(lastIdx, start) });
    }

    if (validCitationNumbers.has(num)) {
      parts.push({ type: 'citation', number: num, raw });
    } else {
      parts.push({ type: 'text', value: raw });
    }

    lastIdx = start + raw.length;
  }

  if (lastIdx < answerText.length) {
    parts.push({ type: 'text', value: answerText.slice(lastIdx) });
  }

  return parts;
}
