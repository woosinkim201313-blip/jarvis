import {
  Activity,
  Brain,
  Calendar,
  Globe,
  HardDrive,
  LogOut,
  Mail,
  RotateCcw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { InvestigationSource } from '../types';

interface TopBarProps {
  userEmail: string;
  isGuestMode?: boolean;
  activeServices: Record<InvestigationSource, 'idle' | 'active' | 'approval'>;
  workspaceConnected: boolean;
  isReconnecting: boolean;
  ttsEnabled: boolean;
  monitorOpen: boolean;
  monitorActiveCount: number;
  memoryCount?: number;
  onOpenMemory?: () => void;
  onReconnectWorkspace: () => void;
  onToggleMonitor: () => void;
  onToggleTts: () => void;
  onReset: () => void;
  onLogout: () => void;
}

const SERVICES: Array<{
  id: InvestigationSource;
  label: string;
  Icon: typeof Calendar;
}> = [
  { id: 'web', label: 'Web', Icon: Globe },
  { id: 'drive', label: 'Drive', Icon: HardDrive },
  { id: 'gmail', label: 'Gmail', Icon: Mail },
  { id: 'calendar', label: 'Calendar', Icon: Calendar },
];

export function TopBar({
  userEmail,
  isGuestMode = false,
  activeServices,
  workspaceConnected,
  isReconnecting,
  ttsEnabled,
  monitorOpen,
  monitorActiveCount,
  memoryCount = 0,
  onOpenMemory,
  onReconnectWorkspace,
  onToggleMonitor,
  onToggleTts,
  onReset,
  onLogout,
}: TopBarProps) {
  return (
    <header className="w-full h-14 px-4 lg:px-6 flex items-center justify-between gap-4 border-b border-[#00F0FF]/14 jarvis-glass shrink-0 z-20">
      {/* Zone 1: Brand Wordmark */}
      <span className="font-[var(--font-display)] text-base sm:text-lg font-bold tracking-[0.22em] text-white jarvis-glow-text whitespace-nowrap shrink-0">
        J.A.R.V.I.S.
      </span>

      {/* Zone 2: Live Source Indicators (glow brightly when active!) */}
      <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0" aria-label="서비스 탐색 및 연동 상태">
        {SERVICES.map(({ id, label, Icon }) => {
          const state = activeServices[id];
          const isActive = state === 'active';
          const isApproval = state === 'approval';

          const isWorkspace = id !== 'web';
          const needsReconnect = isWorkspace && !workspaceConnected;

          return (
            <div
              key={id}
              title={
                isApproval
                  ? `${label} — 승인 대기 중`
                  : isActive
                    ? `${label} — 실시간 탐색/실행 중`
                    : needsReconnect
                      ? isGuestMode
                        ? `${label} — 사용 시 Google 로그인 필요`
                        : `${label} — 사용 시 빠른 재연결 필요`
                      : `${label} — 연결됨`
              }
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs transition-all duration-200 whitespace-nowrap shrink-0 border ${
                isApproval
                  ? 'border-amber-400/75 bg-amber-400/15 text-amber-200 shadow-[0_0_18px_rgba(251,191,36,0.45)]'
                  : isActive
                    ? 'border-[#00F0FF]/85 bg-[#00F0FF]/18 text-[#00F0FF] shadow-[0_0_20px_rgba(0,240,255,0.55)]'
                    : needsReconnect
                      ? 'border-amber-400/25 bg-[#16130C]/65 text-slate-400'
                      : 'border-[#00F0FF]/16 bg-[#071122]/70 text-slate-300'
              }`}
            >
              <Icon
                className={`w-3.5 h-3.5 transition-transform duration-200 ${
                  isActive || isApproval ? 'scale-110' : ''
                }`}
              />
              <span className="hidden md:inline font-medium">{label}</span>
            </div>
          );
        })}
      </div>

      {/* Zone 3: Side Monitor Toggle, Controls & Account */}
      <div className="flex items-center gap-1.5 shrink-0">
        <span className="hidden xl:inline text-xs text-slate-400 max-w-[160px] truncate mr-1">
          {isGuestMode ? '게스트 모드' : userEmail}
        </span>

        {!workspaceConnected && (
          <button
            type="button"
            disabled={isReconnecting}
            onClick={onReconnectWorkspace}
            title={
              isGuestMode
                ? 'Google 계정을 연결해 Calendar · Gmail · Drive 사용하기'
                : '로그인 유지 중 · Google Workspace(Drive/Gmail/Calendar) 다시 연결'
            }
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-amber-400/45 bg-amber-400/12 text-amber-200 hover:bg-amber-400/20 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <span>
              {isReconnecting
                ? '이동 중...'
                : isGuestMode
                  ? 'Google 연결'
                  : '연동 갱신'}
            </span>
          </button>
        )}

        {onOpenMemory && (
          <button
            type="button"
            onClick={onOpenMemory}
            title="장기 메모리 & 사용자 프로필 보기"
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-[#00F0FF]/20 bg-[#071122]/70 text-slate-300 hover:border-[#00F0FF]/45 hover:text-[#00F0FF] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Brain className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">기억</span>
            {memoryCount > 0 && (
              <span className="font-mono tabular-nums text-[11px] text-teal-300">
                {memoryCount}
              </span>
            )}
          </button>
        )}

        <button
          type="button"
          onClick={onToggleMonitor}
          aria-pressed={monitorOpen}
          title="탐색 과정 사이드 모니터 열기/닫기"
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            monitorOpen
              ? 'border-[#00F0FF]/65 bg-[#00F0FF]/18 text-[#00F0FF]'
              : 'border-[#00F0FF]/20 bg-[#071122]/70 text-slate-300 hover:border-[#00F0FF]/45 hover:text-white'
          }`}
        >
          <Activity className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">모니터</span>
          {monitorActiveCount > 0 && (
            <span className="font-mono tabular-nums text-[11px] text-[#00F0FF]">
              {monitorActiveCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={onToggleTts}
          aria-label={ttsEnabled ? '음성 브리핑 끄기' : '음성 브리핑 켜기'}
          title={ttsEnabled ? '음성 브리핑 끄기' : '음성 브리핑 켜기'}
          className={`p-2 rounded-lg transition-colors cursor-pointer ${
            ttsEnabled
              ? 'text-[#00F0FF] bg-[#00F0FF]/10 hover:bg-[#00F0FF]/20'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
          }`}
        >
          {ttsEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
        </button>

        <button
          type="button"
          onClick={onReset}
          aria-label="타임라인 초기화"
          title="타임라인 초기화"
          className="p-2 rounded-lg text-slate-400 hover:text-[#00F0FF] hover:bg-[#00F0FF]/10 transition-colors cursor-pointer"
        >
          <RotateCcw className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={onLogout}
          aria-label={isGuestMode ? '시작 화면으로' : '로그아웃'}
          title={isGuestMode ? '시작 화면으로' : '로그아웃'}
          className="p-2 rounded-lg text-slate-400 hover:text-red-300 hover:bg-red-500/10 transition-colors cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
}
