import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Globe,
  HardDrive,
  Loader2,
  Mail,
  Pin,
  PinOff,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { buildDebugSnapshot } from '../lib/assistantUtils';
import { AudioVisualizer } from './AudioVisualizer';
import { DeviceActionCard } from './DeviceActionCard';
import {
  EvidenceDrawer,
  InvestigationStream,
  SearchTracksPanel,
  SplitScanGrid,
} from './InvestigationFeed';
import { MiniWebViewer, type WebViewerSource } from './MiniWebViewer';
import { TimelineCard } from './TimelineCard';
import type {
  AssistantStatus,
  ExecutionPhase,
  ExecutionRun,
  InvestigationSource,
  ProactiveAction,
  TimelineStep,
} from '../types';

interface ExecutionOverlayProps {
  visible: boolean;
  isClosing: boolean;
  status: AssistantStatus;
  run: ExecutionRun | null;
  capturedCommand: string;
  interimTranscript: string;
  wakePromptBanner: string | null;
  isPinned: boolean;
  showDetails: boolean;
  monitorOpen: boolean;
  autoDismissLeft: number | null;
  autoDismissTotal: number;
  deviceWebhookUrl: string;
  onDeviceWebhookUrlChange: (url: string) => void;
  onWebViewerFallback?: (runId: string, url: string, reason: string) => void;
  onRunProactiveAction?: (action: ProactiveAction) => void;
  onTogglePin: () => void;
  onToggleDetails: () => void;
  onToggleMonitor: () => void;
  onClose: () => void;
  onApprove: (stepId: string) => void;
  onCancel: (stepId: string) => void;
}

