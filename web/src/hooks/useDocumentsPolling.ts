import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiClientError } from '../api/client';
import type { DocumentRecord } from '../api/types';

const IN_FLIGHT_STATUSES = new Set(['QUEUED', 'EXTRACTING', 'INDEXING']);
const POLL_INTERVAL_MS = 2000;

export function useDocumentsPolling(caseId: string) {
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const activeCaseRef = useRef(caseId);

  useEffect(() => {
    activeCaseRef.current = caseId;
  }, [caseId]);

  const refresh = useCallback(async (silent = false) => {
    const targetCaseId = caseId;
    if (!silent) {
      setLoading(true);
    }
    try {
      const list = await api.listDocuments(targetCaseId);
      if (activeCaseRef.current !== targetCaseId) return;
      setDocuments(list);
      setError(null);
    } catch (err) {
      if (activeCaseRef.current !== targetCaseId) return;
      const msg =
        err instanceof ApiClientError
          ? err.message
          : 'Unable to load case documents.';
      setError(msg);
    } finally {
      if (activeCaseRef.current === targetCaseId && !silent) {
        setLoading(false);
      }
    }
  }, [caseId]);

  // Initial load on caseId change
  useEffect(() => {
    setDocuments([]);
    setError(null);
    void refresh(false);
  }, [caseId, refresh]);

  // Poll every 2 seconds ONLY while at least one document is still processing
  const hasInFlight = documents.some((d) => IN_FLIGHT_STATUSES.has(d.status));

  useEffect(() => {
    if (!hasInFlight) return;
    const timer = window.setInterval(() => {
      void refresh(true);
    }, POLL_INTERVAL_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [hasInFlight, refresh]);

  const indexedCount = documents.filter((d) => d.status === 'INDEXED').length;
  const totalBytes = documents.reduce((acc, d) => acc + d.size_bytes, 0);

  return {
    documents,
    loading,
    error,
    hasInFlight,
    indexedCount,
    totalBytes,
    refresh,
  };
}
