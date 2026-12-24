import { describe, expect, it, vi } from 'vitest';
import { AnsweringService, formatLocation } from '../src/answering/service.js';
import { validateCitations, verifySupportingHighlight } from '../src/citation-gate/index.js';
import { loadConfig } from '../src/config.js';
import type { CaseRepository } from '../src/cases/repository.js';
import type { DocumentRepository } from '../src/documents/repository.js';
import type { LlmProvider } from '../src/llm-adapter/types.js';
import type { HybridSegment } from '../src/retrieval/hybrid.js';
import type { HybridRetrievalService } from '../src/retrieval/service.js';

function makeHybridSeg(overrides: Partial<HybridSegment> & { segment_id: string }): HybridSegment {
  return {
    case_id: 'case-A',
    document_id: 'doc-1',
    filename: 'badge_access.log',
    chunk_index: 0,
    content: '2026-10-14 21:12:04 ENTRY Badge #4418 East Lab Door.\n2026-10-14 22:14:09 EXIT Badge #4418 East Lab Door.',
    page_number: null,
    line_start: 1,
    line_end: 2,
    char_start: 0,
    char_end: 105,
    vectorSimilarity: 0.85,
    ftsRank: 0.3,
    rrfScore: 1 / 61 + 1 / 61,
    ...overrides,
  };
}

describe('Step 3 — FR-21 Sentence-Level Highlighting', () => {
  it('selects the exact source sentence and offsets from stored verbatim text', () => {
    const content =
      '2026-10-14 21:12:04 ENTRY Badge #4418 East Lab Door.\n2026-10-14 22:14:09 EXIT Badge #4418 East Lab Door.';
    const target = '2026-10-14 22:14:09 EXIT Badge #4418 East Lab Door.';

    const hl = verifySupportingHighlight(content, target);
    expect(hl.verified).toBe(true);
    expect(hl.text).toBe(target);
    expect(hl.start).toBe(content.indexOf(target));
    expect(hl.end).toBe(content.indexOf(target) + target.length);
    expect(content.slice(hl.start!, hl.end!)).toBe(target);
  });

  it('handles punctuation, irregular whitespace/newlines, and Unicode characters cleanly', () => {
    const content =
      'Witness José Müller stated:\t“He left the café — near East Lab — at   21:30!”\r\nLater verified by security.';
    const candidate = 'Witness José Müller stated: “He left the café — near East Lab — at 21:30!”';

    const hl = verifySupportingHighlight(content, candidate);
    expect(hl.verified).toBe(true);
    // Preserves original tab and triple-space from stored source text (never LLM-reconstructed!)
    expect(hl.text).toBe('Witness José Müller stated:\t“He left the café — near East Lab — at   21:30!”');
    expect(content.slice(hl.start!, hl.end!)).toBe(hl.text);
  });

  it('drops highlight safely for altered/fabricated excerpts or missing/null inputs without crashing', () => {
    const content = '2026-10-14 22:14:09 EXIT Badge #4418 East Lab Door.';

    // Altered timestamp (22:15:00 instead of 22:14:09)
    const altered = verifySupportingHighlight(content, '2026-10-14 22:15:00 EXIT Badge #4418 East Lab Door.');
    expect(altered).toEqual({ verified: false, text: null, start: null, end: null });

    // Missing / null / empty inputs
    expect(verifySupportingHighlight(null, 'anything')).toEqual({ verified: false, text: null, start: null, end: null });
    expect(verifySupportingHighlight(content, null)).toEqual({ verified: false, text: null, start: null, end: null });
    expect(verifySupportingHighlight('', '   ')).toEqual({ verified: false, text: null, start: null, end: null });
  });
});

