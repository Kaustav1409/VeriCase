import { describe, expect, it } from 'vitest';
import { parseAnswerWithCitations } from '../utils/citations';

describe('parseAnswerWithCitations', () => {
  it('converts only valid citation numbers into citation buttons and leaves unknown markers as plain text', () => {
    const parts = parseAnswerWithCitations(
      'Badge log [1] records 22:14, whereas witness [2] states 21:30 (see ref [99]).',
      new Set([1, 2]),
    );

    const citations = parts.filter((p) => p.type === 'citation');
    expect(citations.map((c) => c.number)).toEqual([1, 2]);
    expect(parts.some((p) => p.type === 'text' && p.value.includes('[99]'))).toBe(true);
  });
});
