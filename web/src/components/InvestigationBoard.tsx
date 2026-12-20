import { useEffect, useRef, useState, type PointerEvent } from 'react';
import {
  Link2,
  Pin,
  PinOff,
  RotateCcw,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { DocumentRecord } from '../api/types';
import { classifyDocument } from '../utils/evidenceMeta';
import { formatBytes } from '../utils/format';
import { DocumentStatusPill, EvidenceTypeIcon } from './DocumentRow';

interface CardPosition {
  x: number;
  y: number;
  pinned: boolean;
}

interface UserConnection {
  id: string;
  fromDocId: string;
  toDocId: string;
  label: string;
}

interface BoardState {
  positions: Record<string, CardPosition>;
  connections: UserConnection[];
}

interface InvestigationBoardProps {
  caseId: string;
  documents: DocumentRecord[];
}

const CARD_W = 236;
const CARD_H = 128;

function defaultPosition(index: number): CardPosition {
  const col = index % 3;
  const row = Math.floor(index / 3);
  return {
    x: 40 + col * 276,
    y: 44 + row * 176,
    pinned: false,
  };
}

function loadBoardState(caseId: string): BoardState {
  try {
    const raw = window.sessionStorage.getItem(`vericase_board_${caseId}`);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<BoardState>;
      return {
        positions: parsed.positions ?? {},
        connections: parsed.connections ?? [],
      };
    }
  } catch {
    // ignore storage errors
  }
  return { positions: {}, connections: [] };
}

