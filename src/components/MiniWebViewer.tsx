import { useEffect, useRef, useState } from 'react';
import {
  ExternalLink,
  FileText,
  Globe,
  Loader2,
  Maximize2,
  ShieldAlert,
} from 'lucide-react';

export interface WebViewerSource {
  url: string;
  domain: string;
  title: string;
  snippet?: string;
}

interface MiniWebViewerProps {
  sources: WebViewerSource[];
  activeUrl: string | null;
  onSelectUrl: (url: string) => void;
  fallbackSummary?: string;
  onFallback?: (url: string, reason: string) => void;
}

type EmbedState = 'checking' | 'embeddable' | 'blocked';

export function MiniWebViewer({
  sources,
  activeUrl,
  onSelectUrl,
  fallbackSummary,
  onFallback,
}: MiniWebViewerProps) {
  const validSources = sources.filter((s) => /^https?:\/\//i.test(s.url));
  const selected =
    validSources.find((s) => s.url === activeUrl) || validSources[0] || null;

  const [embedState, setEmbedState] = useState<EmbedState>('checking');
  const [blockReason, setBlockReason] = useState<string>('');
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [viewMode, setViewMode] = useState<'auto' | 'summary' | 'iframe'>('auto');
  const reportedFallbackRef = useRef<Set<string>>(new Set());
  const autoSkippedRef = useRef<Set<string>>(new Set());
  const lastAutoPickedRef = useRef<string | null>(null);
  const onFallbackRef = useRef(onFallback);
  onFallbackRef.current = onFallback;
  const onSelectUrlRef = useRef(onSelectUrl);
  onSelectUrlRef.current = onSelectUrl;
  const sourcesSignature = validSources.map((s) => s.url).join('|');

  useEffect(() => {
    autoSkippedRef.current.clear();
    lastAutoPickedRef.current = null;
  }, [sourcesSignature]);

  const tryAutoAdvanceOrFallback = (url: string, reason: string) => {
    const isAutoSelected = !activeUrl || activeUrl === lastAutoPickedRef.current;
    if (isAutoSelected) {
      autoSkippedRef.current.add(url);
      const nextEmbedCandidate = validSources.find((s) => !autoSkippedRef.current.has(s.url));
      if (nextEmbedCandidate) {
        lastAutoPickedRef.current = nextEmbedCandidate.url;
        onSelectUrlRef.current(nextEmbedCandidate.url);
        return;
      }
    }
    setEmbedState('blocked');
    setBlockReason(reason);
    if (!reportedFallbackRef.current.has(url)) {
      reportedFallbackRef.current.add(url);
      onFallbackRef.current?.(url, reason);
    }
  };

  useEffect(() => {
    if (!selected) return;
    let cancelled = false;
    setEmbedState('checking');
    setBlockReason('');
    setIframeLoaded(false);
    setViewMode('auto');

    fetch(`/api/check-embed?url=${encodeURIComponent(selected.url)}`)
      .then(async (res) => {
        if (!res.ok) {
          throw new Error('임베드 확인 실패');
        }
        return (await res.json()) as { embeddable?: boolean; reason?: string };
      })
      .then((data) => {
        if (cancelled) return;
        if (data.embeddable) {
          setEmbedState('embeddable');
        } else {
          tryAutoAdvanceOrFallback(
            selected.url,
            data.reason || '보안 정책으로 미니 뷰어 표시가 제한된 사이트입니다.'
          );
        }
      })
      .catch(() => {
        if (cancelled) return;
        tryAutoAdvanceOrFallback(
          selected.url,
          '사이트 응답을 확인할 수 없어 핵심 요약 카드로 전환했습니다.'
        );
      });

    return () => {
      cancelled = true;
    };
  }, [selected?.url]);

  // Safety timeout: if an embeddable-looking iframe fails to fire onLoad in 8s, fall back cleanly.
  useEffect(() => {
    if (!selected || embedState !== 'embeddable' || iframeLoaded || viewMode === 'summary') return;
    const timer = window.setTimeout(() => {
      tryAutoAdvanceOrFallback(
        selected.url,
        '페이지 응답이 지연되어 핵심 요약 카드로 자동 전환했습니다.'
      );
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [selected?.url, embedState, iframeLoaded, viewMode]);

  if (!selected) return null;

  const showIframe =
    viewMode === 'iframe' || (viewMode === 'auto' && embedState === 'embeddable');
  const showSummary =
    viewMode === 'summary' || (viewMode === 'auto' && embedState === 'blocked');

  return (
    <section
      aria-label="미니 웹 뷰어"
      className="rounded-xl border border-[#00F0FF]/28 bg-[#060E1D]/95 overflow-hidden shadow-[0_12px_36px_rgba(0,0,0,0.45)]"
    >
      {/* Top Browser-Style Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[#00F0FF]/16 bg-[#091529]/90">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <Globe className="w-3.5 h-3.5 text-[#00F0FF] shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-slate-100 truncate">
              {selected.title}
            </p>
            <p className="text-[11px] font-mono text-slate-400 truncate">
              {selected.domain}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {embedState === 'embeddable' && (
            <button
              type="button"
              onClick={() =>
                setViewMode((prev) => (prev === 'summary' ? 'iframe' : 'summary'))
              }
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium text-slate-200 bg-[#0B1B34] border border-[#00F0FF]/20 hover:border-[#00F0FF]/50 transition-colors cursor-pointer whitespace-nowrap"
            >
              {showSummary ? (
                <>
                  <Maximize2 className="w-3 h-3" />
                  <span>미니 뷰어</span>
                </>
              ) : (
                <>
                  <FileText className="w-3 h-3" />
                  <span>요약 보기</span>
                </>
              )}
            </button>
          )}

          <a
            href={selected.url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold text-[#06101E] bg-[#00F0FF] hover:bg-cyan-300 transition-colors whitespace-nowrap"
          >
            <span>새 탭에서 열기</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      </div>

      {/* Multi-Source Tab Switcher */}
      {validSources.length > 1 && (
        <div className="flex items-center gap-1 px-2.5 py-1.5 border-b border-[#00F0FF]/10 bg-[#060D1B] overflow-x-auto">
          {validSources.slice(0, 6).map((src) => {
            const isActive = src.url === selected.url;
            return (
              <button
                key={src.url}
                type="button"
                onClick={() => onSelectUrl(src.url)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'bg-[#00F0FF]/18 text-[#00F0FF] border border-[#00F0FF]/40'
                    : 'text-slate-400 border border-transparent hover:text-slate-200 hover:bg-slate-800/60'
                }`}
              >
                {src.domain}
              </button>
            );
          })}
        </div>
      )}

      {/* Body: Checking / Embedded Iframe / Auto Summary Fallback */}
      {embedState === 'checking' && viewMode === 'auto' ? (
        <div className="h-44 flex flex-col items-center justify-center gap-2 text-xs text-slate-300">
          <Loader2 className="w-5 h-5 text-[#00F0FF] animate-spin" />
          <span>{selected.domain} 미니 뷰어 연결 확인 중...</span>
        </div>
      ) : showIframe ? (
        <div className="relative w-full h-[320px] sm:h-[380px] bg-white">
          {!iframeLoaded && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#060E1D]/92 text-xs text-slate-300 z-10">
              <Loader2 className="w-5 h-5 text-[#00F0FF] animate-spin" />
              <span>페이지 불러오는 중...</span>
            </div>
          )}
          <iframe
            key={selected.url}
            src={selected.url}
            title={selected.title}
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
            referrerPolicy="no-referrer"
            onLoad={() => setIframeLoaded(true)}
            onError={() => {
              tryAutoAdvanceOrFallback(
                selected.url,
                '이 사이트는 내부 창 표시를 허용하지 않아 요약 카드로 전환했습니다.'
              );
            }}
            className="w-full h-full border-0 bg-white"
          />
        </div>
      ) : (
        <div className="p-5 space-y-3.5 bg-gradient-to-b from-[#0A182E]/90 to-[#060E1D]/95">
          {blockReason && (
            <div className="flex items-center gap-2 text-xs text-amber-200/90">
              <ShieldAlert className="w-4 h-4 text-amber-300 shrink-0" />
              <span>{blockReason}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <h3 className="text-base font-semibold text-white leading-snug">
              {selected.title}
            </h3>
            <p className="text-xs font-mono text-[#00F0FF]/80 truncate">
              {selected.url}
            </p>
          </div>

          <p className="text-sm text-slate-200 leading-relaxed whitespace-pre-wrap">
            {selected.snippet ||
              fallbackSummary ||
              '검색 결과에서 핵심 내용을 추출했습니다. 전체 원문은 아래 버튼으로 새 탭에서 바로 확인하실 수 있습니다.'}
          </p>

          <div className="pt-1 flex flex-wrap items-center gap-2">
            <a
              href={selected.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold text-[#06101E] bg-[#00F0FF] hover:bg-cyan-300 shadow-[0_0_16px_rgba(0,240,255,0.35)] transition-colors"
            >
              <span>새 탭에서 열기</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
            {embedState === 'blocked' && (
              <button
                type="button"
                onClick={() => setViewMode('iframe')}
                className="px-3 py-2 rounded-lg text-xs font-medium text-slate-300 bg-slate-800/80 border border-slate-600/60 hover:bg-slate-700/80 transition-colors cursor-pointer"
              >
                그래도 내부에서 시도
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
