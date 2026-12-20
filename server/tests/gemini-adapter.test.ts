import { describe, expect, it, vi } from 'vitest';
import { ZodError } from 'zod';
import {
  buildUserPrompt,
  GeminiLlmProvider,
  RESPONSE_SCHEMA,
} from '../src/llm-adapter/gemini.js';

describe('Step 7.1 — GeminiLlmProvider Structured Output Compatibility (Offline)', () => {
  it('passes responseSchema (typed as SDK Schema) and omits responseJsonSchema', async () => {
    const provider = new GeminiLlmProvider({
      apiKey: 'test-offline-dummy-key',
      model: 'gemini-2.5-flash',
      temperature: 0.1,
      timeoutMs: 5000,
    });

    const generateContentSpy = vi.fn(async () => ({
      text: JSON.stringify({
        status: 'ANSWERED',
        answer_text: 'Badge #4418 entered East Lab at 21:12:04 [1].',
        cited_numbers: [1],
        uncertainty_notes: null,
        supporting_sentences: [
          {
            citation_number: 1,
            sentence: '2026-10-14 21:12:04 ENTRY Badge #4418 East Lab Door (Marcus Vance)',
          },
        ],
      }),
    }));

    // Replace internal SDK client's generateContent with offline spy (zero network calls)
    (
      provider as unknown as {
        ai: { models: { generateContent: typeof generateContentSpy } };
      }
    ).ai = { models: { generateContent: generateContentSpy } };

    const out = await provider.generateGroundedAnswer({
      question: 'At what time did Badge #4418 enter the East Lab?',
      evidence: [
        {
          citationNumber: 1,
          filename: 'badge_access.log',
          locationLabel: 'Line 4',
          content: '2026-10-14 21:12:04 ENTRY Badge #4418 East Lab Door (Marcus Vance)',
        },
      ],
    });

    expect(out.status).toBe('ANSWERED');
    expect(out.cited_numbers).toEqual([1]);
    expect(out.uncertainty_notes).toBeNull();
    expect(out.supporting_sentences).toHaveLength(1);

    expect(generateContentSpy).toHaveBeenCalledTimes(1);
    const callArg = (generateContentSpy.mock.calls[0] as unknown as [
      {
        model: string;
        contents: string;
        config: Record<string, unknown>;
      },
    ])[0];

    expect(callArg.model).toBe('gemini-2.5-flash');
    expect(callArg.config.responseMimeType).toBe('application/json');
    expect(callArg.config.responseSchema).toBe(RESPONSE_SCHEMA);
    expect(callArg.config.responseJsonSchema).toBeUndefined();
    expect(callArg.config.temperature).toBe(0.1);
    expect(callArg.config.abortSignal).toBeInstanceOf(AbortSignal);
  });

  it('parses ABSTAINED responses cleanly and throws SyntaxError / ZodError on malformed outputs', async () => {
    const provider = new GeminiLlmProvider({
      apiKey: 'test-offline-dummy-key',
      model: 'gemini-2.5-flash',
      temperature: 0.1,
      timeoutMs: 5000,
    });

    const mockGenerate = vi
      .fn()
      .mockResolvedValueOnce({
        text: JSON.stringify({
          status: 'ABSTAINED',
          answer_text: 'No license plate number appears in the uploaded evidence.',
          cited_numbers: [],
          uncertainty_notes: 'Parking lot records are missing.',
          supporting_sentences: [],
        }),
      })
      .mockResolvedValueOnce({ text: '{not-valid-json' })
      .mockResolvedValueOnce({
        text: JSON.stringify({
          status: 'INVALID_STATUS',
          answer_text: 'Bad status',
          cited_numbers: [],
          supporting_sentences: [],
        }),
      });

    (
      provider as unknown as {
        ai: { models: { generateContent: typeof mockGenerate } };
      }
    ).ai = { models: { generateContent: mockGenerate } };

    const req = {
      question: 'What was the license plate?',
      evidence: [
        {
          citationNumber: 1,
          filename: 'witness_statement_elena.md',
          locationLabel: 'Lines 1-3',
          content: 'I did not record any license plate.',
        },
      ],
    };

    const abstained = await provider.generateGroundedAnswer(req);
    expect(abstained.status).toBe('ABSTAINED');
    expect(abstained.cited_numbers).toEqual([]);

    await expect(provider.generateGroundedAnswer(req)).rejects.toBeInstanceOf(SyntaxError);
    await expect(provider.generateGroundedAnswer(req)).rejects.toBeInstanceOf(ZodError);
  });

  it('wraps evidence inside <evidence_document> delimiters and includes retry feedback only on strictRetry', () => {
    const normalPrompt = buildUserPrompt({
      question: 'Who entered?',
      evidence: [
        {
          citationNumber: 1,
          filename: 'badge_access.log',
          locationLabel: 'Line 4',
          content: 'ENTRY Badge #4418',
        },
      ],
    });
    expect(normalPrompt).toContain('<evidence_document id="1" file="badge_access.log" location="Line 4">');
    expect(normalPrompt).not.toContain('IMPORTANT RETRY INSTRUCTION');

    const retryPrompt = buildUserPrompt({
      question: 'Who entered?',
      evidence: [
        {
          citationNumber: 1,
          filename: 'badge_access.log',
          locationLabel: 'Line 4',
          content: 'ENTRY Badge #4418',
        },
      ],
      strictRetry: true,
      retryFeedback: 'Citation [9] does not exist',
    });
    expect(retryPrompt).toContain('IMPORTANT RETRY INSTRUCTION');
    expect(retryPrompt).toContain('Citation [9] does not exist');
  });
});
