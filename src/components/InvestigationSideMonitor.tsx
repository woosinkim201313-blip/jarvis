import { useState } from 'react';
import { Activity, Play, X } from 'lucide-react';
import {
  InvestigationStream,
  SOURCE_META,
  SOURCE_ORDER,
  SplitScanGrid,
} from './InvestigationFeed';
import type { ExecutionRun, InvestigationSource } from '../types';

interface InvestigationSideMonitorProps {
  open: boolean;
  run: ExecutionRun | null;
  onClose: () => void;
  onRunSimulationDemo: () => void;
  isBusy: boolean;
}

export function InvestigationSideMonitor({
  open,
  run,
  onClose,
  onRunSimulationDemo,
  isBusy,
}: InvestigationSideMonitorProps) {
  const [filterSource, setFilterSource] = useState<InvestigationSource | 'all'>('all');

  if (!open) return null;

  const events = run?.investigationEvents ?? [];
  const hasAnyActivity =
    Boolean(run) &&
    (events.length > 0 ||
      SOURCE_ORDER.some((s) => run!.sourceMonitors[s].status !== 'idle'));

  return (
    <aside
      aria-label="탐색 과정 라이브 모니터"
      className="jarvis-drawer-in fixed top-14 right-0 bottom-[78px] z-40 w-full sm:w-[400px] lg:w-[430px] flex flex-col border-l border-[#00F0FF]/25 bg-[#071020]/94 shadow-[-16px_0_48px_rgba(0,0,0,0.65)]"
      style={{ backdropFilter: 'blur(18px)' }}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[#00F0FF]/16 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Activity className="w-4 h-4 text-[#00F0FF] shrink-0" />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-white truncate">
              탐색 과정 라이브 뷰
            </h2>
            <p className="text-[11px] text-slate-400 truncate">
              {run
                ? run.isSimulated
                  ? '[시뮬레이션] 멀티 소스 스캔 미리보기'
                  : `“${run.prompt}”`
                : '웹 · Gmail · Calendar · Drive 실시간 모니터링'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="사이드 모니터 닫기"
          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/70 transition-colors cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Content */}
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-4">
        {!hasAnyActivity ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4 py-10 space-y-4">
            <p className="text-sm font-medium text-slate-200">
              아직 진행 중인 탐색 기록이 없습니다
            </p>
            <p className="text-xs text-slate-400 leading-relaxed max-w-xs">
              음성이나 입력창으로 명령하면 웹 검색·메일·일정·드라이브를 뒤지는 과정이 이곳에 실시간으로 표시됩니다.
            </p>
            <button
              type="button"
              disabled={isBusy}
              onClick={onRunSimulationDemo}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium text-[#00F0FF] bg-[#00F0FF]/10 border border-[#00F0FF]/35 hover:bg-[#00F0FF]/18 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>멀티 소스 시뮬레이션 체험</span>
            </button>
            <p className="text-[11px] text-amber-300/85">
              체험 항목은 실제 조회와 구분되도록 [시뮬레이션]으로 표시됩니다.
            </p>
          </div>
        ) : (
          <>
            <SplitScanGrid monitors={run!.sourceMonitors} />

            {/* Source Filter Tabs */}
            <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => setFilterSource('all')}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  filterSource === 'all'
                    ? 'bg-[#00F0FF]/18 text-[#00F0FF] border border-[#00F0FF]/40'
                    : 'text-slate-400 border border-transparent hover:text-slate-200'
                }`}
              >
                전체 ({events.length})
              </button>
              {SOURCE_ORDER.map((src) => {
                const count = events.filter((e) => e.source === src).length;
                if (count === 0 && run!.sourceMonitors[src].status === 'idle') return null;
                return (
                  <button
                    key={src}
                    type="button"
                    onClick={() => setFilterSource(src)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      filterSource === src
                        ? 'bg-[#00F0FF]/18 text-[#00F0FF] border border-[#00F0FF]/40'
                        : 'text-slate-400 border border-transparent hover:text-slate-200'
                    }`}
                  >
                    {SOURCE_META[src].shortLabel} ({count})
                  </button>
                );
              })}
            </div>

            <InvestigationStream
              events={events}
              filterSource={filterSource}
              maxItems={50}
            />
          </>
        )}
      </div>

      {/* Footer note */}
      <div className="px-4 py-2.5 border-t border-[#00F0FF]/12 flex items-center justify-between gap-2 shrink-0 text-[11px] text-slate-400">
        <span>
          실제 API 메타데이터는 <strong className="text-[#00F0FF]/90 font-medium">[실제 조회]</strong>로 표기됩니다
        </span>
        {!isBusy && (
          <button
            type="button"
            onClick={onRunSimulationDemo}
            className="text-amber-300 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            시뮬레이션
          </button>
        )}
      </div>
    </aside>
  );
}
