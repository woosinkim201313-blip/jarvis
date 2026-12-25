import { ArrowRight, Calendar, HardDrive, Loader2, Mail, ShieldCheck } from 'lucide-react';
import { AudioVisualizer } from './AudioVisualizer';

interface SignedOutScreenProps {
  onSignIn: () => void;
  onEnterGuest: () => void;
  isSigningIn: boolean;
  notice: string | null;
}

export function SignedOutScreen({
  onSignIn,
  onEnterGuest,
  isSigningIn,
  notice,
}: SignedOutScreenProps) {
  return (
    <main className="jarvis-ambient min-h-screen w-full flex flex-col items-center justify-center px-6 py-12 text-slate-100">
      <div className="w-full max-w-lg jarvis-glass rounded-2xl p-8 md:p-10 text-center shadow-[0_24px_80px_rgba(0,0,0,0.65)]">
        <p className="font-[var(--font-display)] text-lg font-bold tracking-[0.26em] text-white jarvis-glow-text mb-4">
          J.A.R.V.I.S.
        </p>

        <AudioVisualizer status={isSigningIn ? 'thinking' : 'standby'} />

        <h1 className="mt-5 text-2xl font-semibold text-white tracking-tight">
          JARVIS 시작하기
        </h1>
        <p className="mt-2.5 text-sm text-slate-300 leading-relaxed">
          Google 계정을 연결하면 일정·메일·드라이브 연동까지 사용할 수 있고,
          게스트 모드로는 로그인 없이 대화·검색·음성 HUD를 바로 이용할 수 있습니다.
        </p>

        <div className="mt-6 grid grid-cols-3 gap-2.5 text-xs text-slate-300">
          <div className="flex flex-col items-center gap-1.5 py-3 px-2 rounded-xl bg-[#071122]/80 border border-[#00F0FF]/14">
            <Calendar className="w-4 h-4 text-[#00F0FF]" />
            <span>Calendar</span>
          </div>
          <div className="flex flex-col items-center gap-1.5 py-3 px-2 rounded-xl bg-[#071122]/80 border border-[#00F0FF]/14">
            <Mail className="w-4 h-4 text-[#00F0FF]" />
            <span>Gmail</span>
          </div>
          <div className="flex flex-col items-center gap-1.5 py-3 px-2 rounded-xl bg-[#071122]/80 border border-[#00F0FF]/14">
            <HardDrive className="w-4 h-4 text-[#00F0FF]" />
            <span>Drive</span>
          </div>
        </div>

        <div className="mt-4 flex items-center justify-center gap-2 text-xs text-amber-200/90">
          <ShieldCheck className="w-4 h-4 shrink-0" />
          <span>메일 발송·일정 변경/삭제·파일 저장 전 항상 승인 카드로 확인합니다.</span>
        </div>

        {notice && (
          <div className="mt-4 px-3.5 py-2.5 rounded-lg bg-red-950/40 border border-red-400/35 text-xs text-red-200 leading-relaxed">
            {notice}
          </div>
        )}

        <div className="mt-7 space-y-3">
          <button
            type="button"
            onClick={onSignIn}
            disabled={isSigningIn}
            className="w-full h-12 px-5 rounded-xl bg-white hover:bg-slate-100 text-[#1F1F1F] font-medium text-sm flex items-center justify-center gap-3 transition-colors shadow-[0_6px_24px_rgba(0,0,0,0.35)] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00F0FF]"
          >
            {isSigningIn ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin text-slate-700" />
                <span>Google 계정 연결 중...</span>
              </>
            ) : (
              <>
                <svg
                  version="1.1"
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 48 48"
                  className="w-5 h-5 shrink-0"
                  aria-hidden="true"
                >
                  <path
                    fill="#EA4335"
                    d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                  />
                  <path
                    fill="#4285F4"
                    d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                  />
                  <path
                    fill="#34A853"
                    d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                  />
                </svg>
                <span>Google 계정으로 로그인</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onEnterGuest}
            disabled={isSigningIn}
            className="w-full h-11 px-5 rounded-xl bg-[#00F0FF]/12 hover:bg-[#00F0FF]/20 border border-[#00F0FF]/40 text-[#00F0FF] font-medium text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00F0FF]"
          >
            <span>게스트 모드로 바로 시작</span>
            <ArrowRight className="w-4 h-4" />
          </button>

          <p className="text-[11px] text-slate-400">
            환경(미리보기·모바일 웹·홈 화면 앱)에 맞게 팝업 또는 현재 창 이동으로 자동 전환되며, 로그인 없이 게스트 모드로도 바로 시작할 수 있습니다.
          </p>
        </div>
      </div>
    </main>
  );
}
