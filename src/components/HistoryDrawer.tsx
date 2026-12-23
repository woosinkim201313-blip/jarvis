import { useState } from 'react';
import {
  Check,
  Copy,
  History,
  Trash2,
  X,
} from 'lucide-react';
import { buildDebugSnapshot } from '../lib/assistantUtils';
import type { ExecutionRun } from '../types';

interface HistoryDrawerProps {
  open: boolean;
  runs: ExecutionRun[];
  onClose: () => void;
  onSelectRun: (runId: string) => void;
  onDeleteRun: (runId: string) => void;
  onClearAll: () => void;
}

export function HistoryDrawer({
  open,
  runs,
  onClose,
  onSelectRun,
  onDeleteRun,
  onClearAll,
}: HistoryDrawerProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  if (!open) return null;

  const sorted = [...runs].reverse();

  const copyRunJson = async (run: ExecutionRun) => {
    try {
      await navigator.clipboard.writeText(buildDebugSnapshot(run));
      setCopiedId(run.id);
      window.setTimeout(() => setCopiedId((prev) => (prev === run.id ? null : prev)), 1800);
    } catch {
      // clipboard blocked
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-start" aria-label="실행 기록 서랍">
      <div
        className="absolute inset-0 bg-black/55 backdrop-blur-xs"
        onClick={onClose}
      />
      <aside className="relative w-full max-w-sm h-full bg-[#071020]/96 border-r border-[#00F0FF]/25 shadow-[24px_0_64px_rgba(0,0,0,0.65)] flex flex-col">
        <div className="flex items-center justify-between gap-2 px-4 py-3.5 border-b border-[#00F0FF]/15 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <History className="w-4 h-4 text-[#00F0FF] shrink-0" />
            <h2 className="text-sm font-semibold text-white truncate">
              로컬 실행 기록 ({runs.length}/20)
            </h2>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {runs.length > 0 && (
              <button
                type="button"
                onClick={onClearAll}
                title="기록 전체 삭제"
                className="px-2 py-1 rounded-md text-[11px] text-slate-400 hover:text-red-300 hover:bg-red-950/30 transition-colors cursor-pointer"
              >
                비우기
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="기록 닫기"
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/70 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
          {sorted.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500">
              저장된 실행 기록이 없습니다.
              <br />
              명령을 실행하면 최근 20건이 자동으로 저장됩니다.
            </div>
          ) : (
            sorted.map((run) => {
              const badge = run.verification?.badge;
              return (
                <div
                  key={run.id}
                  className="rounded-xl border border-[#00F0FF]/16 bg-[#0A162B]/85 p-3 space-y-2 hover:border-[#00F0FF]/45 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectRun(run.id);
                      onClose();
                    }}
                    className="w-full text-left cursor-pointer space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                        {run.startedAt}
                      </span>
                      {badge && (
                        <span
                          className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                            badge === 'Verified'
                              ? 'text-teal-200 bg-teal-500/15'
                              : badge === 'Partial'
                                ? 'text-cyan-200 bg-cyan-500/15'
                                : 'text-amber-200 bg-amber-500/15'
                          }`}
                        >
                          {badge}
                        </span>
                      )}
                    </div>
                    <p className="text-xs font-medium text-white line-clamp-2 leading-snug">
                      {run.prompt}
                    </p>
                    <p className="text-[11px] text-slate-400 line-clamp-1">
                      근거 {run.evidence.length}건 · 로그 {run.investigationEvents.length}건
                    </p>
                  </button>

                  <div className="flex items-center justify-end gap-1.5 pt-1 border-t border-slate-800/70">
                    <button
                      type="button"
                      onClick={() => copyRunJson(run)}
                      title="실행 JSON 스냅샷 복사"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-slate-300 hover:text-[#00F0FF] hover:bg-[#00F0FF]/10 transition-colors cursor-pointer"
                    >
                      {copiedId === run.id ? (
                        <>
                          <Check className="w-3 h-3 text-teal-300" />
                          <span>복사됨</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>JSON</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteRun(run.id)}
                      title="이 기록 삭제"
                      aria-label="이 기록 삭제"
                      className="p-1 rounded-md text-slate-500 hover:text-red-300 hover:bg-red-950/30 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
}
