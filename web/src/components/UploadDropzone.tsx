import { useRef, useState, type DragEvent } from 'react';
import { AlertCircle, Upload, X } from 'lucide-react';
import { api, ApiClientError } from '../api/client';
import { preValidateUploadFiles } from '../utils/format';

interface UploadDropzoneProps {
  caseId: string;
  onUploaded: () => void;
}

interface UploadNotice {
  filename: string;
  message: string;
}

export function UploadDropzone({ caseId, onUploaded }: UploadDropzoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [notices, setNotices] = useState<UploadNotice[]>([]);

  async function processFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const { valid, rejected } = preValidateUploadFiles(files);
    const nextNotices: UploadNotice[] = rejected.map((r) => ({
      filename: r.filename,
      message: r.message,
    }));

    if (valid.length === 0) {
      setNotices(nextNotices);
      return;
    }

    setUploading(true);
    setNotices(nextNotices);
    try {
      const results = await api.uploadDocuments(caseId, valid);
      const serverRejections = results
        .filter((r) => r.status === 'REJECTED' || r.status === 'FAILED')
        .map((r) => ({
          filename: r.filename,
          message: r.message ?? 'File rejected by server.',
        }));
      setNotices([...nextNotices, ...serverRejections]);
      onUploaded();
    } catch (err) {
      const msg =
        err instanceof ApiClientError
          ? err.message
          : 'Upload failed. Please try again.';
      setNotices([...nextNotices, { filename: 'Upload', message: msg }]);
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    if (uploading) return;
    void processFiles(e.dataTransfer.files);
  }

  return (
    <div className="space-y-2">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={`rounded-lg border border-dashed p-3.5 text-center transition-colors ${
          dragging
            ? 'border-crimson-500 bg-crimson-950/40'
            : 'border-ash-600 bg-obsidian-950/80 hover:border-clue-400/50'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          accept=".pdf,.txt,.log,.md"
          onChange={(e) => e.target.files && void processFiles(e.target.files)}
          className="hidden"
          aria-label="Upload case evidence files"
        />
        <Upload className="mx-auto h-4 w-4 text-clue-400" aria-hidden="true" />
        <p className="mt-1.5 text-xs font-medium text-ink">
          {uploading ? 'Uploading files...' : 'Drop case files here or'}
        </p>
        <button
          type="button"
          disabled={uploading}
          onClick={() => inputRef.current?.click()}
          className="mt-1.5 inline-flex items-center rounded-md border border-crimson-600/50 bg-crimson-950/60 px-2.5 py-1 text-xs font-semibold text-ivory transition-colors hover:bg-crimson-600 disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-crimson-400"
        >
          Browse Files
        </button>
        <p className="mt-1.5 font-mono text-[10px] text-muted">
          .pdf, .txt, .log, .md · Max 10 MB/file · Fictional data only
        </p>
      </div>

      {notices.length > 0 && (
        <div
          role="alert"
          className="space-y-1 rounded-lg border border-crimson-600/50 bg-crimson-950/60 p-2.5 text-xs text-ivory"
        >
          <div className="flex items-center justify-between font-semibold text-crimson-400">
            <span className="inline-flex items-center gap-1">
              <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
              Upload notice
            </span>
            <button
              type="button"
              onClick={() => setNotices([])}
              aria-label="Dismiss upload notice"
              className="rounded p-0.5 hover:bg-crimson-600/20"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <ul className="space-y-0.5 text-[11px] text-ink/90">
            {notices.map((n, idx) => (
              <li key={`${n.filename}-${idx}`}>
                <strong className="font-mono text-ivory">{n.filename}:</strong> {n.message}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
