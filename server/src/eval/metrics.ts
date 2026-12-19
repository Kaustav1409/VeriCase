import type { AnswerStatus } from '../llm-adapter/types.js';
import type { EvalBenchmarkItem, ExpectedDocRequirement } from './dataset.js';

export type EvalActualStatus = AnswerStatus | 'ERROR';

export interface EvalQuestionOutcome {
  eval_id: string;
  category: EvalBenchmarkItem['category'];
  question: string;
  expected_status: AnswerStatus;
  actual_status: EvalActualStatus;
  passed: boolean;
  status_matched: boolean;
  expected_docs_matched: boolean;
  substrings_matched: boolean;
  citations_valid: boolean;
  expected_docs: string[];
  cited_docs: string[];
  retrieved_docs: string[];
  expected_substrings: string[];
  missing_docs: string[];
  missing_substrings: string[];
  citation_count: number;
  recall_at_k: number | null;
  latency_ms: number;
  answer_text: string | null;
  uncertainty_notes: string | null;
  error_id: string | null;
  error_message: string | null;
}

export interface EvalSummaryMetrics {
  abstention_accuracy: number;
  false_abstention_rate: number;
  citation_validity: number;
  recall_at_k: number | null;
  median_latency_ms: number;
}

function formatRequirement(req: ExpectedDocRequirement): string {
  return typeof req === 'string' ? req : req.join(' | ');
}

function requirementSatisfied(req: ExpectedDocRequirement, available: Set<string>): boolean {
  if (typeof req === 'string') {
    return available.has(req);
  }
  return req.some((doc) => available.has(doc));
}

/**
 * Computes Recall@K for a single question from the actual retrieved candidate
 * document list (NOT from final citations).
 * Returns null when the question has no expected documents (e.g. ABSTAINED).
 */
export function computeQuestionRecallAtK(
  requirements: readonly ExpectedDocRequirement[],
  retrievedDocs: readonly string[],
): number | null {
  if (requirements.length === 0) {
    return null;
  }
  const retrievedSet = new Set(retrievedDocs);
  let hits = 0;
  for (const req of requirements) {
    if (requirementSatisfied(req, retrievedSet)) {
      hits += 1;
    }
  }
  return hits / requirements.length;
}

export interface EvaluateQuestionInput {
  item: EvalBenchmarkItem;
  actualStatus: EvalActualStatus;
  answerText: string | null;
  uncertaintyNotes: string | null;
  citedDocs: string[];
  citedExcerptContents: string[];
  retrievedDocs: string[] | null;
  citationsValid: boolean;
  citationCount: number;
  latencyMs: number;
  errorId?: string | null;
  errorMessage?: string | null;
}

/**
 * Applies the strict PRD Amendment A5 four-part pass rule:
 * 1. actual_status === expected_status
 * 2. All expected_doc_requirements are cited
 * 3. All expected_substrings appear (case-insensitive) in answer_text or cited excerpt content
 * 4. Citation Validation Gate passed (citationsValid === true)
 */
export function evaluateQuestionResult(input: EvaluateQuestionInput): EvalQuestionOutcome {
  const { item } = input;
  const uniqueCited = Array.from(new Set(input.citedDocs));
  const citedSet = new Set(uniqueCited);

  const statusMatched = input.actualStatus === item.expected_status;

  const missingDocs: string[] = [];
  for (const req of item.expected_doc_requirements) {
    if (!requirementSatisfied(req, citedSet)) {
      missingDocs.push(formatRequirement(req));
    }
  }
  const expectedDocsMatched = missingDocs.length === 0;

  const corpusLower = [input.answerText ?? '', ...input.citedExcerptContents]
    .join('\n')
    .toLowerCase();
  const missingSubstrings: string[] = [];
  for (const sub of item.expected_substrings) {
    if (!corpusLower.includes(sub.toLowerCase())) {
      missingSubstrings.push(sub);
    }
  }
  const substringsMatched = missingSubstrings.length === 0;

  const citationsValid = input.citationsValid;
  const passed = statusMatched && expectedDocsMatched && substringsMatched && citationsValid;

  const recallAtK =
    input.retrievedDocs === null
      ? null
      : computeQuestionRecallAtK(item.expected_doc_requirements, input.retrievedDocs);

  return {
    eval_id: item.eval_id,
    category: item.category,
    question: item.question,
    expected_status: item.expected_status,
    actual_status: input.actualStatus,
    passed,
    status_matched: statusMatched,
    expected_docs_matched: expectedDocsMatched,
    substrings_matched: substringsMatched,
    citations_valid: citationsValid,
    expected_docs: [...item.expected_docs],
    cited_docs: uniqueCited,
    retrieved_docs: input.retrievedDocs ? Array.from(new Set(input.retrievedDocs)) : [],
    expected_substrings: [...item.expected_substrings],
    missing_docs: missingDocs,
    missing_substrings: missingSubstrings,
    citation_count: input.citationCount,
    recall_at_k: recallAtK,
    latency_ms: Math.max(0, Math.round(input.latencyMs)),
    answer_text: input.answerText,
    uncertainty_notes: input.uncertaintyNotes,
    error_id: input.errorId ?? null,
    error_message: input.errorMessage ?? null,
  };
}

/**
 * Exact median over all question latencies.
 * For even length (e.g., 12), averages the two middle sorted values (indices 5 and 6).
 */
export function computeMedianLatency(latencies: readonly number[]): number {
  if (latencies.length === 0) return 0;
  const sorted = [...latencies].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function roundMetric(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/**
 * Computes aggregate FR-22 metrics over a set of evaluated question outcomes.
 */
export function computeEvalSummaryMetrics(
  outcomes: readonly EvalQuestionOutcome[],
): EvalSummaryMetrics {
  const total = outcomes.length;
  if (total === 0) {
    return {
      abstention_accuracy: 1.0,
      false_abstention_rate: 0.0,
      citation_validity: 0.0,
      recall_at_k: null,
      median_latency_ms: 0,
    };
  }

  const expectedAbstained = outcomes.filter((o) => o.expected_status === 'ABSTAINED');
  const abstentionAccuracy =
    expectedAbstained.length === 0
      ? 1.0
      : expectedAbstained.filter((o) => o.actual_status === 'ABSTAINED').length /
        expectedAbstained.length;

  const expectedNonAbstained = outcomes.filter((o) => o.expected_status !== 'ABSTAINED');
  const falseAbstentionRate =
    expectedNonAbstained.length === 0
      ? 0.0
      : expectedNonAbstained.filter((o) => o.actual_status === 'ABSTAINED').length /
        expectedNonAbstained.length;

  const citationValidity = outcomes.filter((o) => o.citations_valid).length / total;

  // Recall@K averaged across all questions with expected documents that have retrieval diagnostics
  const recallValues = outcomes
    .map((o) => o.recall_at_k)
    .filter((v): v is number => v !== null);
  const recallAtK =
    recallValues.length === 0
      ? null
      : roundMetric(recallValues.reduce((sum, v) => sum + v, 0) / recallValues.length);

  const medianLatencyMs = computeMedianLatency(outcomes.map((o) => o.latency_ms));

  return {
    abstention_accuracy: roundMetric(abstentionAccuracy),
    false_abstention_rate: roundMetric(falseAbstentionRate),
    citation_validity: roundMetric(citationValidity),
    recall_at_k: recallAtK,
    median_latency_ms: medianLatencyMs,
  };
}