describe('Step 3 — Dedicated Citation Validation Gate', () => {
  it('passes valid multi-segment citations with verified highlights', () => {
    const seg1 = makeHybridSeg({ segment_id: 'seg-1', document_id: 'doc-1', filename: 'badge_access.log' });
    const seg2 = makeHybridSeg({
      segment_id: 'seg-2',
      document_id: 'doc-2',
      filename: 'witness.md',
      content: 'Elena confirmed Marcus Vance left around 21:30 through the rear corridor.',
    });
    const map = new Map<number, HybridSegment>([
      [1, seg1],
      [2, seg2],
    ]);

    const res = validateCitations({
      caseId: 'case-A',
      llmOutput: {
        status: 'CONFLICTING',
        answer_text: 'Badge log [1] records 22:14:09 exit, whereas Elena [2] states around 21:30.',
        cited_numbers: [1, 2],
        uncertainty_notes: 'Exit times conflict across two documents.',
        supporting_sentences: [
          { citation_number: 1, sentence: '2026-10-14 22:14:09 EXIT Badge #4418 East Lab Door.' },
          { citation_number: 2, sentence: 'Elena confirmed Marcus Vance left around 21:30 through the rear corridor.' },
        ],
      },
      segmentMap: map,
      indexedDocumentIds: new Set(['doc-1', 'doc-2']),
      formatLocation,
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.citations).toHaveLength(2);
      expect(res.excerpts).toHaveLength(2);
      expect(res.citations[0].supporting_sentence).toBe('2026-10-14 22:14:09 EXIT Badge #4418 East Lab Door.');
      expect(res.citations[0].highlight_start).not.toBeNull();
      expect(res.citations[1].supporting_sentence).toContain('Elena confirmed');
      expect(res.droppedHighlights).toBe(0);
    }
  });

  it('rejects unknown citation IDs, inline unmapped [n], cross-case segments, unindexed docs, and unsupported claims', () => {
    const seg1 = makeHybridSeg({ segment_id: 'seg-1', case_id: 'case-A', document_id: 'doc-1' });
    const crossCaseSeg = makeHybridSeg({ segment_id: 'seg-2', case_id: 'case-B', document_id: 'doc-2' });
    const map = new Map<number, HybridSegment>([
      [1, seg1],
      [2, crossCaseSeg],
    ]);

    // Unknown ID [99]
    const unknown = validateCitations({
      caseId: 'case-A',
      llmOutput: {
        status: 'ANSWERED',
        answer_text: 'Badge #4418 exited at 22:14:09 [99].',
        cited_numbers: [99],
        supporting_sentences: [],
      },
      segmentMap: map,
      formatLocation,
    });
    expect(unknown.ok).toBe(false);

    // Inline fabricated [5] not in map
    const inlineFake = validateCitations({
      caseId: 'case-A',
      llmOutput: {
        status: 'ANSWERED',
        answer_text: 'Badge #4418 exited at 22:14:09 [1][5].',
        cited_numbers: [1],
        supporting_sentences: [],
      },
      segmentMap: map,
      formatLocation,
    });
    expect(inlineFake.ok).toBe(false);

    // Cross-case segment [2]
    const crossCase = validateCitations({
      caseId: 'case-A',
      llmOutput: {
        status: 'ANSWERED',
        answer_text: 'Badge #4418 exited at 22:14:09 [2].',
        cited_numbers: [2],
        supporting_sentences: [],
      },
      segmentMap: map,
      formatLocation,
    });
    expect(crossCase.ok).toBe(false);

    // Unindexed document
    const unindexed = validateCitations({
      caseId: 'case-A',
      llmOutput: {
        status: 'ANSWERED',
        answer_text: 'Badge #4418 exited at 22:14:09 [1].',
        cited_numbers: [1],
        supporting_sentences: [],
      },
      segmentMap: map,
      indexedDocumentIds: new Set(['other-doc']),
      formatLocation,
    });
    expect(unindexed.ok).toBe(false);

    // Completely unsupported claim citing [1]
    const unsupported = validateCitations({
      caseId: 'case-A',
      llmOutput: {
        status: 'ANSWERED',
        answer_text: 'Spaceship Voyager landed near Jupiter carrying purple diamonds [1].',
        cited_numbers: [1],
        supporting_sentences: [],
      },
      segmentMap: map,
      indexedDocumentIds: new Set(['doc-1']),
      formatLocation,
    });
    expect(unsupported.ok).toBe(false);
  });

  it('drops an altered supporting_sentence highlight while preserving the valid verbatim excerpt', () => {
    const seg1 = makeHybridSeg({ segment_id: 'seg-1', case_id: 'case-A', document_id: 'doc-1' });
    const map = new Map<number, HybridSegment>([[1, seg1]]);

    const res = validateCitations({
      caseId: 'case-A',
      llmOutput: {
        status: 'ANSWERED',
        answer_text: 'Badge #4418 exited East Lab at 22:14:09 [1].',
        cited_numbers: [1],
        supporting_sentences: [
          { citation_number: 1, sentence: 'Fabricated sentence not in the source file.' },
        ],
      },
      segmentMap: map,
      indexedDocumentIds: new Set(['doc-1']),
      formatLocation,
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.droppedHighlights).toBe(1);
      expect(res.excerpts[0].supporting_sentence).toBeNull();
      expect(res.excerpts[0].highlight_start).toBeNull();
      expect(res.excerpts[0].content).toBe(seg1.content);
    }
  });
});

