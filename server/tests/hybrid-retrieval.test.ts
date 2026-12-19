import { describe, expect, it } from 'vitest';
import {
  buildFtsQuery,
  fuseWithRrf,
  shouldAbstainLayer1,
  type FtsCandidate,
  type VectorCandidate,
} from '../src/retrieval/hybrid.js';

function makeSeg(overrides: Partial<VectorCandidate> & { segment_id: string }) {
  return {
    case_id: 'case-1',
    document_id: 'doc-1',
    filename: 'badge_access.log',
    chunk_index: 0,
    content: '2026-10-14 22:14:09 EXIT Badge #4418 East Lab Door',
    page_number: null,
    line_start: 1,
    line_end: 5,
    char_start: 0,
    char_end: 50,
    ...overrides,
  };
}

describe('Task 2.1 — Forensic FTS Query Builder, RRF Fusion & Layer-1 Gate', () => {
  describe('buildFtsQuery', () => {
    it('preserves forensic identifiers, timestamps, IPs, and error codes', () => {
      const q1 = buildFtsQuery('What time was Badge #4418 swiped at 22:14:09?');
      expect(q1).toContain('badge');
      expect(q1).toContain('4418');
      expect(q1).toContain('"22:14:09"');
      expect(q1).not.toMatch(/\bwhat\b/i);

      const q2 = buildFtsQuery('Check IP 192.168.1.44 and error ERR_5042 in logs');
      expect(q2).toContain('"192.168.1.44"');
      expect(q2).toContain('"err_5042"');
      expect(q2).toContain('ip');
      expect(q2).toContain('logs');
    });

    it('returns null safely for empty, punctuation-only, or stopword-only queries', () => {
      expect(buildFtsQuery('')).toBeNull();
      expect(buildFtsQuery('   ?!#()   ')).toBeNull();
      expect(buildFtsQuery('what is the and or')).toBeNull();
    });

    it('caps total FTS terms to prevent overly broad queries', () => {
      const longQuery = Array.from({ length: 30 }, (_, i) => `token${i}`).join(' ');
      const fts = buildFtsQuery(longQuery);
      expect(fts).not.toBeNull();
      expect(fts!.split(' OR ').length).toBe(12);
    });
  });

  describe('fuseWithRrf', () => {
    it('boosts segments present in both vector and FTS lists and preserves both scores', () => {
      const segA: VectorCandidate = { ...makeSeg({ segment_id: 'seg-a', content: 'Vector only passage' }), similarity: 0.91 };
      const segB: VectorCandidate = { ...makeSeg({ segment_id: 'seg-b', content: 'Both vector and FTS passage Badge #4418' }), similarity: 0.80 };
      const ftsB: FtsCandidate = { ...makeSeg({ segment_id: 'seg-b', content: 'Both vector and FTS passage Badge #4418' }), fts_rank: 0.25 };
      const ftsC: FtsCandidate = { ...makeSeg({ segment_id: 'seg-c', content: 'FTS only passage ERR_5042' }), fts_rank: 0.19 };

      const res = fuseWithRrf([segA, segB], [ftsB, ftsC], { topK: 5, rrfK: 60, tokenBudget: 4000 });

      expect(res.segments.map((s) => s.segment_id)).toEqual(['seg-b', 'seg-a', 'seg-c']);
      expect(res.segments[0].vectorSimilarity).toBeCloseTo(0.80);
      expect(res.segments[0].ftsRank).toBeCloseTo(0.25);
      expect(res.segments[0].rrfScore).toBeCloseTo(1 / 62 + 1 / 61, 6);
      expect(res.bestVectorSimilarity).toBeCloseTo(0.91);
      expect(res.ftsMatchCount).toBe(2);
    });

    it('deduplicates same-document identical text but NEVER removes matching text from different documents', () => {
      const sharedText = 'Marcus Vance exited East Lab at 22:14:09 using Badge #4418 according to the door controller.';
      const doc1a: VectorCandidate = { ...makeSeg({ segment_id: 's1', document_id: 'doc-1', content: sharedText }), similarity: 0.9 };
      const doc1b: VectorCandidate = { ...makeSeg({ segment_id: 's2', document_id: 'doc-1', content: sharedText }), similarity: 0.85 };
      const doc2a: VectorCandidate = { ...makeSeg({ segment_id: 's3', document_id: 'doc-2', filename: 'incident_report.pdf', content: sharedText }), similarity: 0.82 };

      const res = fuseWithRrf([doc1a, doc1b, doc2a], [], { topK: 5, rrfK: 60, tokenBudget: 4000 });
      expect(res.segments.map((s) => s.segment_id)).toEqual(['s1', 's3']);
    });

    it('enforces token budget while never dropping the sole top-ranked passage', () => {
      const huge = 'X'.repeat(4000); // ~1000 tokens
      const s1: VectorCandidate = { ...makeSeg({ segment_id: 's1', content: huge }), similarity: 0.9 };
      const s2: VectorCandidate = { ...makeSeg({ segment_id: 's2', document_id: 'doc-2', content: huge }), similarity: 0.8 };

      const res = fuseWithRrf([s1, s2], [], { topK: 5, rrfK: 60, tokenBudget: 500 });
      expect(res.segments.map((s) => s.segment_id)).toEqual(['s1']);
    });
  });

  describe('shouldAbstainLayer1 (Amendment A1)', () => {
    const dummySeg = {
      ...makeSeg({ segment_id: 's1' }),
      vectorSimilarity: 0.2,
      ftsRank: null,
      rrfScore: 1 / 61, // ~0.016 — must NEVER be compared to vectorMinSim (0.35)!
    };

    it('abstains ONLY when bestVectorSimilarity < vectorMinSim AND ftsMatchCount === 0', () => {
      // Low sim + 0 FTS -> ABSTAIN
      expect(shouldAbstainLayer1({ segments: [dummySeg], bestVectorSimilarity: 0.20, ftsMatchCount: 0 }, 0.35)).toBe(true);
      // Low sim + >=1 FTS -> DO NOT abstain (exact keyword match rescued it)
      expect(shouldAbstainLayer1({ segments: [dummySeg], bestVectorSimilarity: 0.10, ftsMatchCount: 1 }, 0.35)).toBe(false);
      // High sim + 0 FTS -> DO NOT abstain (semantic synonym match rescued it)
      expect(shouldAbstainLayer1({ segments: [dummySeg], bestVectorSimilarity: 0.65, ftsMatchCount: 0 }, 0.35)).toBe(false);
      // High sim + >=1 FTS -> DO NOT abstain
      expect(shouldAbstainLayer1({ segments: [dummySeg], bestVectorSimilarity: 0.72, ftsMatchCount: 3 }, 0.35)).toBe(false);
      // Zero segments -> ABSTAIN
      expect(shouldAbstainLayer1({ segments: [], bestVectorSimilarity: 0.90, ftsMatchCount: 2 }, 0.35)).toBe(true);
    });
  });
});
