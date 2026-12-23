import { useRef } from 'react';
import { Mic, MicOff, Radio, Send, Square, X } from 'lucide-react';
import type { AssistantStatus } from '../types';

interface CommandBarProps {
  status: AssistantStatus;
  inputValue: string;
  interimTranscript: string;
  capturedCommand: string;
  wakeModeEnabled: boolean;
  wakePromptBanner: string | null;
  isListening: boolean;
  isBusy: boolean;
  speechSupported: boolean;
  speechNotice: string | null;
  onInputChange: (v: string) => void;
  onSubmit: (overridePrompt?: string) => void;
  onStop: () => void;
  onToggleListening: () => void;
  onToggleWakeMode: () => void;
  onTriggerWakeTest: () => void;
  onCancelAwakened: () => void;
}

export function CommandBar({
  status,
  inputValue,
  interimTranscript,
  capturedCommand,
  wakeModeEnabled,
  wakePromptBanner,
  isListening,
  isBusy,
  speechSupported,
  speechNotice,
  onInputChange,
  onSubmit,
  onStop,
  onToggleListening,
  onToggleWakeMode,
  onTriggerWakeTest,
  onCancelAwakened,
}: CommandBarProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (!isBusy && inputValue.trim()) {
        onSubmit();
      }
    }
  };

  return (
    <footer className="w-full px-4 lg:px-6 py-3.5 border-t border-[#00F0FF]/14 jarvis-glass shrink-0 z-20">
      <div className="max-w-4xl mx-auto space-y-2.5">
        {/* Wake feedback banner */}
        {status === 'awakened' && (
          <div className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-[#00F0FF]/12 border border-[#00F0FF]/55 shadow-[0_0_18px_rgba(0,240,255,0.2)] text-xs text-cyan-50">
            <div className="min-w-0">
              <span className="font-semibold text-[#00F0FF]">{wakePromptBanner || '네, 말씀하세요'}</span>
              <span className="mx-2 text-[#00F0FF]/40" aria-hidden="true">·</span>
              <span className="text-cyan-100/90">
                {capturedCommand ? `캡처됨: ${capturedCommand}` : '명령을 말씀하거나 아래에 입력해 주세요'}
              </span>
            </div>
            <button
              type="button"
              onClick={onCancelAwakened}
              aria-label="호출 취소"
              className="p-1 rounded-md text-cyan-200 hover:text-white cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Notice or live transcript */}
        {speechNotice ? (
          <div className="px-3.5 py-2 rounded-lg bg-amber-950/35 border border-amber-400/35 text-xs text-amber-200">
            {speechNotice}
          </div>
        ) : interimTranscript && status !== 'awakened' ? (
          <div className="px-3.5 py-1.5 rounded-lg bg-[#081529]/90 border border-[#00F0FF]/20 text-xs text-cyan-200/90 truncate">
            {status === 'standby' ? `대기 인식: "${interimTranscript}"` : `인식 중: "${interimTranscript}"`}
          </div>
        ) : null}

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5">
          {/* Manual Mic (always active for instant Barge-In) */}
          <button
            type="button"
            onClick={onToggleListening}
            title={
              !speechSupported
                ? '이 브라우저는 음성 인식을 지원하지 않습니다'
                : isListening
                  ? '음성 입력 중지'
                  : isBusy || status === 'speaking'
                    ? '말 끊고 새로 질문하기'
                    : '음성 입력 시작'
            }
            aria-label={isListening ? '음성 입력 중지' : '음성 입력 시작'}
            className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 transition-all cursor-pointer ${
              isListening
                ? 'bg-emerald-400 text-[#06101E] shadow-[0_0_20px_rgba(52,211,153,0.65)]'
                : 'bg-[#0B1830] text-[#00F0FF] border border-[#00F0FF]/35 hover:border-[#00F0FF]/70'
            }`}
          >
            {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>

          {/* Wake Word Standby Toggle */}
          <div className="flex items-center gap-2 px-3 h-11 rounded-xl bg-[#071122]/85 border border-[#00F0FF]/18 shrink-0">
            <button
              type="button"
              role="switch"
              aria-checked={wakeModeEnabled}
              aria-label="자비스 호출어 대기 토글"
              onClick={onToggleWakeMode}
              className={`relative w-9 h-5 rounded-full transition-colors shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00F0FF] ${
                wakeModeEnabled ? 'bg-[#00F0FF]' : 'bg-slate-700'
              }`}
            >
              <span
                className={`block w-3.5 h-3.5 rounded-full bg-[#06101E] transition-transform duration-150 ${
                  wakeModeEnabled ? 'translate-x-[19px]' : 'translate-x-[3px]'
                }`}
              />
            </button>
            <span className="text-xs font-medium text-slate-200 whitespace-nowrap">
              호출 대기
            </span>
          </div>

          {/* Wake Test Fallback Button */}
          <button
            type="button"
            onClick={() => {
              onTriggerWakeTest();
              window.setTimeout(() => inputRef.current?.focus(), 60);
            }}
            disabled={isBusy}
            title="자비스 호출 테스트"
            className="h-11 px-3 rounded-xl flex items-center gap-1.5 text-xs font-medium text-[#00F0FF] bg-[#00F0FF]/10 border border-[#00F0FF]/30 hover:bg-[#00F0FF]/20 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45"
          >
            <Radio className="w-3.5 h-3.5" />
            <span className="hidden md:inline">자비스 부르기</span>
          </button>

          {/* Text Input */}
          <input
            ref={inputRef}
            type="text"
            value={inputValue}
            onChange={(e) => onInputChange(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              status === 'awakened'
                ? '명령을 말씀하시거나 바로 입력하세요...'
                : 'JARVIS에게 무엇이든 물어보세요 (예: 오늘 서울 날씨, 강남 맛집, 이번 주 일정)'
            }
            className={`flex-1 min-w-[180px] h-11 px-4 rounded-xl text-sm bg-[#091427]/90 border text-slate-100 placeholder:text-slate-500 focus:outline-none transition-colors ${
              status === 'awakened'
                ? 'border-[#00F0FF]/70 shadow-[0_0_16px_rgba(0,240,255,0.18)]'
                : 'border-[#00F0FF]/20 focus:border-[#00F0FF]/65'
            }`}
          />

          {/* Submit / Stop */}
          {isBusy ? (
            <button
              type="button"
              onClick={onStop}
              aria-label="실행 중지"
              className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0 bg-red-500/20 border border-red-400/50 text-red-200 hover:bg-red-500/30 cursor-pointer"
            >
              <Square className="w-4 h-4 fill-current" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onSubmit()}
              disabled={!inputValue.trim()}
              aria-label="명령 실행"
              className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0 jarvis-btn-primary text-[#00F0FF] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Send className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    </footer>
  );
}
