import { z } from 'zod';

export const AnswerStatusSchema = z.enum([
  'ANSWERED',
  'PARTIAL',
  'CONFLICTING',
  'ABSTAINED',
]);

export type AnswerStatus = z.infer<typeof AnswerStatusSchema>;

export const SupportingSentenceSchema = z.object({
  citation_number: z.number().int().positive(),
  sentence: z.string().min(1),
});

export const LlmAnswerSchema = z.object({
  status: AnswerStatusSchema,
  answer_text: z.string().min(1),
  cited_numbers: z.array(z.number().int().positive()),
  uncertainty_notes: z.string().nullable().optional(),
  supporting_sentences: z.array(SupportingSentenceSchema).default([]),
});

export type LlmAnswerOutput = z.infer<typeof LlmAnswerSchema>;

export interface NumberedEvidence {
  citationNumber: number;
  filename: string;
  locationLabel: string;
  content: string;
}

export interface GroundedAnswerRequest {
  question: string;
  evidence: NumberedEvidence[];
  strictRetry?: boolean;
  retryFeedback?: string;
}

export interface LlmProvider {
  readonly modelId: string;
  generateGroundedAnswer(req: GroundedAnswerRequest): Promise<LlmAnswerOutput>;
}
