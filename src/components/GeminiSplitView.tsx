import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Brain,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  ExternalLink,
  Globe,
  Layers,
  Loader2,
  MessageSquare,
  RotateCcw,
  Search,
  ShieldAlert,
  Sparkles,
  Square,
  Volume2,
  XCircle,
} from 'lucide-react';
import { AudioVisualizer } from './AudioVisualizer';
import { MiniWebViewer, type WebViewerSource } from './MiniWebViewer';
import type { AgentToolCallRecord, AssistantStatus, ChatTurn } from '../types';

interface GeminiSplitViewProps {
  status: AssistantStatus;
  turns: ChatTurn[];
  selectedTurnId: string | null;
  interimTranscript: string;
  wakePromptBanner: string | null;
  onSelectTurn: (turnId: string) => void;
  onSpeakTurn: (text: string) => void;
  onStopSpeaking: () => void;
  onOpenLinkedRun: (runId: string) => void;
  onApproveAgentCall?: (turnId: string, callId: string) => void;
  onCancelAgentCall?: (turnId: string, callId: string) => void;
  onNewChat: () => void;
  onBackToStandby: () => void;
  onSuggestPrompt: (prompt: string) => void;
}

export function GeminiSplitView({
  status,
  turns,
  selectedTurnId,
  interimTranscript,
  wakePromptBanner,
  onSelectTurn,
  onSpeakTurn,
  onStopSpeaking,
  onOpenLinkedRun,
  onApproveAgentCall,
  onCancelAgentCall,
  onNewChat,
  onBackToStandby,
  onSuggestPrompt,
}: GeminiSplitViewProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedJsonId, setExpandedJsonId] = useState<string | null>(null);
  const [activeWebUrl, setActiveWebUrl] = useState<string | null>(null);
  const [mobileTab, setMobileTab] = useState<'chat' | 'search'>('chat');
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  const assistantTurns = turns.filter((t) => t.role === 'assistant');
  const activeTurn =
    assistantTurns.find((t) => t.id === selectedTurnId) ||
    assistantTurns[assistantTurns.length - 1] ||
    null;

  const sources: WebViewerSource[] = (activeTurn?.sources ?? []).map((s) => ({
    url: s.url,
    domain: s.domain,
    title: s.title,
    snippet: s.snippet,
  }));

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns.length, turns[turns.length - 1]?.text]);

  useEffect(() => {
    setActiveWebUrl(null);
  }, [activeTurn?.id]);

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1600);
    } catch {
      // clipboard blocked
    }
  };

  const isSpeaking = status === 'speaking';
  const statusText =
    status === 'awakened'
      ? wakePromptBanner || '네, 말씀하세요'
      : status === 'listening'
        ? '듣고 있습니다...'
        : status === 'thinking'
          ? 'JARVIS 생각 중...'
          : status === 'executing'
            ? '답변 생성 및 검색 중...'
            : status === 'speaking'
              ? '음성으로 답변 중'
              : status === 'awaiting_approval'
                ? '승인 대기 중'
                : status === 'error'
                  ? '오류가 발생했습니다'
                  : '대화 준비 완료';

  const resultCount = sources.length;

  return (
    <div className="flex-1 min-h-0 flex flex-col max-w-[1440px] w-full mx-auto px-3 sm:px-5 py-3 gap-3">
      {/* Mobile Segmented Switch */}
      <div className="flex lg:hidden items-center gap-1.5 p-1 rounded-xl bg-[#071224]/90 border border-[#00F0FF]/18 shrink-0">
        <button
          type="button"
          onClick={() => setMobileTab('chat')}
          className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
            mobileTab === 'chat'
              ? 'bg-[#00F0FF]/18 text-[#00F0FF] border border-[#00F0FF]/40'
              : 'text-slate-400 border border-transparent'
          }`}
        >
          <MessageSquare className="w-3.5 h-3.5" />
          <span>대화 · 답변</span>
        </button>
        <button
          type="button"
          onClick={() => setMobileTab('search')}
          className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
            mobileTab === 'search'
              ? 'bg-[#00F0FF]/18 text-[#00F0FF] border border-[#00F0FF]/40'
              : 'text-slate-400 border border-transparent'
          }`}
        >
          <Search className="w-3.5 h-3.5" />
          <span>검색 결과{resultCount > 0 ? ` (${resultCount})` : ''}</span>
        </button>
      </div>

      {/* Main Gemini Side-by-Side Split Layout */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)] gap-4">
        {/* LEFT: Gemini Voice & Conversational Answer Panel */}
        <section
          aria-label="JARVIS 대화 및 음성 답변"
          className={`${
            mobileTab === 'search' ? 'hidden lg:flex' : 'flex'
          } flex-col min-h-0 rounded-2xl border border-[#00F0FF]/22 bg-[#071122]/82 backdrop-blur-xl shadow-[0_24px_64px_rgba(0,0,0,0.45)] overflow-hidden`}
        >
          {/* Left Header with Live Voice Core */}
          <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[#00F0FF]/14 bg-[#081529]/75 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <AudioVisualizer status={status} size={42} hideLabel />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-white tracking-tight">
                    JARVIS
                  </span>
                </div>
                <p className="text-xs text-[#00F0FF]/90 truncate">
                  {interimTranscript && (status === 'listening' || status === 'awakened')
                    ? `“${interimTranscript}”`
                    : statusText}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {isSpeaking && (
                <button
                  type="button"
                  onClick={onStopSpeaking}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-amber-200 bg-amber-500/15 border border-amber-400/40 hover:bg-amber-500/25 transition-colors cursor-pointer"
                >
                  <Square className="w-3 h-3 fill-current" />
                  <span>음성 멈춤</span>
                </button>
              )}
              <button
                type="button"
                onClick={onNewChat}
                title="새 대화 시작"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-300 bg-[#0B1B34]/85 border border-[#00F0FF]/18 hover:border-[#00F0FF]/45 hover:text-white transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">새 대화</span>
              </button>
              <button
                type="button"
                onClick={onBackToStandby}
                title="대기 화면으로 돌아가기"
                className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 transition-colors cursor-pointer"
              >
                대기 화면
              </button>
            </div>
          </div>

          {/* Conversational Stream */}
          <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-5 py-5 space-y-5">
            {turns.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center gap-4 py-10">
                <AudioVisualizer status={status} size={110} hideLabel />
                <div className="space-y-1.5">
                  <p className="text-lg font-medium text-white">
                    {status === 'listening' || status === 'awakened'
                      ? wakePromptBanner || '듣고 있습니다. 편하게 말씀해 주세요.'
                      : '무엇을 도와드릴까요?'}
                  </p>
                  <p className="text-xs text-slate-400">
                    음성으로 질문하면 답을 읽어드리고, 오른쪽에 검색 결과를 함께 띄워드립니다.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                  {[
                    '거실 불 끄고, 내일 7시 식당 예약하고, 잔잔한 재즈 틀어줘',
                    '생수 2L 한 묶음 주문해줘',
                    '오늘 서울 날씨 어때?',
                  ].map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => onSuggestPrompt(q)}
                      className="px-3 py-1.5 rounded-xl text-xs text-cyan-100 bg-[#0B1B34]/90 border border-[#00F0FF]/22 hover:border-[#00F0FF]/55 transition-colors cursor-pointer"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              turns.map((turn) => {
                if (turn.role === 'user') {
                  return (
                    <div key={turn.id} className="flex justify-end">
                      <div className="max-w-[85%] rounded-2xl rounded-tr-sm px-4 py-2.5 bg-[#00F0FF]/14 border border-[#00F0FF]/35 text-sm text-white leading-relaxed">
                        {turn.text}
                      </div>
                    </div>
                  );
                }

                const isSelected = activeTurn?.id === turn.id;
                const hasSources = Boolean(turn.sources && turn.sources.length > 0);
                return (
                  <article
                    key={turn.id}
                    className={`flex items-start gap-3 rounded-2xl p-3.5 transition-colors ${
                      isSelected
                        ? 'bg-[#0B1830]/75 border border-[#00F0FF]/28'
                        : 'bg-transparent border border-transparent hover:bg-[#091529]/50'
                    }`}
                  >
                    <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#00F0FF]/25 to-purple-500/25 border border-[#00F0FF]/40 flex items-center justify-center shrink-0 mt-0.5">
                      <Sparkles className="w-4 h-4 text-[#00F0FF]" />
                    </div>

                    <div className="min-w-0 flex-1 space-y-2.5">
                      <div className="flex items-center gap-2 text-[11px] text-slate-400">
                        <span className="font-semibold text-cyan-200">JARVIS</span>
                        <span className="font-mono tabular-nums">{turn.timestamp}</span>
                        {turn.isStreaming && (
                          <span className="inline-flex items-center gap-1 text-[#00F0FF]">
                            <Loader2 className="w-3 h-3 animate-spin" />
                            답변 중
                          </span>
                        )}
                      </div>

                      <div
                        className={`text-[15px] leading-7 whitespace-pre-wrap break-words ${
                          turn.isError ? 'text-red-200' : 'text-slate-100'
                        }`}
                      >
                        {turn.text || (turn.isStreaming ? '검색하며 답변을 준비하고 있습니다...' : '')}
                        {turn.isStreaming && <span className="stream-cursor" aria-hidden="true" />}
                      </div>

                      {hasSources && isSelected && (
                        <div className="lg:hidden space-y-1.5 pt-1">
                          {turn.sources!.slice(0, 3).map((src) => (
                            <div
                              key={src.url}
                              className="flex items-center justify-between gap-2 rounded-xl border border-[#00F0FF]/22 bg-[#081529]/85 px-3 py-2"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  onSelectTurn(turn.id);
                                  setActiveWebUrl(src.url);
                                  setMobileTab('search');
                                }}
                                className="min-w-0 flex-1 text-left cursor-pointer"
                              >
                                <p className="text-[11px] font-mono text-[#00F0FF] truncate">
                                  {src.domain}
                                </p>
                                <p className="text-xs font-medium text-slate-100 truncate">
                                  {src.title}
                                </p>
                              </button>
                              <a
                                href={src.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label="새 탭에서 열기"
                                className="p-1 rounded-lg text-slate-400 hover:text-[#00F0FF] shrink-0"
                              >
                                <ArrowUpRight className="w-3.5 h-3.5" />
                              </a>
                            </div>
                          ))}
                        </div>
                      )}

                      {!turn.isStreaming && (turn.text || turn.linkedRunId) && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          {turn.text && (
                            <button
                              type="button"
                              onClick={() => onSpeakTurn(turn.text)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium text-slate-300 bg-[#0A162B] border border-[#00F0FF]/18 hover:border-[#00F0FF]/50 hover:text-[#00F0FF] transition-colors cursor-pointer"
                            >
                              <Volume2 className="w-3 h-3" />
                              <span>다시 듣기</span>
                            </button>
                          )}

                          {turn.text && (
                            <button
                              type="button"
                              onClick={() => handleCopy(turn.id, turn.text)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium text-slate-300 bg-[#0A162B] border border-[#00F0FF]/18 hover:border-[#00F0FF]/50 hover:text-[#00F0FF] transition-colors cursor-pointer"
                            >
                              {copiedId === turn.id ? (
                                <>
                                  <Check className="w-3 h-3 text-teal-300" />
                                  <span>복사됨</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" />
                                  <span>복사</span>
                                </>
                              )}
                            </button>
                          )}

                          {(hasSources || turn.searchFallback) && (
                            <button
                              type="button"
                              onClick={() => {
                                onSelectTurn(turn.id);
                                setMobileTab('search');
                              }}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                                isSelected
                                  ? 'text-[#00F0FF] bg-[#00F0FF]/14 border-[#00F0FF]/45'
                                  : 'text-slate-300 bg-[#0A162B] border-[#00F0FF]/18 hover:border-[#00F0FF]/50'
                              }`}
                            >
                              <Search className="w-3 h-3" />
                              <span>
                                검색 결과{hasSources ? ` ${turn.sources!.length}` : ''}
                              </span>
                            </button>
                          )}

                          {turn.linkedRunId && (
                            <button
                              type="button"
                              onClick={() => onOpenLinkedRun(turn.linkedRunId!)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium text-amber-200 bg-amber-500/12 border border-amber-400/35 hover:bg-amber-500/20 transition-colors cursor-pointer"
                            >
                              <Layers className="w-3 h-3" />
                              <span>실행 · 승인 카드 보기</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </article>
                );
              })
            )}
            <div ref={scrollEndRef} />
          </div>
        </section>

        {/* RIGHT: Live Gemini Search Results & Mini Web Viewer Panel */}
        <aside
          aria-label="JARVIS 검색 결과"
          className={`${
            mobileTab === 'chat' ? 'hidden lg:flex' : 'flex'
          } flex-col min-h-0 rounded-2xl border border-[#00F0FF]/22 bg-[#071122]/82 backdrop-blur-xl shadow-[0_24px_64px_rgba(0,0,0,0.45)] overflow-hidden`}
        >
          {/* Right Header */}
          <div className="flex items-center justify-between gap-2 px-4 py-3.5 border-b border-[#00F0FF]/14 bg-[#081529]/75 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <Search className="w-4 h-4 text-[#00F0FF] shrink-0" />
              <h2 className="text-sm font-semibold text-white truncate">
                검색 결과
              </h2>
              {resultCount > 0 && (
                <span className="text-xs font-mono text-[#00F0FF]/90 tabular-nums shrink-0">
                  {resultCount}건
                </span>
              )}
            </div>

            {activeTurn && (
              <span
                className={`text-[11px] font-medium px-2 py-0.5 rounded-md border whitespace-nowrap shrink-0 ${
                  activeTurn.searchGrounded && resultCount > 0
                    ? 'text-teal-200 border-teal-400/35 bg-teal-500/12'
                    : activeTurn.searchFallback
                      ? 'text-amber-200 border-amber-400/35 bg-amber-500/12'
                      : 'text-slate-400 border-slate-700/70 bg-slate-900/60'
                }`}
              >
                {activeTurn.searchGrounded && resultCount > 0
                  ? '실시간 Google 검색'
                  : activeTurn.searchFallback
                    ? '직접 검색 링크'
                    : activeTurn.isStreaming
                      ? '검색 중...'
                      : '대기'}
              </span>
            )}
          </div>

          {/* Right Body */}
          <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
            {!activeTurn ? (
              <div className="h-full flex flex-col items-center justify-center text-center gap-2.5 py-12 text-slate-500">
                <Globe className="w-8 h-8 text-[#00F0FF]/35" />
                <p className="text-sm text-slate-300">검색 결과가 여기에 표시됩니다</p>
                <p className="text-xs text-slate-500 max-w-xs">
                  질문을 하시면 왼쪽에서 JARVIS가 음성으로 답하고, 오른쪽에 출처 링크와 웹 미리보기가 바로 열립니다.
                </p>
              </div>
            ) : (
              <>
                {/* Parallel Agent Function Calls */}
                {activeTurn.agentCalls && activeTurn.agentCalls.length > 0 && (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] font-medium text-[#00F0FF] flex items-center gap-1.5">
                        <Layers className="w-3.5 h-3.5" />
                        <span>병렬 도구 실행 ({activeTurn.agentCalls.length}건)</span>
                      </p>
                    </div>
                    <div className="space-y-2">
                      {activeTurn.agentCalls.map((call: AgentToolCallRecord) => {
                        const isExpanded = expandedJsonId === call.id;
                        const isMemory = call.name === 'manage_user_memory';
                        const isPendingApproval = call.status === 'awaiting_approval';
                        const isDone = call.status === 'completed';
                        const isCancelled = call.status === 'cancelled';

                        return (
                          <div
                            key={call.id}
                            className={`rounded-xl border p-3 space-y-2 transition-colors ${
                              isPendingApproval
                                ? 'border-amber-400/55 bg-amber-950/25'
                                : isMemory && isDone
                                  ? 'border-teal-400/45 bg-teal-950/20'
                                  : isCancelled
                                    ? 'border-slate-700/70 bg-slate-900/45 opacity-75'
                                    : 'border-[#00F0FF]/24 bg-[#09162D]/85'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 flex items-start gap-2">
                                {isPendingApproval ? (
                                  <ShieldAlert className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                                ) : isMemory ? (
                                  <Brain className="w-4 h-4 text-teal-300 shrink-0 mt-0.5" />
                                ) : call.status === 'running' ? (
                                  <Loader2 className="w-4 h-4 text-[#00F0FF] animate-spin shrink-0 mt-0.5" />
                                ) : isCancelled ? (
                                  <XCircle className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                                ) : (
                                  <CheckCircle2 className="w-4 h-4 text-teal-300 shrink-0 mt-0.5" />
                                )}
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-xs font-semibold text-white">
                                      {call.label}
                                    </span>
                                    <span className="text-[10px] font-mono text-slate-400">
                                      {call.name}
                                    </span>
                                  </div>
                                  <p className="mt-0.5 text-xs text-slate-300 leading-relaxed">
                                    {call.summary}
                                  </p>
                                </div>
                              </div>

                              <span
                                className={`text-[10px] px-1.5 py-0.5 rounded border whitespace-nowrap shrink-0 ${
                                  isPendingApproval
                                    ? 'text-amber-200 border-amber-400/40 bg-amber-500/15'
                                    : call.isReal
                                      ? 'text-teal-200 border-teal-400/35 bg-teal-500/12'
                                      : 'text-cyan-200 border-[#00F0FF]/25 bg-[#00F0FF]/10'
                                }`}
                              >
                                {isPendingApproval
                                  ? '승인 대기'
                                  : isCancelled
                                    ? '취소됨'
                                    : call.isReal
                                      ? '실제 저장'
                                      : '시뮬레이션'}
                              </span>
                            </div>

                            {isPendingApproval && (onApproveAgentCall || onCancelAgentCall) && (
                              <div className="flex items-center gap-2 pt-1">
                                <button
                                  type="button"
                                  onClick={() => onApproveAgentCall?.(activeTurn.id, call.id)}
                                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-400 hover:bg-amber-300 text-[#071122] cursor-pointer"
                                >
                                  승인 후 실행
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onCancelAgentCall?.(activeTurn.id, call.id)}
                                  className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-300 bg-slate-800/80 hover:bg-slate-700/80 border border-slate-600/60 cursor-pointer"
                                >
                                  취소
                                </button>
                              </div>
                            )}

                            <div className="flex flex-wrap items-center gap-2 pt-0.5">
                              <button
                                type="button"
                                onClick={() => setExpandedJsonId(isExpanded ? null : call.id)}
                                className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-[#00F0FF] cursor-pointer"
                              >
                                <Code2 className="w-3 h-3" />
                                <span>{isExpanded ? 'JSON 숨기기' : '파라미터 JSON'}</span>
                              </button>
                              {call.searchUrl && (
                                <a
                                  href={call.searchUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[11px] text-[#00F0FF] hover:underline"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  <span>직접 열기</span>
                                </a>
                              )}
                            </div>

                            {isExpanded && (
                              <pre className="text-[10px] leading-relaxed font-mono text-cyan-100/90 bg-[#050B16] border border-[#00F0FF]/14 rounded-lg p-2.5 overflow-x-auto max-h-40">
                                {JSON.stringify(
                                  { args: call.args, ...(call.result ? { result: call.result } : {}) },
                                  null,
                                  2
                                )}
                              </pre>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Queries actually executed by Gemini */}
                {activeTurn.queries && activeTurn.queries.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-medium text-slate-400">검색어</p>
                    <div className="flex flex-wrap gap-1.5">
                      {activeTurn.queries.map((q) => (
                        <a
                          key={q}
                          href={`https://www.google.com/search?q=${encodeURIComponent(q)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-mono text-cyan-200 bg-[#0A1830] border border-[#00F0FF]/20 hover:border-[#00F0FF]/55 transition-colors"
                        >
                          <Search className="w-3 h-3 text-[#00F0FF]" />
                          <span className="max-w-[220px] truncate">{q}</span>
                        </a>
                      ))}
                    </div>
                  </div>
                )}

                {/* Transparent fallback banner if real-time google_search hit free-tier quota */}
                {activeTurn.searchFallback && (
                  <div className="rounded-xl border border-amber-400/40 bg-amber-950/25 p-3.5 space-y-2.5">
                    <div className="flex items-start gap-2 text-xs text-amber-100">
                      <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                      <p className="leading-relaxed">
                        {activeTurn.fallbackReason ||
                          '실시간 구글 검색 무료 한도에 도달해 AI 답변과 직접 검색 링크를 제공합니다.'}
                      </p>
                    </div>
                    {activeTurn.fallbackSearchUrl && (
                      <a
                        href={activeTurn.fallbackSearchUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold text-[#06101E] bg-[#00F0FF] hover:bg-cyan-300 transition-colors"
                      >
                        <Search className="w-3.5 h-3.5" />
                        <span>Google에서 직접 검색 열기</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                )}

                {/* Streaming indicator when waiting for search results */}
                {activeTurn.isStreaming && sources.length === 0 && !activeTurn.searchFallback && (
                  <div className="py-10 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
                    <Loader2 className="w-5 h-5 text-[#00F0FF] animate-spin" />
                    <span>관련 웹 문서와 출처를 찾고 있습니다...</span>
                  </div>
                )}

                {/* Mini Web Viewer inside Right Panel when sources exist */}
                {sources.length > 0 && (
                  <MiniWebViewer
                    sources={sources}
                    activeUrl={activeWebUrl}
                    onSelectUrl={setActiveWebUrl}
                    fallbackSummary={activeTurn.text}
                  />
                )}

                {/* Clean Stack of Search Result Cards */}
                {sources.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-[11px] font-medium text-slate-400">
                      참고 출처 ({sources.length})
                    </p>
                    {sources.map((src) => {
                      const isSelectedUrl = (activeWebUrl || sources[0]?.url) === src.url;
                      return (
                        <div
                          key={src.url}
                          className={`rounded-xl border p-3 transition-colors space-y-1.5 ${
                            isSelectedUrl
                              ? 'border-[#00F0FF]/55 bg-[#0A1B36]/90'
                              : 'border-[#00F0FF]/16 bg-[#081326]/80 hover:border-[#00F0FF]/40'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => setActiveWebUrl(src.url)}
                              className="text-left min-w-0 flex-1 cursor-pointer"
                            >
                              <p className="text-[11px] font-mono text-[#00F0FF]/85 truncate">
                                {src.domain}
                              </p>
                              <p className="mt-0.5 text-sm font-medium text-white line-clamp-2 leading-snug">
                                {src.title}
                              </p>
                            </button>
                            <a
                              href={src.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="새 탭에서 열기"
                              aria-label="새 탭에서 열기"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-[#00F0FF] hover:bg-[#00F0FF]/12 shrink-0"
                            >
                              <ArrowUpRight className="w-4 h-4" />
                            </a>
                          </div>
                          {src.snippet && (
                            <p className="text-xs text-slate-300/90 leading-relaxed line-clamp-2">
                              {src.snippet}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Linked Workspace/Device Execution Shortcut */}
                {activeTurn.linkedRunId && (
                  <button
                    type="button"
                    onClick={() => onOpenLinkedRun(activeTurn.linkedRunId!)}
                    className="w-full flex items-center justify-between gap-2 px-4 py-3 rounded-xl text-xs font-medium text-amber-100 bg-amber-950/25 border border-amber-400/35 hover:border-amber-400/65 transition-colors cursor-pointer"
                  >
                    <span>Google Workspace / 기기 액션 상세 보기</span>
                    <ArrowUpRight className="w-4 h-4 text-amber-300" />
                  </button>
                )}

                {/* Clean Empty State when Gemini answered directly without web links */}
                {!activeTurn.isStreaming &&
                  sources.length === 0 &&
                  !activeTurn.agentCalls?.length &&
                  !activeTurn.searchFallback &&
                  !activeTurn.linkedRunId && (
                    <div className="rounded-xl border border-[#00F0FF]/14 bg-[#081326]/70 p-4 text-xs text-slate-400 leading-relaxed space-y-2">
                      <p>이 답변은 추가 웹 출처 없이 바로 생성되었습니다.</p>
                      <a
                        href={`https://www.google.com/search?q=${encodeURIComponent(
                          turns.find(
                            (t, idx) =>
                              t.role === 'user' && turns[idx + 1]?.id === activeTurn.id
                          )?.text || activeTurn.text.slice(0, 60)
                        )}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[#00F0FF] hover:underline"
                      >
                        <Search className="w-3.5 h-3.5" />
                        <span>Google에서 관련 결과 직접 보기</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  )}
              </>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
