import { useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Globe,
  HardDrive,
  Loader2,
  Mail,
  ShieldCheck,
} from 'lucide-react';
import type {
  EvidenceItem,
  InvestigationEvent,
  InvestigationSource,
  SearchTrack,
  SourceMonitorEntry,
} from '../types';

export const SOURCE_META: Record<
  InvestigationSource,
  { label: string; shortLabel: string; Icon: typeof Globe }
> = {
  web: { label: '구글 웹 검색', shortLabel: '웹 검색', Icon: Globe },
  gmail: { label: 'Gmail', shortLabel: 'Gmail', Icon: Mail },
  calendar: { label: 'Google Calendar', shortLabel: 'Calendar', Icon: Calendar },
  drive: { label: 'Google Drive', shortLabel: 'Drive', Icon: HardDrive },
};

export const SOURCE_ORDER: InvestigationSource[] = ['web', 'gmail', 'calendar', 'drive'];

function OriginBadge({ isReal }: { isReal: boolean }) {
  if (isReal) {
    return (
      <span className="text-[11px] font-medium text-[#00F0FF]/85 whitespace-nowrap shrink-0">
        [실제 조회]
      </span>
    );
  }
  return (
    <span className="text-[11px] font-semibold text-amber-300 bg-amber-400/12 border border-amber-400/35 px-1.5 py-0.5 rounded whitespace-nowrap shrink-0">
      [시뮬레이션]
    </span>
  );
}

interface SplitScanGridProps {
  monitors: Record<InvestigationSource, SourceMonitorEntry>;
  compact?: boolean;
}

export function SplitScanGrid({ monitors, compact = false }: SplitScanGridProps) {
  const activeSources = SOURCE_ORDER.filter(
    (s) => monitors[s].status !== 'idle' || Boolean(monitors[s].queryLabel)
  );
  if (activeSources.length === 0) return null;

  const isParallel = activeSources.length >= 2;
  const anyScanning = activeSources.some((s) => monitors[s].status === 'scanning');

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
        <span>
          {isParallel
            ? `멀티 소스 교차 탐색 (${activeSources.length}개 소스 병렬)`
            : '실시간 소스 탐색 상태'}
        </span>
        {anyScanning && (
          <span className="flex items-center gap-1.5 text-[#00F0FF] tabular-nums">
            <Loader2 className="w-3 h-3 animate-spin" />
            <span>데이터 수집 중</span>
          </span>
        )}
      </div>

      <div
        className={`grid gap-2.5 ${
          activeSources.length >= 4
            ? 'grid-cols-2 lg:grid-cols-4'
            : activeSources.length === 3
              ? 'grid-cols-1 sm:grid-cols-3'
              : activeSources.length === 2
                ? 'grid-cols-2'
                : 'grid-cols-1'
        }`}
      >
        {activeSources.map((src) => {
          const entry = monitors[src];
          const { shortLabel, Icon } = SOURCE_META[src];
          const isScanning = entry.status === 'scanning';
          const isDone = entry.status === 'done';
          const isError = entry.status === 'error';

          return (
            <div
              key={`${src}-${entry.lastPulseAt ?? 0}`}
              className={`relative rounded-xl border px-3 py-2.5 transition-colors duration-200 overflow-hidden ${
                isScanning
                  ? 'border-[#00F0FF]/65 bg-[#081D38]/90 jarvis-source-flash'
                  : isError
                    ? 'border-red-400/50 bg-red-950/25'
                    : isDone
                      ? 'border-teal-400/35 bg-[#071628]/85'
                      : 'border-slate-700/60 bg-[#081120]/75'
              }`}
            >
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Icon
                    className={`w-3.5 h-3.5 shrink-0 ${
                      isScanning
                        ? 'text-[#00F0FF]'
                        : isError
                          ? 'text-red-300'
                          : isDone
                            ? 'text-teal-300'
                            : 'text-slate-400'
                    }`}
                  />
                  <span className="text-xs font-semibold text-slate-100 truncate">
                    {shortLabel}
                  </span>
                </div>
                <span className="shrink-0 flex items-center gap-1 text-[11px] font-mono tabular-nums text-slate-300">
                  {isScanning && <Loader2 className="w-3 h-3 animate-spin text-[#00F0FF]" />}
                  {isDone && <Check className="w-3 h-3 text-teal-300" />}
                  {isError && <AlertCircle className="w-3 h-3 text-red-300" />}
                  {entry.count > 0 && <span>{entry.count}</span>}
                </span>
              </div>

              {!compact && (
                <div className="mt-1.5 flex items-center justify-between gap-1.5">
                  <p className="text-[11px] text-slate-400 truncate font-mono">
                    {entry.queryLabel || entry.lastMessage || '대기 중'}
                  </p>
                  {!entry.isReal && (
                    <span className="text-[10px] font-semibold text-amber-300 shrink-0">
                      시뮬레이션
                    </span>
                  )}
                </div>
              )}

              {/* Connector flow line along bottom when scanning */}
              <div
                className={`absolute inset-x-0 bottom-0 h-[2px] overflow-hidden ${
                  isScanning
                    ? 'bg-[#00F0FF]/20 jarvis-connector-pulse'
                    : isDone
                      ? 'bg-teal-400/45'
                      : isError
                        ? 'bg-red-400/45'
                        : 'bg-transparent'
                }`}
              />
            </div>
          );
        })}
      </div>

      {/* Subtle multi-source convergence bar */}
      {isParallel && (
        <div className="flex items-center gap-2 px-1" aria-hidden="true">
          <div
            className={`relative h-[1px] flex-1 overflow-hidden ${
              anyScanning ? 'bg-[#00F0FF]/25 jarvis-connector-pulse' : 'bg-[#00F0FF]/18'
            }`}
          />
          <span
            className={`text-[11px] whitespace-nowrap ${
              anyScanning ? 'text-[#00F0FF]' : 'text-slate-500'
            }`}
          >
            {anyScanning ? '교차 결과 병합 중' : '교차 확인 완료'}
          </span>
          <div
            className={`relative h-[1px] flex-1 overflow-hidden ${
              anyScanning ? 'bg-[#00F0FF]/25 jarvis-connector-pulse' : 'bg-[#00F0FF]/18'
            }`}
          />
        </div>
      )}
    </div>
  );
}

