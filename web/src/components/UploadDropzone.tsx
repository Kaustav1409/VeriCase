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
        className={`rounded-lg border-2 border-dashed p-3.5 text-center transition-colors ${
          dragging
            ? 'border-teal-400 bg-teal-500/10'
            : 'border-slate-700 bg-navy-900/70 hover:border-slate-600'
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
        <Upload className="mx-auto h-5 w-5 text-teal-400" aria-hidden="true" />
        <p className="mt-1.5 text-xs font-medium text-slate-200">
          {uploading ? 'Uploading files...' : 'Drop case files here or'}
        </p>
        <button
          type="button"
          disabled={uploading}
          onClick={() => inputRef.current?.click()}
          className="mt-1.5 inline-flex items-center rounded-md bg-teal-500/15 border border-teal-500/40 px-2.5 py-1 text-xs font-semibold text-teal-300 hover:bg-teal-500/25 disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-teal-400"
        >
          Browse Files
        </button>
        <p className="mt-1.5 text-[11px] text-slate-400">
          .pdf, .txt, .log, .md · Max 10 MB/file · Fictional data only
        </p>
      </div>

      {notices.length > 0 && (
        <div
          role="alert"
          className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-200 space-y-1"
        >
          <div className="flex items-center justify-between font-semibold text-rose-300">
            <span className="inline-flex items-center gap-1">
              <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
              Upload notice
            </span>
            <button
              type="button"
              onClick={() => setNotices([])}
              aria-label="Dismiss upload notice"
              className="rounded p-0.5 hover:bg-rose-500/20"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <ul className="space-y-0.5 text-[11px]">
            {notices.map((n, idx) => (
              <li key={`${n.filename}-${idx}`}>
                <strong className="text-rose-100">{n.filename}:</strong> {n.message}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