describe('Step 3 — One Silent Retry & Safe Abstention in AnsweringService', () => {
  const cfg = loadConfig({ ...process.env, VECTOR_MIN_SIM: '0.35' });
  const seg1 = makeHybridSeg({ segment_id: 'seg-1', case_id: 'case-A', document_id: 'doc-1' });

  function makeService(llm: LlmProvider) {
    const caseRepo = {
      findOwnedById: vi.fn().mockResolvedValue({
        case_id: 'case-A',
        owner_user_id: 'user-A',
        title: 'Case A',
        description: '',
        created_at: '2026-12-23T00:00:00.000Z',
        updated_at: '2026-12-23T00:00:00.000Z',
      }),
    } as unknown as CaseRepository;

    const docRepo = {
      listOwnedByCase: vi.fn().mockResolvedValue([
        { document_id: 'doc-1', case_id: 'case-A', status: 'INDEXED' },
      ]),
    } as unknown as DocumentRepository;

    const hybridRetrieval = {
      retrieve: vi.fn().mockResolvedValue({
        segments: [seg1],
        bestVectorSimilarity: 0.85,
        ftsMatchCount: 1,
        vectorMatchCount: 1,
      }),
    } as unknown as HybridRetrievalService;

    return new AnsweringService(caseRepo, docRepo, hybridRetrieval, llm, cfg);
  }

  it('invokes exactly ONE silent retry on invalid citation and returns validated answer when retry succeeds', async () => {
    const generateGroundedAnswer = vi
      .fn()
      .mockResolvedValueOnce({
        status: 'ANSWERED',
        answer_text: 'Badge #4418 exited at 22:14:09 [99].',
        cited_numbers: [99],
        supporting_sentences: [],
      })
      .mockResolvedValueOnce({
        status: 'ANSWERED',
        answer_text: 'Badge #4418 exited East Lab at 22:14:09 [1].',
        cited_numbers: [1],
        supporting_sentences: [
          { citation_number: 1, sentence: '2026-10-14 22:14:09 EXIT Badge #4418 East Lab Door.' },
        ],
      });

    const service = makeService({ modelId: 'mock', generateGroundedAnswer });
    const res = await service.ask('case-A', 'When did Badge #4418 exit East Lab?', 'user-A');

    expect(generateGroundedAnswer).toHaveBeenCalledTimes(2);
    expect(generateGroundedAnswer.mock.calls[1][0].strictRetry).toBe(true);
    expect(generateGroundedAnswer.mock.calls[1][0].retryFeedback).toContain('99');
    expect(res.status).toBe('ANSWERED');
    expect(res.citations[0].segment_id).toBe('seg-1');
    expect(res.excerpts[0].supporting_sentence).toBe('2026-10-14 22:14:09 EXIT Badge #4418 East Lab Door.');
  });

  it('returns safe ABSTAINED with zero citations if the single silent retry still fails validation', async () => {
    const generateGroundedAnswer = vi.fn().mockResolvedValue({
      status: 'ANSWERED',
      answer_text: 'Badge #4418 exited at 22:14:09 [99].',
      cited_numbers: [99],
      supporting_sentences: [],
    });

    const service = makeService({ modelId: 'mock', generateGroundedAnswer });
    const res = await service.ask('case-A', 'When did Badge #4418 exit East Lab?', 'user-A');

    // Strictly 2 calls total: 1 initial + 1 silent retry (never infinite)
    expect(generateGroundedAnswer).toHaveBeenCalledTimes(2);
    expect(res.status).toBe('ABSTAINED');
    expect(res.citations).toEqual([]);
    expect(res.excerpts).toEqual([]);
    expect(res.answer_text).not.toContain('strictRetry');
    expect(res.answer_text).not.toContain('[99]');
  });

  it('does NOT retry on infrastructure / provider errors (ERR-07) or malformed JSON (ERR-08)', async () => {
    const infraErr = vi.fn().mockRejectedValue(new Error('503 Service Unavailable'));
    const svc1 = makeService({ modelId: 'mock', generateGroundedAnswer: infraErr });
    await expect(svc1.ask('case-A', 'When did Badge #4418 exit?', 'user-A')).rejects.toMatchObject({
      errorId: 'ERR-07',
      statusCode: 503,
    });
    expect(infraErr).toHaveBeenCalledTimes(1);

    const parseErr = vi.fn().mockRejectedValue(new SyntaxError('Bad JSON'));
    const svc2 = makeService({ modelId: 'mock', generateGroundedAnswer: parseErr });
    await expect(svc2.ask('case-A', 'When did Badge #4418 exit?', 'user-A')).rejects.toMatchObject({
      errorId: 'ERR-08',
      statusCode: 502,
    });
    expect(parseErr).toHaveBeenCalledTimes(1);
  });
});