export function InvestigationBoard({ caseId, documents }: InvestigationBoardProps) {
  const [board, setBoard] = useState<BoardState>(() => loadBoardState(caseId));
  const [zoom, setZoom] = useState(1);
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [connectMode, setConnectMode] = useState(false);
  const [connectFromId, setConnectFromId] = useState<string | null>(null);
  const [connectionLabel, setConnectionLabel] = useState('');

  const dragRef = useRef<{
    docId: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  } | null>(null);

  useEffect(() => {
    setBoard(loadBoardState(caseId));
    setSelectedDocId(null);
    setConnectFromId(null);
    setConnectMode(false);
  }, [caseId]);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(`vericase_board_${caseId}`, JSON.stringify(board));
    } catch {
      // ignore storage errors
    }
  }, [caseId, board]);

  function getPos(docId: string, idx: number): CardPosition {
    return board.positions[docId] ?? defaultPosition(idx);
  }

  function handlePointerDown(e: PointerEvent<HTMLDivElement>, docId: string, idx: number) {
    if (connectMode) return;
    const pos = getPos(docId, idx);
    if (pos.pinned) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      docId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: pos.x,
      origY: pos.y,
    };
  }

  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = (e.clientX - drag.startClientX) / zoom;
    const dy = (e.clientY - drag.startClientY) / zoom;
    const nextX = Math.max(16, Math.round(drag.origX + dx));
    const nextY = Math.max(16, Math.round(drag.origY + dy));

    setBoard((prev) => ({
      ...prev,
      positions: {
        ...prev.positions,
        [drag.docId]: {
          x: nextX,
          y: nextY,
          pinned: prev.positions[drag.docId]?.pinned ?? false,
        },
      },
    }));
  }

  function handlePointerUp() {
    dragRef.current = null;
  }

  function togglePin(docId: string, idx: number) {
    const cur = getPos(docId, idx);
    setBoard((prev) => ({
      ...prev,
      positions: {
        ...prev.positions,
        [docId]: { ...cur, pinned: !cur.pinned },
      },
    }));
  }

  function handleCardClick(docId: string) {
    setSelectedDocId(docId);
    if (!connectMode) return;

    if (!connectFromId) {
      setConnectFromId(docId);
      return;
    }
    if (connectFromId === docId) {
      setConnectFromId(null);
      return;
    }
    const label = connectionLabel.trim() || 'User-noted link';
    const newConn: UserConnection = {
      id: `conn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      fromDocId: connectFromId,
      toDocId: docId,
      label,
    };
    setBoard((prev) => ({
      ...prev,
      connections: [...prev.connections, newConn],
    }));
    setConnectFromId(null);
    setConnectionLabel('');
    setConnectMode(false);
  }

  function removeConnection(connId: string) {
    setBoard((prev) => ({
      ...prev,
      connections: prev.connections.filter((c) => c.id !== connId),
    }));
  }

  function resetLayout() {
    setBoard((prev) => ({ ...prev, positions: {} }));
    setZoom(1);
  }

  const docIndexMap = new Map(documents.map((d, idx) => [d.document_id, idx]));
  const docById = new Map(documents.map((d) => [d.document_id, d]));
  const validConnections = board.connections.filter(
    (c) => docById.has(c.fromDocId) && docById.has(c.toDocId),
  );
  const selectedDoc = selectedDocId ? docById.get(selectedDocId) ?? null : null;

  return (
    <section
      aria-label="Interactive Investigation Board"
      className="flex h-full flex-col overflow-hidden bg-obsidian-950"
    >
      {/* Board Controls Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ash-700 bg-obsidian-900 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-clue-400">
            Investigation Wall
          </span>
          <span className="rounded-full border border-ash-700 bg-obsidian-950 px-2.5 py-0.5 font-mono text-[10px] text-muted">
            Session Local · User-Created Layout &amp; Links (Not System-Verified)
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setConnectMode((m) => !m);
              setConnectFromId(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-crimson-500 ${
              connectMode
                ? 'border-crimson-500 bg-crimson-600 text-ivory'
                : 'border-ash-700 bg-obsidian-800 text-ink hover:border-crimson-600/60'
            }`}
          >
            <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
            {connectMode ? 'Cancel Link Mode' : 'Link Evidence'}
          </button>

          {connectMode && (
            <input
              type="text"
              maxLength={48}
              value={connectionLabel}
              onChange={(e) => setConnectionLabel(e.target.value)}
              placeholder="Optional link note..."
              aria-label="Connection label"
              className="w-44 rounded-md border border-ash-500/80 bg-obsidian-850 px-2.5 py-1 text-xs text-white placeholder:text-muted focus:border-crimson-500 focus:outline-none focus:ring-2 focus:ring-crimson-500/40"
            />
          )}

          <div className="inline-flex items-center rounded-md border border-ash-700 bg-obsidian-950">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.75, Number((z - 0.1).toFixed(2))))}
              aria-label="Zoom out"
              className="p-1.5 text-muted hover:text-ivory"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="px-2 font-mono text-[11px] text-ink">{Math.round(zoom * 100)}%</span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(1.25, Number((z + 0.1).toFixed(2))))}
              aria-label="Zoom in"
              className="p-1.5 text-muted hover:text-ivory"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={resetLayout}
            className="inline-flex items-center gap-1 rounded-md border border-ash-700 bg-obsidian-800 px-2.5 py-1 text-xs text-muted hover:text-ivory"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            Reset
          </button>
        </div>
      </div>

      {connectMode && (
        <div className="border-b border-crimson-600/40 bg-crimson-950/60 px-4 py-1.5 font-mono text-[11px] text-ivory">
          {connectFromId
            ? `Select a second evidence card to link from "${docById.get(connectFromId)?.filename ?? 'selected card'}".`
            : 'Click any first evidence card to start a user-created red string connection.'}
        </div>
      )}

      {/* Interactive Forensic Grid Canvas + Side Details */}
      <div className="relative flex flex-1 overflow-hidden">
        <div className="relative flex-1 overflow-auto forensic-grid">
          {documents.length === 0 ? (
            <div className="flex h-full items-center justify-center p-8 text-center">
              <div className="max-w-sm rounded-xl border border-ash-700 bg-obsidian-900/90 p-6">
                <p className="font-display text-lg font-bold text-ivory">Board is empty</p>
                <p className="mt-1.5 text-xs text-muted">
                  Upload evidence documents to place them on the investigation board and map
                  your working hypotheses.
                </p>
              </div>
            </div>
          ) : (
            <div
              style={{
                width: 980,
                height: 640,
                transform: `scale(${zoom})`,
                transformOrigin: 'top left',
              }}
              className="relative"
            >
              {/* SVG Red-String User-Created Connections Layer */}
              <svg
                className="pointer-events-none absolute inset-0 h-full w-full"
                aria-hidden="true"
              >
                {validConnections.map((conn) => {
                  const fromIdx = docIndexMap.get(conn.fromDocId) ?? 0;
                  const toIdx = docIndexMap.get(conn.toDocId) ?? 0;
                  const p1 = getPos(conn.fromDocId, fromIdx);
                  const p2 = getPos(conn.toDocId, toIdx);
                  const x1 = p1.x + CARD_W / 2;
                  const y1 = p1.y + 14;
                  const x2 = p2.x + CARD_W / 2;
                  const y2 = p2.y + 14;
                  const midX = (x1 + x2) / 2;
                  const midY = (y1 + y2) / 2 + 18;
                  return (
                    <g key={conn.id}>
                      <path
                        d={`M ${x1} ${y1} Q ${midX} ${midY} ${x2} ${y2}`}
                        fill="none"
                        stroke="#B82028"
                        strokeWidth="2"
                        strokeDasharray="6 4"
                        opacity="0.88"
                      />
                      <circle cx={x1} cy={y1} r="4" fill="#E3343D" />
                      <circle cx={x2} cy={y2} r="4" fill="#E3343D" />
                    </g>
                  );
                })}
              </svg>

              {/* Draggable Evidence Cards */}
              {documents.map((doc, idx) => {
                const pos = getPos(doc.document_id, idx);
                const meta = classifyDocument(doc);
                const isSelected = selectedDocId === doc.document_id;
                const isLinkOrigin = connectFromId === doc.document_id;

                return (
                  <div
                    key={doc.document_id}
                    onPointerDown={(e) => handlePointerDown(e, doc.document_id, idx)}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onClick={() => handleCardClick(doc.document_id)}
                    style={{
                      left: pos.x,
                      top: pos.y,
                      width: CARD_W,
                      minHeight: CARD_H,
                    }}
                    className={`absolute select-none rounded-xl border p-3.5 shadow-dossier transition-shadow ${
                      pos.pinned ? 'cursor-default' : connectMode ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
                    } ${
                      isLinkOrigin
                        ? 'border-crimson-500 bg-crimson-950/80 ring-2 ring-crimson-500/60'
                        : isSelected
                          ? 'border-clue-400 bg-obsidian-800 shadow-amber-glow'
                          : 'border-ash-700 bg-obsidian-900/95 hover:border-crimson-600/60'
                    }`}
                  >
                    {/* Forensic push-pin */}
                    <div className="mb-2 flex items-center justify-between gap-1">
                      <span className={`h-2.5 w-2.5 rounded-full ${pos.pinned ? 'bg-clue-400' : 'bg-crimson-600'}`} />
                      <div className="flex items-center gap-1">
                        <span className="font-mono text-[10px] uppercase text-muted">
                          {meta.label}
                        </span>
                        <button
                          type="button"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            togglePin(doc.document_id, idx);
                          }}
                          aria-label={pos.pinned ? `Unpin ${doc.filename}` : `Pin ${doc.filename}`}
                          className="rounded p-1 text-muted hover:bg-obsidian-800 hover:text-clue-300"
                        >
                          {pos.pinned ? <Pin className="h-3 w-3 text-clue-400" /> : <PinOff className="h-3 w-3" />}
                        </button>
                      </div>
                    </div>

                    <div className="flex items-start gap-2">
                      <EvidenceTypeIcon archetype={meta.archetype} className="mt-0.5 h-4 w-4 shrink-0" />
                      <p className="truncate font-mono text-xs font-bold text-ivory" title={doc.filename}>
                        {doc.filename}
                      </p>
                    </div>

                    <div className="mt-2.5 flex items-center justify-between text-[10px] text-muted">
                      <span>{formatBytes(doc.size_bytes)}</span>
                      <DocumentStatusPill status={doc.status} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Connections & Selection Sidebar */}
        <aside className="hidden lg:flex w-72 shrink-0 flex-col border-l border-ash-700 bg-obsidian-900 p-4 overflow-y-auto space-y-5">
          <div>
            <p className="font-mono text-[10px] font-bold uppercase tracking-widest text-clue-400">
              Selected Artifact
            </p>
            {selectedDoc ? (
              <div className="mt-2 rounded-lg border border-ash-700 bg-obsidian-950 p-3 space-y-1.5 text-xs">
                <p className="font-mono font-bold text-ivory break-all">{selectedDoc.filename}</p>
                <p className="text-muted">
                  {formatBytes(selectedDoc.size_bytes)} · {selectedDoc.segment_count} indexed chunks
                </p>
              </div>
            ) : (
              <p className="mt-1.5 text-xs text-muted">
                Click any card on the board to inspect or drag to reposition.
              </p>
            )}
          </div>

          <div>
            <p className="font-mono text-[10px] font-bold uppercase tracking-widest text-crimson-400">
              User-Created Connections ({validConnections.length})
            </p>
            <p className="mt-1 text-[11px] text-muted">
              Manual links stored locally for this browser session. Not AI-verified conclusions.
            </p>

            {validConnections.length === 0 ? (
              <p className="mt-3 rounded-lg border border-ash-700/70 bg-obsidian-950/60 p-3 text-xs text-muted">
                Click <strong className="text-ivory">Link Evidence</strong> to draw a connector
                between two case files.
              </p>
            ) : (
              <ul className="mt-3 space-y-2">
                {validConnections.map((conn) => (
                  <li
                    key={conn.id}
                    className="rounded-lg border border-crimson-600/35 bg-obsidian-950 p-2.5 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-mono text-[11px] font-semibold text-ivory">
                        {docById.get(conn.fromDocId)?.filename} → {docById.get(conn.toDocId)?.filename}
                      </p>
                      <button
                        type="button"
                        onClick={() => removeConnection(conn.id)}
                        aria-label="Remove user connection"
                        className="text-muted hover:text-crimson-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <p className="mt-1 text-[11px] text-clue-300">{conn.label}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      </div>
    </section>
  );
}
