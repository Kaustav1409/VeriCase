import type { GroundedAnswerRequest, LlmAnswerOutput, LlmProvider } from './types.js';

/**
 * Deterministic offline LLM provider for unit/integration tests (Amendment A7).
 * Selects evidence blocks that share query tokens and returns a strictly cited
 * answer with exact verbatim supporting sentences, or ABSTAINED when no overlap exists.
 */
export class MockLlmProvider implements LlmProvider {
  readonly modelId = 'mock-llm-v1';

  async generateGroundedAnswer(req: GroundedAnswerRequest): Promise<LlmAnswerOutput> {
    if (req.evidence.length === 0) {
      return {
        status: 'ABSTAINED',
        answer_text: 'Insufficient evidence in the uploaded case documents to answer this question.',
        cited_numbers: [],
        uncertainty_notes: 'No supporting passages were retrieved.',
        supporting_sentences: [],
      };
    }

    const queryTokens = new Set(
      req.question
        .toLowerCase()
        .replace(/[^a-z0-9#.:_-]+/g, ' ')
        .split(/\s+/)
        .filter((t) => t.length >= 3),
    );

    const matched = req.evidence.filter((ev) => {
      const lower = ev.content.toLowerCase();
      let hits = 0;
      for (const tok of queryTokens) {
        if (lower.includes(tok)) hits += 1;
      }
      return hits > 0;
    });

    if (matched.length === 0) {
      return {
        status: 'ABSTAINED',
        answer_text: 'The uploaded case documents do not contain sufficient evidence to answer this question.',
        cited_numbers: [],
        uncertainty_notes: 'Retrieved passages did not contain facts answering the question.',
        supporting_sentences: [],
      };
    }

    const top = matched.slice(0, 2);
    const citedNumbers = top.map((e) => e.citationNumber);
    const supportingSentences = top.map((e) => {
      const firstLine =
        e.content
          .split(/\r?\n/)
          .map((l) => l.trim())
          .find((l) => l.length > 0) ?? e.content.trim();
      return { citation_number: e.citationNumber, sentence: firstLine };
    });

    const summaryParts = top.map(
      (e, i) => `According to ${e.filename} [${e.citationNumber}], ${supportingSentences[i].sentence}`,
    );

    return {
      status: 'ANSWERED',
      answer_text: summaryParts.join(' '),
      cited_numbers: citedNumbers,
      uncertainty_notes: null,
      supporting_sentences: supportingSentences,
    };
  }
}
