import { describe, expect, it, vi } from 'vitest';
import { ZodError } from 'zod';
import {
  AnsweringService,
  classifyLlmProviderError,
  DEFAULT_LLM_TRANSIENT_RETRY_DELAY_MS,
} from '../src/answering/service.js';
import { loadConfig } from '../src/config.js';
import type { DocumentRepository } from '../src/documents/repository.js';
import {
  buildUserPrompt,
  GeminiLlmProvider,
  RESPONSE_SCHEMA,
} from '../src/llm-adapter/gemini.js';
import type { LlmProvider } from '../src/llm-adapter/types.js';
import type { HybridRetrievalService } from '../src/retrieval/service.js';

describe('Step 7.1 — GeminiLlmProvider Structured Output Compatibility (Offline)', () => {
  it('passes responseSchema (typed as SDK Schema) and omits responseJsonSchema', async () => {
    const provider = new GeminiLlmProvider({
      apiKey: 'test-offline-dummy-key',
      model: 'gemini-3.5-flash-lite',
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

    expect(callArg.model).toBe('gemini-3.5-flash-lite');
    expect(callArg.config.responseMimeType).toBe('application/json');
    expect(callArg.config.responseSchema).toBe(RESPONSE_SCHEMA);
    expect(callArg.config.responseJsonSchema).toBeUndefined();
    expect(callArg.config.temperature).toBe(0.1);
    expect(callArg.config.abortSignal).toBeInstanceOf(AbortSignal);
  });

  it('parses ABSTAINED responses cleanly and throws SyntaxError / ZodError on malformed outputs', async () => {
    const provider = new GeminiLlmProvider({
      apiKey: 'test-offline-dummy-key',
      model: 'gemini-3.5-flash-lite',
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

describe('Step 8 B3 — ERR-07 Sanitized Classification & Bounded Transient Retry', () => {
  it('classifies all 7 LLM error categories accurately and marks only 429 and 503 as retryable', () => {
    expect(DEFAULT_LLM_TRANSIENT_RETRY_DELAY_MS).toBe(1500);

    expect(classifyLlmProviderError(Object.assign(new Error('429'), { status: 429 }))).toEqual({
      cause: 'rate_limit_429',
      upstreamStatus: 429,
      retryable: true,
    });
    expect(
      classifyLlmProviderError(new Error('ApiError: {"error":{"code":503,"status":"UNAVAILABLE"}}')),
    ).toEqual({
      cause: 'upstream_5xx',
      upstreamStatus: 503,
      retryable: true,
    });
    expect(classifyLlmProviderError(Object.assign(new Error('500'), { status: 500 }))).toEqual({
      cause: 'upstream_5xx',
      upstreamStatus: 500,
      retryable: false,
    });
    expect(classifyLlmProviderError(Object.assign(new Error('Aborted'), { name: 'AbortError' }))).toEqual({
      cause: 'timeout',
      upstreamStatus: null,
      retryable: false,
    });
    expect(classifyLlmProviderError(new Error('Empty response from LLM provider'))).toEqual({
      cause: 'empty_response',
      upstreamStatus: null,
      retryable: false,
    });
    expect(classifyLlmProviderError(new TypeError('fetch failed'))).toEqual({
      cause: 'network_error',
      upstreamStatus: null,
      retryable: false,
    });
    for (const code of [400, 401, 403, 404]) {
      expect(classifyLlmProviderError(Object.assign(new Error('4xx'), { status: code }))).toEqual({
        cause: 'provider_4xx',
        upstreamStatus: code,
        retryable: false,
      });
    }
    expect(classifyLlmProviderError(new Error('Something unexpected'))).toEqual({
      cause: 'unknown_provider_error',
      upstreamStatus: null,
      retryable: false,
    });
  });

  function makeAnsweringHarness(generateSpy: ReturnType<typeof vi.fn>) {
    const caseId = 'case-err07-test';
    const docId = 'doc-1';
    const retrieveSpy = vi.fn(async () => ({
      segments: [
        {
          segment_id: 'seg-1',
          case_id: caseId,
          document_id: docId,
          filename: 'badge_access.log',
          chunk_index: 0,
          content: '2026-10-14 21:12:04 ENTRY Badge #4418 East Lab Door (Marcus Vance)',
          page_number: null,
          line_start: 4,
          line_end: 4,
          char_start: 0,
          char_end: 66,
          vectorSimilarity: 0.91,
          vectorRank: 1,
          ftsRank: 1,
          rrfScore: 0.032,
        },
      ],
      bestVectorSimilarity: 0.91,
      ftsMatchCount: 1,
      candidateCount: 1,
    }));

    const docRepo = {
      listByCase: vi.fn(async () => [{ document_id: docId, status: 'INDEXED' }]),
    } as unknown as DocumentRepository;

    const retrieval = {
      retrieve: retrieveSpy,
    } as unknown as HybridRetrievalService;

    const llm: LlmProvider = {
      modelId: 'gemini-3.5-flash-lite',
      generateGroundedAnswer: generateSpy as unknown as LlmProvider['generateGroundedAnswer'],
    };

    const cfg = loadConfig({ NODE_ENV: 'test', EMBEDDING_DIM: '64' });
    // Use 0ms retry delay in unit tests for deterministic speed
    const service = new AnsweringService(docRepo, retrieval, llm, cfg, 0);
    return { service, caseId, retrieveSpy };
  }

  it('retries exactly once on 429 without repeating retrieval, succeeds on attempt 2, and logs only sanitized fields', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const generateSpy = vi
      .fn()
      .mockRejectedValueOnce(
        Object.assign(
          new Error('429 rate limit for key=AIzaSySecretLeak999999999999999999999'),
          { status: 429 },
        ),
      )
      .mockResolvedValueOnce({
        status: 'ANSWERED',
        answer_text: 'Badge #4418 entered at 21:12:04 [1].',
        cited_numbers: [1],
        uncertainty_notes: null,
        supporting_sentences: [
          {
            citation_number: 1,
            sentence: '2026-10-14 21:12:04 ENTRY Badge #4418 East Lab Door (Marcus Vance)',
          },
        ],
      });

    try {
      const { service, caseId, retrieveSpy } = makeAnsweringHarness(generateSpy);
      const res = await service.ask(caseId, 'When did Badge #4418 enter?');

      expect(res.status).toBe('ANSWERED');
      expect(res.citations).toHaveLength(1);
      expect(generateSpy).toHaveBeenCalledTimes(2);
      expect(retrieveSpy).toHaveBeenCalledTimes(1); // Retrieval NOT repeated!

      // Verify sanitized log output contains ONLY safe fields and ZERO secrets/messages/evidence
      expect(errSpy).toHaveBeenCalledTimes(1);
      const loggedStr = String(errSpy.mock.calls[0]?.[0] ?? '');
      const loggedObj = JSON.parse(loggedStr) as Record<string, unknown>;
      expect(Object.keys(loggedObj).sort()).toEqual([
        'cause',
        'elapsed_ms',
        'error_id',
        'level',
        'retry_attempt',
        'upstream_status',
      ]);
      expect(loggedObj.error_id).toBe('ERR-07');
      expect(loggedObj.cause).toBe('rate_limit_429');
      expect(loggedObj.upstream_status).toBe(429);
      expect(loggedObj.retry_attempt).toBe(1);
      expect(loggedStr).not.toContain('AIzaSySecretLeak');
      expect(loggedStr).not.toContain('Marcus Vance');
      expect(loggedStr).not.toContain('When did Badge');
    } finally {
      errSpy.mockRestore();
    }
  });

  it('retries at most once on persistent 503 and throws friendly 503 ERR-07; does NOT retry 400/401/403/404/timeout/empty/ERR-08', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      // Persistent 503 -> exactly 2 attempts, then throws 503 ERR-07
      const spy503 = vi
        .fn()
        .mockRejectedValue(Object.assign(new Error('Service unavailable'), { status: 503 }));
      const h503 = makeAnsweringHarness(spy503);
      await expect(h503.service.ask(h503.caseId, 'Question?')).rejects.toMatchObject({
        statusCode: 503,
        errorId: 'ERR-07',
        message: 'AI response service is temporarily unavailable. Please try again shortly.',
      });
      expect(spy503).toHaveBeenCalledTimes(2);
      expect(h503.retrieveSpy).toHaveBeenCalledTimes(1);

      // Non-retryable errors: 400, 401, 403, 404, AbortError (timeout), empty response -> exactly 1 attempt each
      const nonRetryableErrors = [
        Object.assign(new Error('Bad Request'), { status: 400 }),
        Object.assign(new Error('Unauthorized'), { status: 401 }),
        Object.assign(new Error('Forbidden'), { status: 403 }),
        Object.assign(new Error('Not Found'), { status: 404 }),
        Object.assign(new Error('Aborted'), { name: 'AbortError' }),
        new Error('Empty response from LLM provider'),
      ];
      for (const nonRetryErr of nonRetryableErrors) {
        const spy = vi.fn().mockRejectedValueOnce(nonRetryErr);
        const h = makeAnsweringHarness(spy);
        await expect(h.service.ask(h.caseId, 'Question?')).rejects.toMatchObject({
          statusCode: 503,
          errorId: 'ERR-07',
        });
        expect(spy).toHaveBeenCalledTimes(1);
      }

      // SyntaxError -> 502 ERR-08, 1 attempt only
      const spySyntax = vi.fn().mockRejectedValueOnce(new SyntaxError('Unexpected token'));
      const hSyntax = makeAnsweringHarness(spySyntax);
      await expect(hSyntax.service.ask(hSyntax.caseId, 'Question?')).rejects.toMatchObject({
        statusCode: 502,
        errorId: 'ERR-08',
      });
      expect(spySyntax).toHaveBeenCalledTimes(1);
    } finally {
      errSpy.mockRestore();
    }
  });
});