interface InvestigationStreamProps {
  events: InvestigationEvent[];
  maxItems?: number;
  filterSource?: InvestigationSource | 'all';
}

export function InvestigationStream({
  events,
  maxItems = 18,
  filterSource = 'all',
}: InvestigationStreamProps) {
  const filtered =
    filterSource === 'all' ? events : events.filter((e) => e.source === filterSource);
  const visible = filtered.slice(-maxItems);

  if (visible.length === 0) {
    return (
      <p className="text-xs text-slate-500 py-3">
        표시할 탐색 로그가 없습니다.
      </p>
    );
  }

  return (
    <div className="divide-y divide-[#00F0FF]/10 rounded-xl border border-[#00F0FF]/16 bg-[#060E1D]/80 overflow-hidden">
      {visible.map((ev) => {
        const { shortLabel, Icon } = SOURCE_META[ev.source];
        const isQueryOrFilter = ev.kind === 'query' || ev.kind === 'filter';
        const isFallback = ev.kind === 'fallback';
        const isVerify = ev.kind === 'verify';
        return (
          <div
            key={ev.id}
            className={`jarvis-feed-in flex items-start gap-2.5 px-3 py-2 text-xs transition-colors ${
              isFallback
                ? 'bg-amber-950/25 hover:bg-amber-950/35'
                : isVerify
                  ? 'bg-teal-950/20 hover:bg-teal-950/30'
                  : 'hover:bg-[#0A1A32]/60'
            }`}
          >
            <div className="mt-0.5 shrink-0 flex items-center gap-1">
              {isFallback ? (
                <AlertTriangle className="w-3.5 h-3.5 text-amber-300" />
              ) : isVerify ? (
                <ShieldCheck className="w-3.5 h-3.5 text-teal-300" />
              ) : ev.checked ? (
                <Check className="w-3.5 h-3.5 text-teal-300" />
              ) : (
                <Icon className="w-3.5 h-3.5 text-[#00F0FF]/85" />
              )}
            </div>

            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="font-mono text-[11px] tabular-nums text-slate-500">
                  {ev.timestamp}
                </span>
                <span
                  className={`font-medium ${
                    isFallback ? 'text-amber-200' : isVerify ? 'text-teal-200' : 'text-slate-300'
                  }`}
                >
                  {isFallback ? '자동 우회' : isVerify ? '검증' : shortLabel}
                </span>
                {ev.meta && (
                  <span className="text-slate-400 truncate max-w-[200px]">
                    · {ev.meta}
                  </span>
                )}
                {isFallback ? (
                  <span className="text-[11px] font-semibold text-amber-300 whitespace-nowrap shrink-0">
                    [Fallback]
                  </span>
                ) : (
                  <OriginBadge isReal={ev.isReal} />
                )}
              </div>

              <div className="flex items-start gap-1.5 min-w-0">
                {ev.url && /^https?:\/\//i.test(ev.url) ? (
                  <a
                    href={ev.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`group inline-flex items-center gap-1 min-w-0 hover:text-[#00F0FF] transition-colors ${
                      isQueryOrFilter ? 'font-mono text-cyan-200' : 'text-slate-100'
                    }`}
                  >
                    <span className="truncate">{ev.label}</span>
                    <ExternalLink className="w-3 h-3 shrink-0 text-slate-500 group-hover:text-[#00F0FF]" />
                  </a>
                ) : (
                  <p
                    className={`break-words leading-snug ${
                      isQueryOrFilter
                        ? 'font-mono text-cyan-200'
                        : ev.kind === 'excerpt'
                          ? 'text-slate-300 italic'
                          : 'text-slate-100'
                    }`}
                  >
                    {ev.label}
                  </p>
                )}
              </div>

              {ev.detail && (
                <p className="text-[11px] text-slate-400 leading-relaxed line-clamp-2">
                  {ev.detail}
                </p>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

interface EvidenceDrawerProps {
  events: InvestigationEvent[];
  evidence: EvidenceItem[];
  defaultOpen?: boolean;
}

export function EvidenceDrawer({
  events,
  evidence,
  defaultOpen = false,
}: EvidenceDrawerProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [activeTab, setActiveTab] = useState<'evidence' | 'replay'>('evidence');

  if (events.length === 0 && evidence.length === 0) return null;

  const hasSimulated =
    events.some((e) => !e.isReal) || evidence.some((item) => !item.isReal);

  return (
    <div className="pt-1">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl text-xs font-medium text-slate-200 bg-[#071529]/85 border border-[#00F0FF]/20 hover:border-[#00F0FF]/50 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="whitespace-nowrap">
            탐색 과정 다시 보기 / 출처 펼치기
          </span>
          <span className="text-slate-400 font-mono tabular-nums whitespace-nowrap">
            · 근거 {evidence.length}건 · 로그 {events.length}건
          </span>
          {hasSimulated && (
            <span className="text-[11px] font-semibold text-amber-300 whitespace-nowrap">
              [시뮬레이션 포함]
            </span>
          )}
        </div>
        {open ? (
          <ChevronUp className="w-4 h-4 text-[#00F0FF] shrink-0" />
        ) : (
          <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
        )}
      </button>

      {open && (
        <div className="mt-2.5 space-y-3 jarvis-feed-in">
          {/* Interactive Segmented Tab Control */}
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#060E1D] border border-[#00F0FF]/15">
            <button
              type="button"
              onClick={() => setActiveTab('evidence')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'evidence'
                  ? 'bg-[#00F0FF]/18 text-[#00F0FF]'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              확인된 출처 ({evidence.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('replay')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'replay'
                  ? 'bg-[#00F0FF]/18 text-[#00F0FF]'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              전체 탐색 로그 ({events.length})
            </button>
          </div>

          {activeTab === 'evidence' ? (
            evidence.length === 0 ? (
              <p className="text-xs text-slate-500 px-1 py-2">
                추출된 근거 항목이 없습니다.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {evidence.map((item) => {
                  const { shortLabel, Icon } = SOURCE_META[item.source];
                  const hasUrl = Boolean(item.url && /^https?:\/\//i.test(item.url));
                  const inner = (
                    <>
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                        <span className="flex items-center gap-1.5 min-w-0">
                          <Icon className="w-3.5 h-3.5 text-[#00F0FF] shrink-0" />
                          <span className="font-medium text-slate-300 truncate">
                            {shortLabel}
                          </span>
                          {item.meta && (
                            <span className="truncate">· {item.meta}</span>
                          )}
                        </span>
                        <OriginBadge isReal={item.isReal} />
                      </div>
                      <p className="mt-1.5 text-xs font-semibold text-slate-100 leading-snug flex items-center gap-1">
                        <span className="truncate">{item.title}</span>
                        {hasUrl && (
                          <ExternalLink className="w-3 h-3 shrink-0 text-[#00F0FF]" />
                        )}
                      </p>
                      {item.subtitle && (
                        <p className="mt-0.5 text-[11px] text-slate-400 truncate font-mono tabular-nums">
                          {item.subtitle}
                        </p>
                      )}
                      {item.excerpt && (
                        <p className="mt-1 text-[11px] text-slate-300/90 leading-relaxed line-clamp-2">
                          {item.excerpt}
                        </p>
                      )}
                    </>
                  );

                  return hasUrl ? (
                    <a
                      key={item.id}
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block p-3 rounded-xl bg-[#071224]/90 border border-[#00F0FF]/18 hover:border-[#00F0FF]/55 transition-colors"
                    >
                      {inner}
                    </a>
                  ) : (
                    <div
                      key={item.id}
                      className="p-3 rounded-xl bg-[#071224]/90 border border-[#00F0FF]/16"
                    >
                      {inner}
                    </div>
                  );
                })}
              </div>
            )
          ) : (
            <InvestigationStream events={events} maxItems={40} />
          )}
        </div>
      )}
    </div>
  );
}

interface SearchTracksPanelProps {
  tracks: SearchTrack[];
}

export function SearchTracksPanel({ tracks }: SearchTracksPanelProps) {
  const [now, setNow] = useState(() => Date.now());
  const anyRunning = tracks.some((t) => t.status === 'running');

  useEffect(() => {
    if (!anyRunning) return;
    const id = window.setInterval(() => setNow(Date.now()), 80);
    return () => window.clearInterval(id);
  }, [anyRunning]);

  if (!tracks || tracks.length === 0) return null;

  return (
    <div className="rounded-xl border border-purple-400/25 bg-[#0A0F22]/85 p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium text-purple-200">
          검색어 자동 분해 · 병렬 스캔 ({tracks.length}트랙)
        </span>
        <span className="font-mono text-[11px] text-slate-400 tabular-nums">
          총 근거 {tracks.reduce((sum, t) => sum + t.evidenceCount, 0)}건
        </span>
      </div>

      <div className="space-y-2">
        {tracks.map((track) => {
          const isRunning = track.status === 'running';
          const isDone = track.status === 'done';
          const isFallback = track.status === 'fallback';
          const isError = track.status === 'error';
          const displayMs = isRunning && track.startedAt
            ? Math.max(0, now - track.startedAt)
            : track.elapsedMs;
          const pct = isRunning
            ? Math.min(88, 18 + (displayMs / 4500) * 70)
            : isDone || isFallback || isError
              ? 100
              : 8;

          return (
            <div key={track.id} className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={`font-mono font-semibold shrink-0 ${
                      isRunning
                        ? 'text-purple-300'
                        : isDone
                          ? 'text-teal-300'
                          : isFallback
                            ? 'text-amber-300'
                            : isError
                              ? 'text-red-300'
                              : 'text-slate-400'
                    }`}
                  >
                    {track.label}
                  </span>
                  <span className="text-slate-200 truncate font-mono">
                    {track.query}
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums">
                  <span className="text-slate-400">{displayMs}ms</span>
                  <span
                    className={
                      track.evidenceCount > 0 ? 'text-[#00F0FF]' : 'text-slate-500'
                    }
                  >
                    근거 {track.evidenceCount}
                  </span>
                  {isRunning && <Loader2 className="w-3 h-3 text-purple-300 animate-spin" />}
                  {isDone && <Check className="w-3 h-3 text-teal-300" />}
                  {isFallback && <AlertTriangle className="w-3 h-3 text-amber-300" />}
                  {isError && <AlertCircle className="w-3 h-3 text-red-300" />}
                </div>
              </div>

              <div className="h-1.5 w-full rounded-full bg-slate-800/85 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-150 ${
                    isRunning
                      ? 'bg-gradient-to-r from-purple-500 via-white to-purple-400 jarvis-connector-pulse'
                      : isDone
                        ? 'bg-gradient-to-r from-teal-400 to-[#00F0FF]'
                        : isFallback
                          ? 'bg-amber-400/85'
                          : isError
                            ? 'bg-red-400/85'
                            : 'bg-slate-600/50'
                  }`}
                  style={{ width: `${pct}%` }}
                />
              </div>

              {track.fallbackReason && (
                <p className="text-[11px] text-amber-200/90 flex items-center justify-between gap-2">
                  <span className="truncate">우회: {track.fallbackReason}</span>
                  {track.fallbackUrl && (
                    <a
                      href={track.fallbackUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#00F0FF] hover:underline shrink-0 inline-flex items-center gap-0.5"
                    >
                      <span>직접 검색</span>
                      <ExternalLink className="w-2.5 h-2.5" />
                    </a>
                  )}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

