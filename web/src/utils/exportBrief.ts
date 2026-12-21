import type { CaseRecord, SessionTurn } from '../api/types';

export interface BriefInvestigatorNote {
  id: string;
  text: string;
  createdAt: string;
}

export interface BuildForensicBriefInput {
  caseId: string;
  caseInfo: CaseRecord | null;
  turns: SessionTurn[];
  notes: BriefInvestigatorNote[];
  exportedAt?: Date;
}

function formatCitationProvenance(
  pageNumber: number | null,
  lineStart: number | null,
  lineEnd: number | null,
): string {
  if (pageNumber !== null) return `Page ${pageNumber}`;
  if (lineStart !== null && lineEnd !== null) {
    return lineStart === lineEnd ? `Line ${lineStart}` : `Lines ${lineStart}-${lineEnd}`;
  }
  if (lineStart !== null) return `Line ${lineStart}`;
  return 'Source segment';
}

function appendCitedTurnMarkdown(lines: string[], turn: SessionTurn, index: number): void {
  const res = turn.response;
  if (!res) return;

  lines.push(`### ${index + 1}. ${turn.question}`);
  lines.push(`- **Status:** ${res.status}`);
  lines.push(`- **Recorded At:** ${turn.createdAt}`);
  lines.push('');
  lines.push('**Answer:**');
  lines.push(res.answer_text);
  lines.push('');

  if (res.uncertainty_notes) {
    lines.push(`> **Uncertainty Note:** ${res.uncertainty_notes}`);
    lines.push('');
  }

  if (res.citations.length > 0) {
    lines.push('**Citations:**');
    for (const c of res.citations) {
      const loc = formatCitationProvenance(c.page_number, c.line_start, c.line_end);
      lines.push(`- \`[${c.citation_number}]\` **${c.filename}** (${loc})`);
    }
    lines.push('');
  }

  if (res.excerpts.length > 0) {
    lines.push('**Verbatim Source Excerpts:**');
    lines.push('');
    for (const ex of res.excerpts) {
      lines.push(`- **\`[${ex.citation_number}]\` ${ex.filename}** — ${ex.location}`);
      lines.push('```text');
      lines.push(ex.content);
      lines.push('```');
      lines.push('');
    }
  }
}

export function buildForensicBriefMarkdown(input: BuildForensicBriefInput): string {
  const { caseId, caseInfo, turns, notes } = input;
  const exportedIso = (input.exportedAt ?? new Date()).toISOString();
  const caseTitle = caseInfo?.title?.trim() || 'Untitled Investigation Case';

  const verifiedTurns = turns.filter(
    (t) => t.response && (t.response.status === 'ANSWERED' || t.response.status === 'PARTIAL'),
  );
  const conflictingTurns = turns.filter((t) => t.response?.status === 'CONFLICTING');
  const abstainedTurns = turns.filter((t) => t.response?.status === 'ABSTAINED');

  const lines: string[] = [];

  lines.push('# VeriCase Forensic Brief');
  lines.push('');
  lines.push('## Case Information');
  lines.push(`- **Case Name:** ${caseTitle}`);
  lines.push(`- **Case Identifier:** \`${caseId}\``);
  if (caseInfo?.description?.trim()) {
    lines.push(`- **Case Description:** ${caseInfo.description.trim()}`);
  }
  lines.push(`- **Exported At (UTC):** ${exportedIso}`);
  lines.push(
    '- **Notice:** Generated strictly from active session inquiries, server-validated citations, and verbatim excerpts for this case.',
  );
  lines.push('');

  lines.push('## Verified Evidence-Backed Findings');
  lines.push('');
  if (verifiedTurns.length === 0) {
    lines.push('_No verified evidence-backed findings recorded in this session._');
    lines.push('');
  } else {
    verifiedTurns.forEach((turn, idx) => appendCitedTurnMarkdown(lines, turn, idx));
  }

  lines.push('## Conflicting Evidence');
  lines.push('');
  if (conflictingTurns.length === 0) {
    lines.push('_No conflicting evidence findings recorded in this session._');
    lines.push('');
  } else {
    conflictingTurns.forEach((turn, idx) => appendCitedTurnMarkdown(lines, turn, idx));
  }

  lines.push('## Abstained Questions and Evidence Gaps');
  lines.push('');
  if (abstainedTurns.length === 0) {
    lines.push('_No abstained inquiries recorded in this session._');
    lines.push('');
  } else {
    abstainedTurns.forEach((turn, idx) => {
      const res = turn.response;
      if (!res) return;
      lines.push(`### ${idx + 1}. ${turn.question}`);
      lines.push(`- **Status:** ABSTAINED`);
      lines.push(`- **Recorded At:** ${turn.createdAt}`);
      lines.push('');
      lines.push(res.answer_text);
      if (res.uncertainty_notes) {
        lines.push('');
        lines.push(`- **Reason / Gap:** ${res.uncertainty_notes}`);
      }
      lines.push('');
    });
  }

  if (notes.length > 0) {
    lines.push('## Investigator Notes (Session Local — Not System-Verified)');
    lines.push('');
    for (const note of notes) {
      lines.push(`- **[${note.createdAt}]** ${note.text}`);
    }
    lines.push('');
  }

  lines.push('## Limitations and Disclaimer');
  lines.push('');
  lines.push(
    'VeriCase is an AI-assisted forensic evidence intelligence tool designed to improve source traceability and highlight evidence gaps. It does **not** determine guilt or innocence, establish legal conclusions, or replace qualified human forensic verification. Always verify every claim against the original case documents.',
  );
  lines.push('');

  return lines.join('\n');
}

export function triggerMarkdownDownload(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}
