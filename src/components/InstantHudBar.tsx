import { BellRing, ExternalLink, Timer, X } from 'lucide-react';
import { formatCountdown } from '../lib/instantRouter';

export interface InstantLinkBannerState {
  url: string;
  label: string;
  title: string;
  blocked: boolean;
}

interface InstantHudBarProps {
  timerRemainingSec: number | null;
  timerTotalSec: number;
  timerLabel: string;
  timerFinished: boolean;
  onCancelTimer: () => void;
  linkBanner: InstantLinkBannerState | null;
  onDismissLinkBanner: () => void;
}

export function InstantHudBar({
  timerRemainingSec,
  timerTotalSec,
  timerLabel,
  timerFinished,
  onCancelTimer,
  linkBanner,
  onDismissLinkBanner,
}: InstantHudBarProps) {
  const showTimer = timerRemainingSec !== null || timerFinished;
  if (!showTimer && !linkBanner) return null;

  const progress =
    timerTotalSec > 0 && timerRemainingSec !== null
      ? Math.max(0, Math.min(100, (timerRemainingSec / timerTotalSec) * 100))
      : 0;

  return (
    <div className="w-full max-w-[920px] mx-auto px-3 sm:px-5 pb-2 space-y-2 z-20 shrink-0">
      {/* Live Countdown Timer HUD Card */}
      {showTimer && (
        <div
          className={`rounded-xl border backdrop-blur-xl px-4 py-2.5 flex items-center justify-between gap-3 shadow-[0_12px_36px_rgba(0,0,0,0.45)] transition-colors ${
            timerFinished
              ? 'border-amber-400/75 bg-amber-950/60 text-amber-100'
              : 'border-[#00F0FF]/45 bg-[#07152B]/90 text-white'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0 flex-1">
            {timerFinished ? (
              <BellRing className="w-5 h-5 text-amber-300 animate-bounce shrink-0" />
            ) : (
              <Timer className="w-5 h-5 text-[#00F0FF] shrink-0" />
            )}
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-baseline gap-2.5">
                <span className="font-mono text-lg font-semibold tabular-nums tracking-wider">
                  {timerFinished ? '00:00' : formatCountdown(timerRemainingSec ?? 0)}
                </span>
                <span className="text-xs text-slate-300 truncate">
                  {timerFinished ? `${timerLabel} 타이머 종료!` : `${timerLabel} 타이머`}
                </span>
              </div>
              {!timerFinished && (
                <div className="w-full h-1 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-[#00F0FF] transition-all duration-1000 ease-linear"
                    style={{ width: `${progress}%` }}
                  />
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onCancelTimer}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium border cursor-pointer shrink-0 ${
              timerFinished
                ? 'border-amber-300/60 bg-amber-400/20 text-amber-100 hover:bg-amber-400/30'
                : 'border-slate-600/70 bg-slate-800/70 text-slate-300 hover:text-white'
            }`}
          >
            {timerFinished ? '확인' : '취소'}
          </button>
        </div>
      )}

      {/* Prominent Quick-Open Fallback Banner (always visible after instant launch or 429 fallback) */}
      {linkBanner && (
        <div className="rounded-xl border border-[#00F0FF]/45 bg-[#07152B]/92 backdrop-blur-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5 shadow-[0_12px_36px_rgba(0,0,0,0.45)]">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-white truncate">{linkBanner.title}</p>
            <p className="text-[11px] text-slate-400 truncate">
              {linkBanner.blocked
                ? '브라우저 팝업이 차단되었습니다. 아래 버튼으로 바로 열어주세요.'
                : '새 탭으로 자동 이동을 시도했습니다. 창이 안 열렸다면 아래 버튼을 눌러주세요.'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <a
              href={linkBanner.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#00F0FF] hover:bg-cyan-300 text-[#06101E] text-xs font-semibold transition-colors shadow-[0_0_20px_rgba(0,240,255,0.3)]"
            >
              <span>{linkBanner.label}</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
            <button
              type="button"
              onClick={onDismissLinkBanner}
              aria-label="안내 닫기"
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/70 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