function renderResultHighlights(
  steps: TimelineStep[],
  onOpenWebUrl?: (url: string) => void
) {
  const highlights: Array<{
    key: string;
    service: InvestigationSource;
    title: string;
    subtitle: string;
    url?: string;
  }> = [];

  for (const step of steps) {
    if (step.status !== 'completed') continue;
    if (step.action === 'web_search' && step.resultPreview && typeof step.resultPreview === 'object') {
      const preview = step.resultPreview as {
        sources?: Array<{ url?: string; domain?: string; title?: string }>;
      };
      for (const src of (preview.sources ?? []).slice(0, 4)) {
        highlights.push({
          key: `web-${src.url || src.title}`,
          service: 'web',
          title: src.title || src.domain || '웹 출처',
          subtitle: src.domain || '',
          url: src.url,
        });
      }
    } else if (Array.isArray(step.resultPreview)) {
      if (step.action === 'calendar_list') {
        for (const item of step.resultPreview.slice(0, 4) as Array<{
          id?: string;
          summary?: string;
          start?: string;
          htmlLink?: string;
        }>) {
          const formatted = item.start
            ? new Date(item.start).toLocaleString('ko-KR', {
                month: 'numeric',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              })
            : '';
          highlights.push({
            key: `cal-${item.id || item.summary}`,
            service: 'calendar',
            title: item.summary || '(제목 없음)',
            subtitle: formatted,
            url: item.htmlLink,
          });
        }
      } else if (step.action === 'gmail_list') {
        for (const msg of step.resultPreview.slice(0, 4) as Array<{
          id?: string;
          subject?: string;
          from?: string;
        }>) {
          highlights.push({
            key: `mail-${msg.id || msg.subject}`,
            service: 'gmail',
            title: msg.subject || '(제목 없음)',
            subtitle: msg.from || '',
          });
        }
      } else if (step.action === 'drive_list') {
        for (const file of step.resultPreview.slice(0, 4) as Array<{
          id?: string;
          name?: string;
          modifiedTime?: string;
          webViewLink?: string;
        }>) {
          const formatted = file.modifiedTime
            ? new Date(file.modifiedTime).toLocaleDateString('ko-KR')
            : '';
          highlights.push({
            key: `drv-${file.id || file.name}`,
            service: 'drive',
            title: file.name || '(파일명 없음)',
            subtitle: formatted,
            url: file.webViewLink,
          });
        }
      }
    }
  }

  if (highlights.length === 0) return null;

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
      {highlights.slice(0, 6).map((item) => {
        const Icon =
          item.service === 'web'
            ? Globe
            : item.service === 'calendar'
              ? Calendar
              : item.service === 'gmail'
                ? Mail
                : HardDrive;
        const hasUrl = Boolean(item.url && /^https?:\/\//i.test(item.url));
        const body = (
          <>
            <Icon className="w-4 h-4 text-[#00F0FF] mt-0.5 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-slate-100 flex items-center gap-1">
                <span className="truncate">{item.title}</span>
                {hasUrl && <ExternalLink className="w-3 h-3 shrink-0 text-[#00F0FF]/80" />}
              </p>
              {item.subtitle && (
                <p className="mt-0.5 text-xs text-slate-400 truncate font-mono tabular-nums">
                  {item.subtitle}
                </p>
              )}
            </div>
          </>
        );
        return item.service === 'web' && hasUrl && onOpenWebUrl ? (
          <button
            key={item.key}
            type="button"
            onClick={() => onOpenWebUrl(item.url!)}
            className="w-full text-left flex items-start gap-3 px-3.5 py-3 rounded-xl bg-[#071224]/85 border border-[#00F0FF]/16 hover:border-[#00F0FF]/55 transition-colors cursor-pointer"
          >
            {body}
          </button>
        ) : hasUrl ? (
          <a
            key={item.key}
            href={item.url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-start gap-3 px-3.5 py-3 rounded-xl bg-[#071224]/85 border border-[#00F0FF]/16 hover:border-[#00F0FF]/50 transition-colors"
          >
            {body}
          </a>
        ) : (
          <div
            key={item.key}
            className="flex items-start gap-3 px-3.5 py-3 rounded-xl bg-[#071224]/85 border border-[#00F0FF]/16"
          >
            {body}
          </div>
        );
      })}
    </div>
  );
}

export function ExecutionOverlay({
  visible,
  isClosing,
  status,
  run,
  capturedCommand,
  interimTranscript,
  wakePromptBanner,
  isPinned,
  showDetails,
  monitorOpen,
  autoDismissLeft,
  autoDismissTotal,
  deviceWebhookUrl,
  onDeviceWebhookUrlChange,
  onWebViewerFallback,
  onRunProactiveAction,
  onTogglePin,
  onToggleDetails,
  onToggleMonitor,
  onClose,
  onApprove,
  onCancel,
}: ExecutionOverlayProps) {
  const [selectedWebUrl, setSelectedWebUrl] = useState<string | null>(null);
  const [copiedSnapshot, setCopiedSnapshot] = useState(false);
  const [copiedProactiveId, setCopiedProactiveId] = useState<string | null>(null);

  const webSources = useMemo<WebViewerSource[]>(() => {
    if (!run) return [];
    const seen = new Set<string>();
    const list: WebViewerSource[] = [];

    for (const ev of run.evidence) {
      if (ev.source === 'web' && ev.isReal && ev.url && /^https?:\/\//i.test(ev.url)) {
        if (!seen.has(ev.url)) {
          seen.add(ev.url);
          list.push({
            url: ev.url,
            domain: ev.subtitle || (() => {
              try { return new URL(ev.url).hostname.replace(/^www\./, ''); } catch { return ev.url; }
            })(),
            title: ev.title,
            snippet: ev.excerpt,
          });
        }
      }
    }

    for (const step of run.steps) {
      if (step.action === 'web_search' && step.resultPreview && typeof step.resultPreview === 'object') {
        const preview = step.resultPreview as {
          sources?: Array<{ url?: string; domain?: string; title?: string; snippet?: string }>;
        };
        for (const src of preview.sources ?? []) {
          if (src.url && /^https?:\/\//i.test(src.url) && !seen.has(src.url)) {
            seen.add(src.url);
            list.push({
              url: src.url,
              domain: src.domain || (() => {
                try { return new URL(src.url!).hostname.replace(/^www\./, ''); } catch { return src.url!; }
              })(),
              title: src.title || src.domain || '웹 출처',
              snippet: src.snippet,
            });
          }
        }
      }
    }

    return list;
  }, [run]);

  const webStepSummary = useMemo(() => {
    if (!run) return '';
    const webStep = run.steps.find((s) => s.action === 'web_search');
    if (webStep?.resultPreview && typeof webStep.resultPreview === 'object') {
      const p = webStep.resultPreview as { summary?: string };
      if (p.summary) return p.summary;
    }
    return run.finalSummary || '';
  }, [run]);

  useEffect(() => {
    setSelectedWebUrl(null);
  }, [run?.id]);

  if (!visible) return null;

  const isAwakenedOnly = !run || status === 'awakened' || (status === 'listening' && !run);
  const awaitingStep = run?.steps.find((s) => s.status === 'awaiting_approval') || null;
  const activeStep = run?.steps.find((s) => s.status === 'running') || null;
  const showResultHighlights = Boolean(run && !showDetails && run.finalSummary);
  const hasInvestigation = Boolean(
    run &&
      (run.investigationEvents.length > 0 ||
        Object.values(run.sourceMonitors).some((m) => m.status !== 'idle'))
  );
  const showLiveInvestigationNow = Boolean(
    run &&
      !showDetails &&
      hasInvestigation &&
      (!run.finalSummary || run.isStreamingSummary)
  );
  const showMiniWebViewer = Boolean(run && !isAwakenedOnly && !showDetails && webSources.length > 0);
  const resolvedDeviceSteps = run
    ? run.steps.filter(
        (s) => s.action === 'device_action' && (s.status === 'completed' || s.status === 'cancelled')
      )
    : [];
  const searchTracks = run?.searchTracks ?? [];
  const currentPhase: ExecutionPhase =
    run?.phase ||
    (run?.verification
      ? 'verify'
      : status === 'thinking'
        ? 'look'
        : 'act');
  const verificationBadge = run?.verification?.badge;

  const handleCopyDebugSnapshot = async () => {
    if (!run) return;
    try {
      await navigator.clipboard.writeText(buildDebugSnapshot(run));
      setCopiedSnapshot(true);
      window.setTimeout(() => setCopiedSnapshot(false), 1800);
    } catch {
      // clipboard blocked
    }
  };

  const handleCopyDraft = async (action: ProactiveAction) => {
    if (!action.draftText) return;
    try {
      await navigator.clipboard.writeText(action.draftText);
      setCopiedProactiveId(action.id);
      window.setTimeout(() => setCopiedProactiveId((prev) => (prev === action.id ? null : prev)), 1800);
    } catch {
      // clipboard blocked
    }
  };

  const progressPct =
    autoDismissLeft !== null && autoDismissTotal > 0
      ? Math.max(0, Math.min(100, (autoDismissLeft / autoDismissTotal) * 100))
      : 0;

  return (
    <div
      className={`fixed inset-0 z-30 flex items-center justify-center px-4 pt-16 pb-24 transition-all duration-200 ${
        monitorOpen ? 'lg:pr-[446px]' : ''
      } ${isClosing ? 'opacity-0' : 'jarvis-backdrop-in'}`}
      style={{ backgroundColor: 'rgba(4, 8, 18, 0.74)', backdropFilter: 'blur(12px)' }}
      aria-live="polite"
    >
      <div
        className={`relative w-full ${
          showMiniWebViewer ? 'max-w-4xl' : 'max-w-3xl'
        } max-h-full flex flex-col rounded-2xl border overflow-hidden shadow-[0_32px_96px_rgba(0,0,0,0.8),0_0_40px_rgba(0,240,255,0.14)] ${
          awaitingStep
            ? 'border-amber-400/65 bg-[#0E1320]/94'
            : 'border-[#00F0FF]/40 bg-[#081224]/94'
        } ${isClosing ? 'jarvis-overlay-out' : 'jarvis-overlay-in'}`}
      >
        {/* Overlay Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[#00F0FF]/14 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <AudioVisualizer status={status} size={42} hideLabel />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <p className="text-[11px] font-medium text-[#00F0FF] truncate">
                  {status === 'awakened'
                    ? wakePromptBanner || '네, 말씀하세요'
                    : status === 'listening'
                      ? '음성 듣는 중...'
                      : status === 'awaiting_approval'
                        ? '안전 승인 대기 중'
                        : status === 'thinking'
                          ? 'Look · 의도 분석 및 검색어 분해 중...'
                          : status === 'executing'
                            ? activeStep?.title || 'Act · 멀티 소스 병렬 탐색 중...'
                            : status === 'error'
                              ? '실행 중 오류 발생'
                              : status === 'speaking'
                                ? '브리핑 중 (언제든 말을 끊고 명령하세요)'
                                : '완료'}
                </p>
                {verificationBadge && !isAwakenedOnly && (
                  <span
                    title={run?.verification?.summary}
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold whitespace-nowrap shrink-0 border ${
                      verificationBadge === 'Verified'
                        ? 'text-teal-200 border-teal-400/45 bg-teal-500/15'
                        : verificationBadge === 'Partial'
                          ? 'text-cyan-200 border-cyan-400/45 bg-cyan-500/15'
                          : 'text-amber-200 border-amber-400/45 bg-amber-500/15'
                    }`}
                  >
                    {verificationBadge === 'Verified' ? (
                      <ShieldCheck className="w-3 h-3" />
                    ) : (
                      <AlertTriangle className="w-3 h-3" />
                    )}
                    <span>{verificationBadge}</span>
                  </span>
                )}
                {run?.isSimulated && (
                  <span className="text-[11px] font-semibold text-amber-300 whitespace-nowrap shrink-0">
                    [시뮬레이션]
                  </span>
                )}
              </div>
              <h2 className="text-sm sm:text-base font-semibold text-white truncate">
                {run && !isAwakenedOnly
                  ? `“${run.prompt}”`
                  : capturedCommand
                    ? `“${capturedCommand}”`
                    : interimTranscript
                      ? `“${interimTranscript}”`
                      : '명령을 말씀해 주세요'}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {run && !isAwakenedOnly && (
              <>
                <button
                  type="button"
                  onClick={handleCopyDebugSnapshot}
                  title="실행 JSON 스냅샷 복사 (MacroDroid/자동화 디버그용)"
                  aria-label="실행 JSON 복사"
                  className="p-2 rounded-lg text-slate-400 border border-transparent hover:text-[#00F0FF] hover:bg-[#00F0FF]/12 transition-colors cursor-pointer"
                >
                  {copiedSnapshot ? (
                    <Check className="w-4 h-4 text-teal-300" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={onToggleMonitor}
                  title="사이드 모니터로 탐색 로그 고정"
                  className={`hidden sm:flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer ${
                    monitorOpen
                      ? 'text-[#00F0FF] border-[#00F0FF]/55 bg-[#00F0FF]/15'
                      : 'text-slate-300 bg-[#0B1B34]/90 border-[#00F0FF]/20 hover:border-[#00F0FF]/50'
                  }`}
                >
                  <Activity className="w-3.5 h-3.5" />
                  <span>모니터</span>
                </button>

                <button
                  type="button"
                  onClick={onToggleDetails}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium text-slate-200 bg-[#0B1B34]/90 border border-[#00F0FF]/22 hover:border-[#00F0FF]/55 transition-colors whitespace-nowrap cursor-pointer"
                >
                  {showDetails ? (
                    <>
                      <ChevronUp className="w-3.5 h-3.5" />
                      <span>간단히</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown className="w-3.5 h-3.5" />
                      <span>더 보기</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={onTogglePin}
                  title={isPinned ? '고정 해제' : '화면에 고정'}
                  aria-label={isPinned ? '고정 해제' : '화면에 고정'}
                  className={`p-2 rounded-lg border transition-colors cursor-pointer ${
                    isPinned
                      ? 'text-[#00F0FF] border-[#00F0FF]/60 bg-[#00F0FF]/15'
                      : 'text-slate-400 border-transparent hover:text-white hover:bg-slate-800/70'
                  }`}
                >
                  {isPinned ? <Pin className="w-4 h-4" /> : <PinOff className="w-4 h-4" />}
                </button>
              </>
            )}

            <button
              type="button"
              onClick={onClose}
              title="대기 화면으로 닫기"
              aria-label="닫기"
              className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/70 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Overlay Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-4">
          {isAwakenedOnly ? (
            <div className="flex flex-col items-center justify-center py-6 text-center space-y-4">
              <AudioVisualizer status={status} size={136} hideLabel />
              <div>
                <p className="text-2xl sm:text-3xl font-semibold text-white jarvis-glow-text tracking-tight">
                  {wakePromptBanner || (status === 'listening' ? '듣고 있습니다' : '네, 말씀하세요')}
                </p>
                <p className="mt-2 text-sm text-cyan-100/80 max-w-md">
                  {capturedCommand ||
                    interimTranscript ||
                    '예: “이번 주 일정이랑 최신 AI 에이전트 트렌드 같이 찾아줘”'}
                </p>
              </div>
            </div>
          ) : run ? (
            <>
              {/* Look -> Act -> Verify 3-Stage State Machine Strip */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
                <div className="flex items-center gap-1.5">
                  {([
                    { key: 'look', label: 'Look', desc: '수집·분해' },
                    { key: 'act', label: 'Act', desc: '실행·조회' },
                    { key: 'verify', label: 'Verify', desc: '검증' },
                  ] as const).map((phase, idx) => {
                    const order = { look: 0, act: 1, verify: 2 };
                    const isCurrent = currentPhase === phase.key && !run.verification;
                    const isPassed =
                      order[phase.key] < order[currentPhase] ||
                      (phase.key === 'verify' && Boolean(run.verification));
                    return (
                      <div key={phase.key} className="flex items-center gap-1.5">
                        <div
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                            isCurrent
                              ? 'border-purple-400/70 bg-purple-500/15 text-purple-100'
                              : isPassed
                                ? 'border-teal-400/40 bg-teal-500/10 text-teal-200'
                                : 'border-slate-700/70 bg-slate-900/60 text-slate-400'
                          }`}
                        >
                          {isPassed ? (
                            <Check className="w-3 h-3" />
                          ) : isCurrent ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : null}
                          <span className="font-mono font-semibold">{phase.label}</span>
                          <span className="text-[10px] opacity-80">{phase.desc}</span>
                        </div>
                        {idx < 2 && <ArrowRight className="w-3 h-3 text-slate-600" aria-hidden="true" />}
                      </div>
                    );
                  })}
                </div>
                {run.verification && (
                  <p className="text-[11px] text-slate-300 truncate">
                    {run.verification.summary}
                  </p>
                )}
              </div>

              {/* Compact Live Step Progress Strip */}
              <div className="flex flex-wrap items-center gap-2">
                {run.steps.map((step, idx) => {
                  const isRunning = step.status === 'running';
                  const isApproval = step.status === 'awaiting_approval';
                  const isDone = step.status === 'completed';
                  const isErr = step.status === 'error';

                  return (
                    <div key={step.id} className="flex items-center gap-2">
                      <div
                        className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs border transition-colors ${
                          isApproval
                            ? 'border-amber-400/70 bg-amber-400/15 text-amber-200'
                            : isRunning
                              ? 'border-[#00F0FF]/70 bg-[#00F0FF]/15 text-[#00F0FF]'
                              : isDone
                                ? 'border-teal-400/35 bg-teal-500/10 text-teal-200'
                                : isErr
                                  ? 'border-red-400/45 bg-red-950/35 text-red-200'
                                  : 'border-slate-700/70 bg-slate-900/60 text-slate-400'
                        }`}
                      >
                        {isRunning && <Loader2 className="w-3 h-3 animate-spin" />}
                        {isApproval && <ShieldAlert className="w-3 h-3" />}
                        {isDone && <Check className="w-3 h-3" />}
                        {isErr && <AlertCircle className="w-3 h-3" />}
                        <span className="whitespace-nowrap">{step.title}</span>
                      </div>
                      {idx < run.steps.length - 1 && (
                        <span className="text-slate-600 text-xs" aria-hidden="true">→</span>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Mandatory Safety Approval Spotlight */}
              {awaitingStep && !showDetails && (
                awaitingStep.action === 'device_action' ? (
                  <DeviceActionCard
                    step={awaitingStep}
                    webhookUrl={deviceWebhookUrl}
                    onWebhookUrlChange={onDeviceWebhookUrlChange}
                    onApprove={onApprove}
                    onCancel={onCancel}
                  />
                ) : (
                  <div className="p-5 rounded-xl border border-amber-400/60 bg-[#1B1408]/90 space-y-3.5">
                    <div className="flex items-start gap-2.5">
                      <ShieldAlert className="w-5 h-5 text-amber-300 mt-0.5 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-amber-200">
                          실제 계정 변경 전 승인이 필요합니다
                        </p>
                        <p className="mt-1 text-sm text-slate-100 leading-relaxed">
                          {awaitingStep.approvalSummary}
                        </p>
                      </div>
                    </div>
                    <pre className="p-3 rounded-lg bg-[#070D19] border border-amber-400/20 text-xs font-mono text-cyan-100 overflow-x-auto leading-relaxed">
                      {JSON.stringify(awaitingStep.params, null, 2)}
                    </pre>
                    <div className="flex items-center justify-end gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => onCancel(awaitingStep.id)}
                        className="px-4 py-2 rounded-lg text-sm font-medium text-slate-200 bg-slate-800 border border-slate-600/70 hover:bg-slate-700 cursor-pointer"
                      >
                        취소
                      </button>
                      <button
                        type="button"
                        onClick={() => onApprove(awaitingStep.id)}
                        className="px-5 py-2 rounded-lg text-sm font-semibold text-[#06101E] bg-[#00F0FF] hover:bg-cyan-300 shadow-[0_0_20px_rgba(0,240,255,0.45)] cursor-pointer"
                      >
                        승인 및 실행
                      </button>
                    </div>
                  </div>
                )
              )}

              {/* Parallel Decomposed Search Tracks (Q1, Q2, Q3) */}
              {!showDetails && searchTracks.length > 0 && (
                <SearchTracksPanel tracks={searchTracks} />
              )}

              {/* Live Parallel Split-Scan + Real-Time Stream inside the Alexa-style Pop-Up */}
              {showLiveInvestigationNow && (
                <div className="space-y-3">
                  <SplitScanGrid monitors={run.sourceMonitors} />
                  {run.investigationEvents.length > 0 && (
                    <InvestigationStream events={run.investigationEvents} maxItems={8} />
                  )}
                </div>
              )}

              {/* Fallback active log line when no investigation stream yet */}
              {!showDetails && !showLiveInvestigationNow && activeStep && !run.finalSummary && (
                <div className="px-4 py-3.5 rounded-xl bg-[#071326]/90 border border-[#00F0FF]/25">
                  <p className="text-xs font-semibold text-[#00F0FF] mb-1">{activeStep.title}</p>
                  <p className="text-sm text-slate-200 leading-relaxed">
                    {activeStep.logs[activeStep.logs.length - 1] || '처리 중입니다...'}
                  </p>
                </div>
              )}

              {/* Live Mini Web Viewer (iframe or auto key-summary card fallback) */}
              {showMiniWebViewer && (
                <MiniWebViewer
                  sources={webSources}
                  activeUrl={selectedWebUrl}
                  onSelectUrl={setSelectedWebUrl}
                  fallbackSummary={webStepSummary}
                  onFallback={(url, reason) => onWebViewerFallback?.(run.id, url, reason)}
                />
              )}

              {/* Big Echo-Show Style Final Result Card + Proactive Chips + Evidence Drawer */}
              {!showDetails && run.finalSummary && (
                <div className="space-y-4">
                  <p className="text-lg sm:text-xl font-medium text-white leading-relaxed whitespace-pre-wrap">
                    {run.finalSummary}
                    {run.isStreamingSummary && <span className="stream-cursor" aria-hidden="true" />}
                  </p>

                  {/* Context-Aware Proactive Next Actions (2 Chips) */}
                  {!run.isStreamingSummary && run.proactiveActions && run.proactiveActions.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <span className="inline-flex items-center gap-1 text-[11px] text-slate-400 mr-1">
                        <Sparkles className="w-3 h-3 text-[#00F0FF]" />
                        <span>이어서 하기</span>
                      </span>
                      {run.proactiveActions.slice(0, 2).map((act) => {
                        if (act.kind === 'link' && act.url && /^https?:\/\//i.test(act.url)) {
                          return (
                            <a
                              key={act.id}
                              href={act.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={act.reason}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium text-[#00F0FF] bg-[#00F0FF]/10 border border-[#00F0FF]/35 hover:bg-[#00F0FF]/20 transition-colors"
                            >
                              <span>{act.label}</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          );
                        }
                        if (act.kind === 'copy_draft') {
                          const isCopied = copiedProactiveId === act.id;
                          return (
                            <button
                              key={act.id}
                              type="button"
                              onClick={() => handleCopyDraft(act)}
                              title={act.reason}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium text-slate-100 bg-[#0B1B34] border border-[#00F0FF]/25 hover:border-[#00F0FF]/55 transition-colors cursor-pointer"
                            >
                              {isCopied ? (
                                <>
                                  <Check className="w-3 h-3 text-teal-300" />
                                  <span>초안 복사됨</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3 text-[#00F0FF]" />
                                  <span>{act.label}</span>
                                </>
                              )}
                            </button>
                          );
                        }
                        return (
                          <button
                            key={act.id}
                            type="button"
                            onClick={() => onRunProactiveAction?.(act)}
                            title={act.reason}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium text-slate-100 bg-[#0B1B34] border border-[#00F0FF]/25 hover:border-[#00F0FF]/55 transition-colors cursor-pointer"
                          >
                            <span>{act.label}</span>
                            <ArrowRight className="w-3 h-3 text-[#00F0FF]" />
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {showResultHighlights && renderResultHighlights(run.steps, setSelectedWebUrl)}
                  {resolvedDeviceSteps.length > 0 && (
                    <div className="space-y-3 pt-1">
                      {resolvedDeviceSteps.map((step) => (
                        <DeviceActionCard
                          key={step.id}
                          step={step}
                          webhookUrl={deviceWebhookUrl}
                          onWebhookUrlChange={onDeviceWebhookUrlChange}
                        />
                      ))}
                    </div>
                  )}
                  {hasInvestigation && !run.isStreamingSummary && (
                    <EvidenceDrawer
                      events={run.investigationEvents}
                      evidence={run.evidence}
                    />
                  )}
                </div>
              )}

              {/* Full Expandable Timeline ("더 보기" mode) */}
              {showDetails && (
                <div className="space-y-4">
                  {run.verification && (
                    <div className="rounded-xl border border-[#00F0FF]/20 bg-[#071326]/85 p-3.5 space-y-2">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-white">Verify 자동 검증 리포트</span>
                        <span className="font-mono text-[11px] text-slate-400">
                          {run.verification.verifiedAt} · {run.verification.badge}
                        </span>
                      </div>
                      <div className="space-y-1.5">
                        {run.verification.checks.map((chk) => (
                          <div key={chk.id} className="flex items-start gap-2 text-xs">
                            {chk.status === 'pass' ? (
                              <Check className="w-3.5 h-3.5 text-teal-300 mt-0.5 shrink-0" />
                            ) : chk.status === 'warn' ? (
                              <AlertTriangle className="w-3.5 h-3.5 text-cyan-300 mt-0.5 shrink-0" />
                            ) : (
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-300 mt-0.5 shrink-0" />
                            )}
                            <p className="text-slate-200 leading-snug">
                              <strong className="font-medium text-white">{chk.label}:</strong> {chk.detail}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {searchTracks.length > 0 && <SearchTracksPanel tracks={searchTracks} />}
                  {hasInvestigation && (
                    <>
                      <SplitScanGrid monitors={run.sourceMonitors} />
                      <EvidenceDrawer
                        events={run.investigationEvents}
                        evidence={run.evidence}
                        defaultOpen
                      />
                    </>
                  )}
                  <div className="space-y-3">
                    {run.steps.map((step) =>
                      step.action === 'device_action' ? (
                        <DeviceActionCard
                          key={step.id}
                          step={step}
                          webhookUrl={deviceWebhookUrl}
                          onWebhookUrlChange={onDeviceWebhookUrlChange}
                          onApprove={status === 'awaiting_approval' ? onApprove : undefined}
                          onCancel={status === 'awaiting_approval' ? onCancel : undefined}
                        />
                      ) : (
                        <TimelineCard
                          key={step.id}
                          step={step}
                          onApprove={onApprove}
                          onCancel={onCancel}
                          approvalDisabled={status !== 'awaiting_approval'}
                        />
                      )
                    )}
                  </div>
                  {run.finalSummary && (
                    <div className="p-4 rounded-xl border border-[#00F0FF]/30 bg-[#0A182E]/90 text-sm text-slate-100 leading-relaxed whitespace-pre-wrap">
                      <p className="text-xs font-semibold text-[#00F0FF] mb-1.5">J.A.R.V.I.S. 브리핑</p>
                      {run.finalSummary}
                    </div>
                  )}
                </div>
              )}
            </>
          ) : null}
        </div>

        {/* Footer Auto-Dismiss Countdown Bar */}
        {autoDismissLeft !== null && !isPinned && !showDetails && !awaitingStep && (
          <div className="relative px-5 py-2 border-t border-[#00F0FF]/12 bg-[#060E1D]/90 shrink-0">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>추가 명령이 없으면 {autoDismissLeft}초 후 대기 화면으로 돌아갑니다</span>
              <button
                type="button"
                onClick={onTogglePin}
                className="text-[#00F0FF] hover:underline cursor-pointer"
              >
                계속 보기
              </button>
            </div>
            <div className="absolute inset-x-0 bottom-0 h-[2px] bg-[#00F0FF]/15">
              <div
                className="h-full bg-[#00F0FF] shadow-[0_0_10px_#00F0FF] transition-all duration-1000 ease-linear"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
