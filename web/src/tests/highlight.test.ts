import { describe, expect, it } from 'vitest';
import { sliceHighlightedText } from '../utils/highlight';

describe('FR-21 sliceHighlightedText', () => {
  it('slices exact verbatim text using backend-provided offsets including punctuation & Unicode', () => {
    const content = 'Witness José Müller: “He left the café — near East Lab — at 21:30!”\nEnd of log.';
    const target = '“He left the café — near East Lab — at 21:30!”';
    const start = content.indexOf(target);
    const end = start + target.length;

    const result = sliceHighlightedText(content, start, end);
    expect(result.hasHighlight).toBe(true);
    expect(result.highlighted).toBe(target);
    expect(result.before + result.highlighted + result.after).toBe(content);
  });

  it('falls back safely to full verbatim content for null, negative, reversed, or out-of-bounds offsets', () => {
    const content = '2026-10-14 22:14:09 EXIT Badge #4418 East Lab';

    expect(sliceHighlightedText(content, null, null)).toEqual({
      hasHighlight: false,
      before: content,
      highlighted: '',
      after: '',
    });
    expect(sliceHighlightedText(content, -1, 10).hasHighlight).toBe(false);
    expect(sliceHighlightedText(content, 20, 10).hasHighlight).toBe(false);
    expect(sliceHighlightedText(content, 0, content.length + 5).hasHighlight).toBe(false);
  });
});
