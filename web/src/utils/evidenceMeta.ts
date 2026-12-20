import type { DocumentRecord } from '../api/types';

export type EvidenceArchetype =
  | 'pdf_dossier'
  | 'access_log'
  | 'witness_statement'
  | 'audit_report'
  | 'communication'
  | 'document';

export interface EvidenceVisualMeta {
  archetype: EvidenceArchetype;
  label: string;
  tagColorClass: string;
  accentBarClass: string;
}

export function classifyDocument(doc: Pick<DocumentRecord, 'filename' | 'mime_type'>): EvidenceVisualMeta {
  const lower = doc.filename.toLowerCase();

  if (doc.mime_type === 'application/pdf' || lower.endsWith('.pdf')) {
    return {
      archetype: 'pdf_dossier',
      label: 'PDF Dossier',
      tagColorClass: 'border-crimson-600/45 bg-crimson-950/60 text-crimson-400',
      accentBarClass: 'bg-crimson-600',
    };
  }
  if (lower.endsWith('.log') || lower.includes('badge') || lower.includes('access')) {
    return {
      archetype: 'access_log',
      label: 'Access Log',
      tagColorClass: 'border-clue-400/40 bg-clue-400/10 text-clue-300',
      accentBarClass: 'bg-clue-400',
    };
  }
  if (lower.includes('witness') || lower.includes('statement') || lower.endsWith('.md')) {
    return {
      archetype: 'witness_statement',
      label: 'Witness Record',
      tagColorClass: 'border-ivory/25 bg-ivory/10 text-ivory',
      accentBarClass: 'bg-ivory/75',
    };
  }
  if (lower.includes('audit') || lower.includes('report')) {
    return {
      archetype: 'audit_report',
      label: 'Audit Record',
      tagColorClass: 'border-verified/40 bg-verified/10 text-verified',
      accentBarClass: 'bg-verified',
    };
  }
  if (lower.includes('chat') || lower.includes('email') || lower.includes('msg')) {
    return {
      archetype: 'communication',
      label: 'Communication',
      tagColorClass: 'border-clue-400/35 bg-obsidian-950 text-clue-300',
      accentBarClass: 'bg-clue-500',
    };
  }
  return {
    archetype: 'document',
    label: 'Case File',
    tagColorClass: 'border-ash-700 bg-obsidian-950 text-muted',
    accentBarClass: 'bg-ash-500',
  };
}
