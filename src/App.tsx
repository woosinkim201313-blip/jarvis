import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { History, Loader2 } from 'lucide-react';
import { AudioVisualizer } from './components/AudioVisualizer';
import { CommandBar } from './components/CommandBar';
import { ExecutionOverlay } from './components/ExecutionOverlay';
import { GeminiSplitView } from './components/GeminiSplitView';
import { HistoryDrawer } from './components/HistoryDrawer';
import { InstantHudBar, type InstantLinkBannerState } from './components/InstantHudBar';
import { InvestigationSideMonitor } from './components/InvestigationSideMonitor';
import { MemoryDrawer } from './components/MemoryDrawer';
import { SignedOutScreen } from './components/SignedOutScreen';
import { TopBar } from './components/TopBar';
import {
  buildProactiveActions,
  decomposeSearchQueries,
  loadRunHistory,
  saveRunHistory,
  verifyExecutionRun,
} from './lib/assistantUtils';
import {
  clearAccessToken,
  formatAuthError,
  googleSignIn,
  initAuth,
  logout,
  refreshWorkspaceToken,
} from './lib/firebaseAuth';
import {
  createCalendarEvent,
  deleteCalendarEvent,
  listCalendarEvents,
  listCalendarEventsWithMeta,
  listDriveFiles,
  listGmailMessagesWithMeta,
  saveDriveFile,
  sendGmailMessage,
  WorkspaceApiError,
} from './lib/workspaceApi';
import { executeAgentToolLocally, shouldUseAlexaAgent } from './lib/agentExecutor';
import {
  parseInstantCommand,
  playTimerBeep,
  tryOpenExternalUrl,
} from './lib/instantRouter';
import { fetchOpenMeteoWeather, isWeatherQuestion } from './lib/weatherClient';
import {
  applyMemoryOperation,
  formatMemoriesForPrompt,
  loadUserMemories,
  saveUserMemories,
  type MemoryCategory,
  type MemoryEntry,
} from './lib/memoryStore';
import {
  createInitialSourceMonitors,
  type AgentToolCallRecord,
  type AssistantStatus,
  type ChatSearchResult,
  type ChatTurn,
  type EvidenceItem,
  type ExecutionPlan,
  type ExecutionRun,
  type InvestigationEvent,
  type InvestigationSource,
  type PlannedStep,
  type ProactiveAction,
  type SearchTrack,
  type SourceMonitorEntry,
  type TimelineStep,
} from './types';

const WAKE_WORD_REGEX =
  /(?:^|[\s,.!?~])(자\s*비\s*스|자비쓰|자비수|자빌스|자피스|쟈비스|차비스|제이비스|j\.?\s*a\.?\s*r\.?\s*v\.?\s*i\.?\s*s\.?)(?:야|아|님|씨|가|는|에게|한테)?[\s,.:!?~]*(.*)/i;

const AUTO_DISMISS_SECONDS = 10;

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

function nowTimeLabel(): string {
  return new Date().toLocaleTimeString('ko-KR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

const CHAT_HISTORY_STORAGE_KEY = 'jarvis_chat_history_v1';

const EXPLICIT_ACTION_REGEX =
  /(일정|캘린더|약속|회의|미팅|스케줄|시간표|예약|메일|이메일|gmail|편지|답장|발송|받은편지함|파일|드라이브|drive|문서|저장|폴더|pdf|시트|알람|타이머|앱\s*열|와이파이|블루투스|밝기|볼륨|방해금지|전화\s*걸|단축어|루틴)/i;

function isExplicitWorkspaceOrDeviceIntent(text: string): boolean {
  return EXPLICIT_ACTION_REGEX.test(text);
}

function loadChatHistory(): ChatTurn[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CHAT_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (t): t is ChatTurn =>
          Boolean(t && typeof t === 'object' && typeof t.id === 'string' && typeof t.text === 'string')
      )
      .slice(-24)
      .map((t) => ({ ...t, isStreaming: false }));
  } catch {
    return [];
  }
}

function saveChatHistory(turns: ChatTurn[]): void {
  if (typeof window === 'undefined') return;
  try {
    const trimmed = turns
      .filter((t) => !t.isStreaming && t.text.trim().length > 0)
      .slice(-24);
    window.localStorage.setItem(CHAT_HISTORY_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore quota errors
  }
}

const GUEST_MODE_STORAGE_KEY = 'jarvis_guest_mode_v1';

function loadGuestMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(GUEST_MODE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export default function App() {
  // Auth state
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [isGuestMode, setIsGuestMode] = useState<boolean>(() => loadGuestMode());
  const [user, setUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  // Core & execution state
  const [status, setStatus] = useState<AssistantStatus>('idle');
  const [runs, setRuns] = useState<ExecutionRun[]>(() => loadRunHistory());
  const [chatTurns, setChatTurns] = useState<ChatTurn[]>(() => loadChatHistory());
  const [selectedTurnId, setSelectedTurnId] = useState<string | null>(null);
  const [chatViewOpen, setChatViewOpen] = useState<boolean>(false);
  const [isExecuting, setIsExecuting] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [memories, setMemories] = useState<MemoryEntry[]>(() => loadUserMemories());
  const memoriesRef = useRef<MemoryEntry[]>(memories);
  memoriesRef.current = memories;

  // Instant router HUD timer & quick-open link banner
  const [timerRemainingSec, setTimerRemainingSec] = useState<number | null>(null);
  const [timerTotalSec, setTimerTotalSec] = useState(0);
  const [timerLabel, setTimerLabel] = useState('');
  const [timerFinished, setTimerFinished] = useState(false);
  const [linkBanner, setLinkBanner] = useState<InstantLinkBannerState | null>(null);

  // Voice & input state
  const [inputValue, setInputValue] = useState('');
  const [interimTranscript, setInterimTranscript] = useState('');
  const [capturedCommand, setCapturedCommand] = useState('');
  const [wakeModeEnabled, setWakeModeEnabled] = useState(false);
  const [wakePromptBanner, setWakePromptBanner] = useState<string | null>(null);
  const [isListening, setIsListening] = useState(false);
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [speechNotice, setSpeechNotice] = useState<string | null>(null);

  // Echo Show ambient clock & pop-up overlay state
  const [clockNow, setClockNow] = useState(() => new Date());
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [isClosingOverlay, setIsClosingOverlay] = useState(false);
  const [isPinned, setIsPinned] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [autoDismissLeft, setAutoDismissLeft] = useState<number | null>(null);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [monitorOpen, setMonitorOpen] = useState(false);
  const [deviceWebhookUrl, setDeviceWebhookUrl] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    try {
      return window.localStorage.getItem('jarvis_automation_webhook') || '';
    } catch {
      return '';
    }
  });

  const handleDeviceWebhookUrlChange = useCallback((url: string) => {
    setDeviceWebhookUrl(url);
    try {
      const trimmed = url.trim();
      if (trimmed) {
        window.localStorage.setItem('jarvis_automation_webhook', trimmed);
      } else {
        window.localStorage.removeItem('jarvis_automation_webhook');
      }
    } catch {
      // ignore storage quota/sandbox issues
    }
  }, []);

  const overlayCloseTimerRef = useRef<number | null>(null);
  const simTimersRef = useRef<number[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const approvalResolverRef = useRef<((approved: boolean) => void) | null>(null);

  const manualRecognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const wakeRecognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const wakeRestartTimerRef = useRef<number | null>(null);
  const wakeIdleTimeoutRef = useRef<number | null>(null);
  const wakeDispatchTimerRef = useRef<number | null>(null);
  const wakeCooldownUntilRef = useRef<number>(0);
  const wakeRestartAttemptsRef = useRef<number>(0);
  const wakeStartedAtRef = useRef<number>(0);
  const wakeActiveRef = useRef<boolean>(false);
  const wakeProcessedSignatureRef = useRef<string>('');
  const capturedCommandRef = useRef<string>('');
  const wakeModeEnabledRef = useRef<boolean>(false);
  const isExecutingRef = useRef<boolean>(false);
  const isListeningRef = useRef<boolean>(false);
  const isSpeakingRef = useRef<boolean>(false);
  const speakingStartedAtRef = useRef<number>(0);
  const speakingGuardTimerRef = useRef<number | null>(null);
  const ignoreWakeUntilRef = useRef<number>(0);
  const startWakeListenerRef = useRef<() => void>(() => {});
  const executeCommandRef = useRef<(prompt?: string) => Promise<void>>(async () => {});
  const accessTokenRef = useRef<string | null>(null);
  const isGuestModeRef = useRef<boolean>(isGuestMode);
  const runsRef = useRef<ExecutionRun[]>(runs);
  const chatTurnsRef = useRef<ChatTurn[]>(chatTurns);
  const sendDirectGeminiRef = useRef<(prompt?: string) => Promise<void>>(async () => {});

  wakeModeEnabledRef.current = wakeModeEnabled;
  isExecutingRef.current = isExecuting;
  isListeningRef.current = isListening;
  accessTokenRef.current = accessToken;
  isGuestModeRef.current = isGuestMode;
  runsRef.current = runs;
  chatTurnsRef.current = chatTurns;

  const speechSupported = Boolean(getSpeechRecognitionCtor());

  // Initialize Firebase Auth (redirect result + persistent local session / guest mode)
  useEffect(() => {
    const unsub = initAuth(
      (signedInUser, token) => {
        try {
          window.localStorage.removeItem(GUEST_MODE_STORAGE_KEY);
        } catch {
          // ignore storage errors
        }
        isGuestModeRef.current = false;
        setIsGuestMode(false);
        setUser(signedInUser);
        if (token) {
          accessTokenRef.current = token;
          setAccessToken(token);
        }
        setAuthNotice(null);
        setNeedsAuth(false);
        setIsCheckingAuth(false);
      },
      () => {
        setUser(null);
        accessTokenRef.current = null;
        setAccessToken(null);
        setNeedsAuth(!isGuestModeRef.current);
        setIsCheckingAuth(false);
      },
      (errMessage) => {
        setAuthNotice(errMessage);
        setIsLoggingIn(false);
      }
    );
    return unsub;
  }, []);

  // Ambient live clock
  useEffect(() => {
    const id = window.setInterval(() => setClockNow(new Date()), 15000);
    return () => window.clearInterval(id);
  }, []);

  // Persist last 20 completed runs to localStorage (no OAuth tokens ever stored)
  useEffect(() => {
    saveRunHistory(runs);
  }, [runs]);

  useEffect(() => {
    saveChatHistory(chatTurns);
  }, [chatTurns]);

  const openOverlay = useCallback(() => {
    if (overlayCloseTimerRef.current !== null) {
      window.clearTimeout(overlayCloseTimerRef.current);
      overlayCloseTimerRef.current = null;
    }
    setIsClosingOverlay(false);
    setAutoDismissLeft(null);
    setOverlayOpen(true);
  }, []);

  const closeOverlaySmooth = useCallback(() => {
    if (overlayCloseTimerRef.current !== null) {
      window.clearTimeout(overlayCloseTimerRef.current);
    }
    setAutoDismissLeft(null);
    setIsClosingOverlay(true);
    overlayCloseTimerRef.current = window.setTimeout(() => {
      overlayCloseTimerRef.current = null;
      setOverlayOpen(false);
      setIsClosingOverlay(false);
      setIsPinned(false);
      setShowDetails(false);
      if (!isExecutingRef.current && !isListeningRef.current && !wakeActiveRef.current) {
        setStatus(wakeModeEnabledRef.current ? 'standby' : 'idle');
      }
    }, 260);
  }, []);

  // Auto-dismiss countdown (10s after run finishes when unpinned & compact)
  useEffect(() => {
    const canAutoDismiss =
      overlayOpen &&
      !isClosingOverlay &&
      !isPinned &&
      !showDetails &&
      !isExecuting &&
      (status === 'completed' || status === 'error');

    if (!canAutoDismiss) {
      setAutoDismissLeft(null);
      return;
    }

    setAutoDismissLeft(AUTO_DISMISS_SECONDS);
    const interval = window.setInterval(() => {
      setAutoDismissLeft((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          window.clearInterval(interval);
          closeOverlaySmooth();
          return null;
        }
        return prev - 1;
      });
    }, 1000);

    return () => window.clearInterval(interval);
  }, [overlayOpen, isClosingOverlay, isPinned, showDetails, isExecuting, status, closeOverlaySmooth]);

  const activeRun = useMemo(
    () => runs.find((r) => r.id === activeRunId) || runs[runs.length - 1] || null,
    [runs, activeRunId]
  );

  // Compute live glowing states for Web / Drive / Gmail / Calendar icons in TopBar
  const activeServices = useMemo(() => {
    const map: Record<InvestigationSource, 'idle' | 'active' | 'approval'> = {
      web: 'idle',
      drive: 'idle',
      gmail: 'idle',
      calendar: 'idle',
    };
    const latestRun = activeRun;
    if (!latestRun) return map;

    for (const src of ['web', 'drive', 'gmail', 'calendar'] as InvestigationSource[]) {
      if (latestRun.sourceMonitors[src]?.status === 'scanning') {
        map[src] = 'active';
      }
    }

    for (const step of latestRun.steps) {
      if (step.service === 'system' || step.service === 'device') continue;
      if (step.status === 'awaiting_approval') {
        map[step.service] = 'approval';
      } else if (step.status === 'running') {
        map[step.service] = 'active';
      }
    }
    return map;
  }, [activeRun]);

  const monitorActiveCount = useMemo(() => {
    if (!activeRun) return 0;
    return (['web', 'drive', 'gmail', 'calendar'] as InvestigationSource[]).filter(
      (s) => activeRun.sourceMonitors[s]?.status === 'scanning'
    ).length;
  }, [activeRun]);

  const clearWakeTimers = useCallback(() => {
    if (wakeRestartTimerRef.current !== null) {
      window.clearTimeout(wakeRestartTimerRef.current);
      wakeRestartTimerRef.current = null;
    }
    if (wakeIdleTimeoutRef.current !== null) {
      window.clearTimeout(wakeIdleTimeoutRef.current);
      wakeIdleTimeoutRef.current = null;
    }
    if (wakeDispatchTimerRef.current !== null) {
      window.clearTimeout(wakeDispatchTimerRef.current);
      wakeDispatchTimerRef.current = null;
    }
  }, []);

  const stopWakeListener = useCallback(() => {
    if (wakeRestartTimerRef.current !== null) {
      window.clearTimeout(wakeRestartTimerRef.current);
      wakeRestartTimerRef.current = null;
    }
    if (wakeRecognitionRef.current) {
      const rec = wakeRecognitionRef.current;
      wakeRecognitionRef.current = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.abort();
      } catch {
        // ignore
      }
    }
  }, []);

  const stopSpeaking = useCallback(() => {
    if (speakingGuardTimerRef.current !== null) {
      window.clearTimeout(speakingGuardTimerRef.current);
      speakingGuardTimerRef.current = null;
    }
    isSpeakingRef.current = false;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }, []);

  const speakText = useCallback(
    (text: string, opts?: { preserveStatus?: boolean; onFinished?: () => void }) => {
      if (!ttsEnabled || !text.trim() || typeof window === 'undefined' || !('speechSynthesis' in window)) {
        opts?.onFinished?.();
        return;
      }
      try {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = 'ko-KR';
        utterance.rate = 1.06;
        utterance.pitch = 0.96;

        const koVoice = window.speechSynthesis
          .getVoices()
          .find((v) => v.lang.toLowerCase().startsWith('ko'));
        if (koVoice) utterance.voice = koVoice;

        if (speakingGuardTimerRef.current !== null) {
          window.clearTimeout(speakingGuardTimerRef.current);
        }
        isSpeakingRef.current = true;
        speakingStartedAtRef.current = Date.now();
        ignoreWakeUntilRef.current = Date.now() + 650;

        utterance.onstart = () => {
          isSpeakingRef.current = true;
          speakingStartedAtRef.current = Date.now();
          ignoreWakeUntilRef.current = Date.now() + 650;
          if (!opts?.preserveStatus) {
            setStatus((prev) =>
              prev === 'executing' || prev === 'thinking' || prev === 'awaiting_approval' || prev === 'awakened'
                ? prev
                : 'speaking'
            );
          }
        };

        const finish = () => {
          if (speakingGuardTimerRef.current !== null) {
            window.clearTimeout(speakingGuardTimerRef.current);
            speakingGuardTimerRef.current = null;
          }
          isSpeakingRef.current = false;
          ignoreWakeUntilRef.current = Date.now() + 450;
          if (!opts?.preserveStatus) {
            setStatus((prev) => {
              if (prev !== 'speaking') return prev;
              return wakeModeEnabledRef.current ? 'standby' : 'idle';
            });
          }
          opts?.onFinished?.();
        };
        utterance.onend = finish;
        utterance.onerror = finish;
        speakingGuardTimerRef.current = window.setTimeout(
          finish,
          Math.min(10000, Math.max(2200, text.length * 140))
        );

        window.speechSynthesis.speak(utterance);
      } catch {
        isSpeakingRef.current = false;
        opts?.onFinished?.();
      }
    },
    [ttsEnabled]
  );

  // Instant HUD countdown timer tick + Web Audio chime on completion
  useEffect(() => {
    if (timerRemainingSec === null || timerFinished) return;
    if (timerRemainingSec <= 0) {
      setTimerFinished(true);
      setTimerRemainingSec(0);
      playTimerBeep();
      speakText(`${timerLabel || ''} 타이머가 종료되었습니다.`.trim());
      return;
    }
    const id = window.setTimeout(() => {
      setTimerRemainingSec((prev) => (prev === null ? null : Math.max(0, prev - 1)));
    }, 1000);
    return () => window.clearTimeout(id);
  }, [timerRemainingSec, timerFinished, timerLabel, speakText]);

  const returnToRestStatus = useCallback(() => {
    wakeActiveRef.current = false;
    capturedCommandRef.current = '';
    setCapturedCommand('');
    setWakePromptBanner(null);

    if (wakeModeEnabledRef.current && !isExecutingRef.current && !isListeningRef.current) {
      setStatus('standby');
      if (!wakeRecognitionRef.current) {
        startWakeListenerRef.current();
      }
    } else if (!isExecutingRef.current && !isListeningRef.current) {
      setStatus('idle');
    }
  }, []);

  const scheduleCommandDispatch = useCallback(
    (cmdText: string, delayMs = 1300) => {
      const cleaned = cmdText.trim();
      if (!cleaned) return;
      capturedCommandRef.current = cleaned;
      setCapturedCommand(cleaned);
      setInputValue(cleaned);

      if (wakeIdleTimeoutRef.current !== null) {
        window.clearTimeout(wakeIdleTimeoutRef.current);
        wakeIdleTimeoutRef.current = null;
      }
      if (wakeDispatchTimerRef.current !== null) {
        window.clearTimeout(wakeDispatchTimerRef.current);
      }

      wakeDispatchTimerRef.current = window.setTimeout(() => {
        wakeDispatchTimerRef.current = null;
        const finalCmd = capturedCommandRef.current.trim();
        capturedCommandRef.current = '';
        setCapturedCommand('');
        wakeActiveRef.current = false;
        setWakePromptBanner(null);
        if (finalCmd && !isExecutingRef.current) {
          void executeCommandRef.current(finalCmd);
        } else {
          returnToRestStatus();
        }
      }, delayMs);
    },
    [returnToRestStatus]
  );

  const triggerWakeActivation = useCallback(
    (initialCommand = '', fromTestButton = false) => {
      if (isExecutingRef.current) return;
      const now = Date.now();
      if (!fromTestButton && now < wakeCooldownUntilRef.current) return;
      wakeCooldownUntilRef.current = now + 1400;

      wakeActiveRef.current = true;
      setStatus('awakened');
      setSpeechNotice(null);
      setActiveRunId(null);
      setShowDetails(false);
      setIsPinned(false);
      setOverlayOpen(false);
      setChatViewOpen(true);

      const cleanedInit = initialCommand.trim();
      if (cleanedInit) {
        setWakePromptBanner('호출 감지 · 질문 수신 중');
        scheduleCommandDispatch(cleanedInit, 950);
        return;
      }

      setWakePromptBanner('네, 말씀하세요');
      capturedCommandRef.current = '';
      setCapturedCommand('');
      speakText('네, 말씀하세요', { preserveStatus: true });

      if (fromTestButton && speechSupported && !wakeRecognitionRef.current && !isListeningRef.current) {
        startWakeListenerRef.current();
      }

      if (wakeIdleTimeoutRef.current !== null) {
        window.clearTimeout(wakeIdleTimeoutRef.current);
      }
      wakeIdleTimeoutRef.current = window.setTimeout(() => {
        wakeIdleTimeoutRef.current = null;
        if (wakeActiveRef.current && !capturedCommandRef.current.trim()) {
          closeOverlaySmooth();
          returnToRestStatus();
        }
      }, 8000);
    },
    [closeOverlaySmooth, openOverlay, returnToRestStatus, scheduleCommandDispatch, speakText, speechSupported]
  );

  const startWakeListener = useCallback(() => {
    const SpeechRecognitionCtor = getSpeechRecognitionCtor();
    if (!SpeechRecognitionCtor) {
      setSpeechNotice('현재 브라우저는 상시 음성 인식을 지원하지 않습니다. "자비스 부르기" 또는 텍스트 입력을 이용해 주세요.');
      setWakeModeEnabled(false);
      wakeModeEnabledRef.current = false;
      return;
    }

    if (isExecutingRef.current || isListeningRef.current || wakeRecognitionRef.current) return;

    const recognition = new SpeechRecognitionCtor();
    recognition.lang = 'ko-KR';
    recognition.continuous = true;
    recognition.interimResults = true;
    wakeRecognitionRef.current = recognition;
    wakeStartedAtRef.current = Date.now();
    wakeProcessedSignatureRef.current = '';

    recognition.onresult = (event: SpeechRecognitionEventLike) => {
      if (isExecutingRef.current || isListeningRef.current) return;

      const startIdx = Math.max(0, event.resultIndex - 2);
      let rolling = '';
      let isFinal = false;
      for (let i = startIdx; i < event.results.length; i++) {
        rolling += ` ${event.results[i][0].transcript}`;
        if (i >= event.resultIndex && event.results[i].isFinal) isFinal = true;
      }
      const transcript = rolling.replace(/\s+/g, ' ').trim();
      if (!transcript) return;

      // Real-time Barge-In: allow interrupting TTS with stop words or a new "자비스 ..." command
      const STOP_BARGE_REGEX = /(?:^|[\s,.!?])(멈춰|그만|스톱|중지|조용|취소|stop)(?:$|[\s,.!?])/i;
      if (isSpeakingRef.current) {
        if (Date.now() < ignoreWakeUntilRef.current) return;
        if (STOP_BARGE_REGEX.test(transcript)) {
          stopSpeaking();
          wakeCooldownUntilRef.current = Date.now() + 900;
          setInterimTranscript('');
          setWakePromptBanner('브리핑을 중단했습니다');
          returnToRestStatus();
          return;
        }
        const bargeMatch = transcript.match(WAKE_WORD_REGEX);
        if (bargeMatch) {
          stopSpeaking();
          setInterimTranscript('');
          triggerWakeActivation((bargeMatch[2] || '').trim(), false);
        }
        return;
      }

      if (Date.now() < ignoreWakeUntilRef.current) return;

      if (wakeActiveRef.current) {
        let latest = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          latest += ` ${event.results[i][0].transcript}`;
        }
        const cleaned = latest.replace(/\s+/g, ' ').trim();
        const m = cleaned.match(WAKE_WORD_REGEX);
        const cmd = m ? m[2].trim() : cleaned;
        if (cmd && !/^네[,.]?\s*말씀하세요[.!]?$/.test(cmd)) {
          setInterimTranscript(cmd);
          scheduleCommandDispatch(cmd, isFinal ? 1000 : 1650);
        }
        return;
      }

      setInterimTranscript(transcript.slice(-38));
      const match = transcript.match(WAKE_WORD_REGEX);
      if (match) {
        const sig = `${event.resultIndex}:${transcript}`;
        if (sig === wakeProcessedSignatureRef.current) return;
        wakeProcessedSignatureRef.current = sig;
        setInterimTranscript('');
        triggerWakeActivation((match[2] || '').trim(), false);
      }
    };

    recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setSpeechNotice('마이크 권한이 허용되지 않았습니다. 권한을 허용하거나 "자비스 부르기" 버튼을 이용해 주세요.');
        setWakeModeEnabled(false);
        wakeModeEnabledRef.current = false;
        setInterimTranscript('');
        stopWakeListener();
        if (!isExecutingRef.current) setStatus('idle');
        return;
      }
      if (event.error === 'audio-capture') {
        setSpeechNotice('마이크 장치를 찾을 수 없습니다.');
        setWakeModeEnabled(false);
        wakeModeEnabledRef.current = false;
        setInterimTranscript('');
        stopWakeListener();
        if (!isExecutingRef.current) setStatus('idle');
      }
    };

    recognition.onend = () => {
      const ranMs = Date.now() - wakeStartedAtRef.current;
      wakeRecognitionRef.current = null;
      if (ranMs > 4000) wakeRestartAttemptsRef.current = 0;

      if (
        (!wakeModeEnabledRef.current && !wakeActiveRef.current) ||
        isExecutingRef.current ||
        isListeningRef.current
      ) {
        return;
      }

      if (wakeRestartAttemptsRef.current >= 8) {
        setSpeechNotice('브라우저 제한으로 상시 대기가 중단되었습니다. 스위치를 다시 켜 주세요.');
        setWakeModeEnabled(false);
        wakeModeEnabledRef.current = false;
        setInterimTranscript('');
        setStatus('idle');
        return;
      }

      wakeRestartAttemptsRef.current += 1;
      const delay = Math.min(2000, 350 + wakeRestartAttemptsRef.current * 220);
      if (wakeRestartTimerRef.current !== null) window.clearTimeout(wakeRestartTimerRef.current);
      wakeRestartTimerRef.current = window.setTimeout(() => {
        wakeRestartTimerRef.current = null;
        if (
          (wakeModeEnabledRef.current || wakeActiveRef.current) &&
          !isExecutingRef.current &&
          !isListeningRef.current
        ) {
          startWakeListenerRef.current();
        }
      }, delay);
    };

    try {
      recognition.start();
    } catch (err) {
      wakeRecognitionRef.current = null;
      const msg = err instanceof Error ? err.message : '';
      if (!/already started/i.test(msg)) {
        setSpeechNotice('음성 인식을 시작하지 못했습니다. 마이크 권한을 확인해 주세요.');
      }
    }
  }, [scheduleCommandDispatch, stopWakeListener, triggerWakeActivation]);

  startWakeListenerRef.current = startWakeListener;

  const handleToggleWakeMode = useCallback(() => {
    setSpeechNotice(null);
    if (wakeModeEnabledRef.current) {
      wakeModeEnabledRef.current = false;
      setWakeModeEnabled(false);
      wakeActiveRef.current = false;
      clearWakeTimers();
      stopWakeListener();
      setInterimTranscript('');
      setCapturedCommand('');
      setWakePromptBanner(null);
      if (!isExecutingRef.current && !isListeningRef.current) setStatus('idle');
      return;
    }

    if (!getSpeechRecognitionCtor()) {
      setSpeechNotice('이 브라우저는 상시 음성 인식을 지원하지 않습니다. 텍스트 입력을 이용해 주세요.');
      return;
    }

    wakeRestartAttemptsRef.current = 0;
    wakeModeEnabledRef.current = true;
    setWakeModeEnabled(true);
    if (!isExecutingRef.current && !isListeningRef.current) {
      setStatus('standby');
      startWakeListener();
    }
  }, [clearWakeTimers, startWakeListener, stopWakeListener]);

  const clearSimTimers = useCallback(() => {
    for (const t of simTimersRef.current) {
      window.clearTimeout(t);
    }
    simTimersRef.current = [];
  }, []);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      if (overlayCloseTimerRef.current !== null) {
        window.clearTimeout(overlayCloseTimerRef.current);
      }
      clearSimTimers();
      abortRef.current?.abort();
      approvalResolverRef.current?.(false);
      manualRecognitionRef.current?.abort();
      clearWakeTimers();
      stopWakeListener();
      stopSpeaking();
    };
  }, [clearSimTimers, clearWakeTimers, stopSpeaking, stopWakeListener]);

  const handleLogin = useCallback(async () => {
    setIsLoggingIn(true);
    setAuthNotice(null);
    try {
      const outcome = await googleSignIn();
      if (!outcome.redirected) {
        try {
          window.localStorage.removeItem(GUEST_MODE_STORAGE_KEY);
        } catch {
          // ignore storage errors
        }
        isGuestModeRef.current = false;
        setIsGuestMode(false);
        setUser(outcome.user);
        if (outcome.accessToken) {
          accessTokenRef.current = outcome.accessToken;
          setAccessToken(outcome.accessToken);
        }
        setNeedsAuth(false);
        setIsLoggingIn(false);
      }
      // If redirected, browser navigates away to Google; result is handled in initAuth on return.
    } catch (err) {
      setAuthNotice(formatAuthError(err));
      setIsLoggingIn(false);
    }
  }, []);

  const handleEnterGuestMode = useCallback(() => {
    try {
      window.localStorage.setItem(GUEST_MODE_STORAGE_KEY, '1');
    } catch {
      // ignore storage errors
    }
    isGuestModeRef.current = true;
    setIsGuestMode(true);
    setAuthNotice(null);
    setNeedsAuth(false);
  }, []);

  const handleLogout = useCallback(async () => {
    clearWakeTimers();
    stopWakeListener();
    stopSpeaking();
    setWakeModeEnabled(false);
    try {
      window.localStorage.removeItem(GUEST_MODE_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
    const wasGuest = isGuestModeRef.current;
    isGuestModeRef.current = false;
    setIsGuestMode(false);
    if (!wasGuest) {
      await logout();
    } else {
      setNeedsAuth(true);
    }
    setChatViewOpen(false);
    setRuns([]);
    setStatus('idle');
  }, [clearWakeTimers, stopSpeaking, stopWakeListener]);

  // Helper to update a single step inside a run
  const patchStep = useCallback(
    (runId: string, stepId: string, updater: (prev: TimelineStep) => TimelineStep) => {
      setRuns((prev) =>
        prev.map((run) =>
          run.id === runId
            ? {
                ...run,
                steps: run.steps.map((s) => (s.id === stepId ? updater(s) : s)),
              }
            : run
        )
      );
    },
    []
  );

  const appendStep = useCallback((runId: string, step: TimelineStep) => {
    setRuns((prev) =>
      prev.map((run) => (run.id === runId ? { ...run, steps: [...run.steps, step] } : run))
    );
  }, []);

  const appendInvestigationEvent = useCallback(
    (runId: string, event: Omit<InvestigationEvent, 'id' | 'timestamp'>) => {
      const full: InvestigationEvent = {
        ...event,
        id: `inv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: nowTimeLabel(),
      };
      setRuns((prev) =>
        prev.map((run) =>
          run.id === runId
            ? {
                ...run,
                investigationEvents: [...run.investigationEvents, full],
              }
            : run
        )
      );
    },
    []
  );

  const patchSourceMonitor = useCallback(
    (runId: string, source: InvestigationSource, patch: Partial<SourceMonitorEntry>) => {
      setRuns((prev) =>
        prev.map((run) =>
          run.id === runId
            ? {
                ...run,
                sourceMonitors: {
                  ...run.sourceMonitors,
                  [source]: {
                    ...run.sourceMonitors[source],
                    ...patch,
                    lastPulseAt: Date.now(),
                  },
                },
              }
            : run
        )
      );
    },
    []
  );

  const appendEvidence = useCallback((runId: string, item: EvidenceItem) => {
    setRuns((prev) =>
      prev.map((run) => {
        if (run.id !== runId) return run;
        if (run.evidence.some((e) => e.id === item.id)) return run;
        return { ...run, evidence: [...run.evidence, item] };
      })
    );
  }, []);

  const handleAuthExpired = useCallback(() => {
    clearAccessToken();
    accessTokenRef.current = null;
    setAccessToken(null);
    setSpeechNotice('Google Workspace 권한이 만료되었습니다. 상단의 “연동 갱신”을 눌러 1초 만에 다시 연결하세요.');
  }, []);

  const handleReconnectWorkspace = useCallback(async () => {
    if (isReconnecting) return;
    setIsReconnecting(true);
    setSpeechNotice(null);
    try {
      const outcome =
        isGuestModeRef.current || !user
          ? await googleSignIn()
          : await refreshWorkspaceToken(user.email);
      if (!outcome.redirected) {
        try {
          window.localStorage.removeItem(GUEST_MODE_STORAGE_KEY);
        } catch {
          // ignore storage errors
        }
        isGuestModeRef.current = false;
        setIsGuestMode(false);
        setUser(outcome.user);
        if (outcome.accessToken) {
          accessTokenRef.current = outcome.accessToken;
          setAccessToken(outcome.accessToken);
        }
        setIsReconnecting(false);
      }
    } catch (err) {
      setSpeechNotice(formatAuthError(err));
      setIsReconnecting(false);
    }
  }, [isReconnecting, user]);

  const ensureWorkspaceToken = useCallback(async (): Promise<string> => {
    if (accessTokenRef.current) return accessTokenRef.current;
    if (isGuestModeRef.current || !user) {
      throw new Error(
        '게스트 모드에서는 Google Workspace(일정·메일·드라이브) 기능을 사용할 수 없습니다. 상단의 “Google 연결” 버튼을 눌러 로그인해 주세요.'
      );
    }
    throw new Error(
      'Google Workspace 권한 갱신이 필요합니다. 상단의 “연동 갱신” 버튼을 눌러 다시 연결해 주세요.'
    );
  }, [user]);

  const requestUserApproval = useCallback((): Promise<boolean> => {
    return new Promise((resolve) => {
      approvalResolverRef.current = resolve;
    });
  }, []);

  const handleApproveStep = useCallback(() => {
    const resolver = approvalResolverRef.current;
    approvalResolverRef.current = null;
    resolver?.(true);
  }, []);

  const handleCancelStep = useCallback(() => {
    const resolver = approvalResolverRef.current;
    approvalResolverRef.current = null;
    resolver?.(false);
  }, []);

  const executeCommand = useCallback(
    async (overridePrompt?: string) => {
      const prompt = (overridePrompt ?? inputValue).trim();
      if (!prompt || isExecutingRef.current || !user) return;

      clearWakeTimers();
      stopWakeListener();
      stopSpeaking();
      wakeActiveRef.current = false;
      capturedCommandRef.current = '';
      setCapturedCommand('');
      setWakePromptBanner(null);
      setInterimTranscript('');
      setSpeechNotice(null);
      if (!overridePrompt) setInputValue('');

      const runId = `run-${Date.now()}`;
      const intentStepId = `${runId}-intent`;
      const planStepId = `${runId}-plan`;
      const summaryStepId = `${runId}-summary`;

      setActiveRunId(runId);
      setIsPinned(false);
      setShowDetails(false);
      openOverlay();

      setRuns((prev) => [
        ...prev,
        {
          id: runId,
          prompt,
          startedAt: nowTimeLabel(),
          phase: 'look',
          searchTracks: [],
          finalSummary: '',
          isStreamingSummary: false,
          investigationEvents: [],
          sourceMonitors: createInitialSourceMonitors(),
          evidence: [],
          isSimulated: false,
          steps: [
            {
              id: intentStepId,
              index: 1,
              title: 'Look · 의도 분석',
              service: 'system',
              action: 'intent_analysis',
              status: 'running',
              reasoning: '명령 문맥에서 필요한 웹 검색 및 Google 서비스(Drive, Gmail, Calendar)를 판별 중입니다.',
              params: { prompt },
              logs: ['명령어 수신 완료 · 의도 및 탐색 소스 판별 중...'],
              timestamp: nowTimeLabel(),
            },
          ],
        },
      ]);

      setIsExecuting(true);
      isExecutingRef.current = true;
      setStatus('thinking');

      const controller = new AbortController();
      abortRef.current = controller;

      const stepResults: Array<{
        step: string;
        action: string;
        status: string;
        result?: unknown;
        error?: string;
      }> = [];

      const restoreAfterRun = (targetStatus: AssistantStatus) => {
        isExecutingRef.current = false;
        setIsExecuting(false);
        setStatus(targetStatus);
        if (wakeModeEnabledRef.current) {
          window.setTimeout(() => {
            if (wakeModeEnabledRef.current && !isExecutingRef.current && !isListeningRef.current) {
              setStatus('standby');
              startWakeListenerRef.current();
            }
          }, 1200);
        }
      };

      try {
        // 1. Plan via Gemini backend
        const planRes = await fetch('/api/plan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            prompt,
            nowIso: new Date().toISOString(),
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Seoul',
            userEmail: user?.email || '',
          }),
        });

        if (!planRes.ok) {
          const errJson = (await planRes.json().catch(() => ({}))) as { error?: string };
          throw new Error(errJson.error || `계획 수립 실패 (${planRes.status})`);
        }

        const plan = (await planRes.json()) as ExecutionPlan;

        patchStep(runId, intentStepId, (s) => ({
          ...s,
          status: 'completed',
          reasoning: plan.intentReasoning,
          logs: [...s.logs, `판별 완료: ${plan.intentSummary}`],
          resultText: plan.intentSummary,
        }));

        // 2. Show Plan Step
        appendStep(runId, {
          id: planStepId,
          index: 2,
          title: '실행 계획 수립',
          service: 'system',
          action: 'plan_build',
          status: 'completed',
          reasoning: plan.planReasoning,
          params: {
            stepCount: plan.steps.length,
            requiresApprovalCount: plan.steps.filter((st) => st.requiresApproval).length,
          },
          logs:
            plan.steps.length > 0
              ? plan.steps.map((st, idx) => `${idx + 1}. ${st.title}${st.requiresApproval ? ' (승인 필수)' : ''}`)
              : ['외부 Google 서비스 호출 없이 바로 응답을 정리합니다.'],
          timestamp: nowTimeLabel(),
        });

        // Add planned step cards as pending so the full live roadmap is visible immediately
        const stepIdMap = new Map<string, string>();
        plan.steps.forEach((pStep, idx) => {
          const realId = `${runId}-${pStep.id}-${idx}`;
          stepIdMap.set(pStep.id, realId);
          appendStep(runId, {
            id: realId,
            index: 3 + idx,
            title: pStep.title,
            service: pStep.service,
            action: pStep.action,
            status: 'pending',
            reasoning: pStep.reasoning,
            params: pStep.params,
            logs: [],
            requiresApproval: pStep.requiresApproval,
            approvalSummary: pStep.approvalSummary,
            timestamp: nowTimeLabel(),
          });
        });

        // 3. Separate read-only investigation steps (run in parallel!) and mutating steps (sequential w/ mandatory approval!)
        const READ_ONLY_ACTIONS = new Set(['web_search', 'calendar_list', 'gmail_list', 'drive_list']);
        const readOnlySteps = plan.steps.filter((st) => READ_ONLY_ACTIONS.has(st.action));
        const mutatingSteps = plan.steps.filter((st) => !READ_ONLY_ACTIONS.has(st.action));

        if (readOnlySteps.length >= 2 && typeof window !== 'undefined' && window.innerWidth >= 1280) {
          setMonitorOpen(true);
        }

        let hadFallback = false;

        // Transition state machine: Look -> Act
        setRuns((prev) =>
          prev.map((r) => (r.id === runId ? { ...r, phase: 'act' } : r))
        );

        const patchSearchTrack = (trackId: string, patch: Partial<SearchTrack>) => {
          setRuns((prev) =>
            prev.map((r) =>
              r.id === runId
                ? {
                    ...r,
                    searchTracks: (r.searchTracks ?? []).map((t) =>
                      t.id === trackId ? { ...t, ...patch } : t
                    ),
                  }
                : r
            )
          );
        };

        const executeReadOnlyStep = async (pStep: PlannedStep) => {
          if (controller.signal.aborted) return;
          const realStepId = stepIdMap.get(pStep.id)!;
          setStatus('executing');
          patchStep(runId, realStepId, (s) => ({
            ...s,
            status: 'running',
            logs: [`${pStep.title} 병렬 탐색 시작...`],
          }));

          try {
            if (pStep.action === 'web_search') {
              const searchQuery = String(pStep.params.query || prompt).trim();
              const subQueries = decomposeSearchQueries(searchQuery, pStep.params.subQueries);

              const initialTracks: SearchTrack[] = subQueries.map((q, i) => ({
                id: `${realStepId}-q${i + 1}`,
                label: `Q${i + 1}`,
                query: q,
                status: 'running',
                startedAt: Date.now(),
                elapsedMs: 0,
                evidenceCount: 0,
                isReal: true,
              }));

              setRuns((prev) =>
                prev.map((r) =>
                  r.id === runId
                    ? { ...r, searchTracks: [...(r.searchTracks ?? []), ...initialTracks] }
                    : r
                )
              );

              patchSourceMonitor(runId, 'web', {
                status: 'scanning',
                isReal: true,
                queryLabel:
                  subQueries.length > 1
                    ? `${subQueries.length}개 트랙 병렬: "${subQueries[0]}" 외`
                    : `query: "${searchQuery}"`,
                count: 0,
                lastMessage: `${subQueries.length}개 검색 트랙 동시 실행 중...`,
              });

              const seenUrls = new Set<string>();
              const webSources: Array<{ url: string; domain: string; title: string; snippet?: string }> = [];
              const webQueries: string[] = [];
              const answerParts: string[] = [];
              let anyTrackSucceeded = false;

              await Promise.all(
                initialTracks.map(async (track) => {
                  const t0 = Date.now();
                  let trackEvidence = 0;

                  appendInvestigationEvent(runId, {
                    source: 'web',
                    kind: 'query',
                    label: `${track.label}: "${track.query}"`,
                    meta: '병렬 검색',
                    isReal: true,
                  });

                  try {
                    const webRes = await fetch('/api/investigate/web', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      signal: controller.signal,
                      body: JSON.stringify({ query: track.query, prompt }),
                    });

                    if (!webRes.ok || !webRes.body) {
                      const errJson = (await webRes.json().catch(() => ({}))) as { error?: string };
                      throw new Error(errJson.error || `웹 검색 실패 (${webRes.status})`);
                    }

                    const reader = webRes.body.getReader();
                    const decoder = new TextDecoder('utf-8');
                    let pending = '';
                    let trackAnswer = '';

                    while (true) {
                      const { done, value } = await reader.read();
                      if (done) break;
                      pending += decoder.decode(value, { stream: true });
                      const frames = pending.split('\n\n');
                      pending = frames.pop() ?? '';

                      for (const frame of frames) {
                        const line = frame.split('\n').find((l) => l.startsWith('data:'));
                        if (!line) continue;
                        const raw = line.slice(5).trim();
                        if (!raw) continue;
                        let payload: {
                          type: string;
                          query?: string;
                          source?: { url: string; domain: string; title: string; snippet?: string };
                          text?: string;
                          answer?: string;
                          message?: string;
                        };
                        try {
                          payload = JSON.parse(raw);
                        } catch {
                          continue;
                        }
                        if (payload.type === 'error') {
                          throw new Error(payload.message || '웹 검색 오류');
                        }
                        if (payload.type === 'query' && payload.query) {
                          if (!webQueries.includes(payload.query)) {
                            webQueries.push(payload.query);
                          }
                        } else if (payload.type === 'source' && payload.source) {
                          trackEvidence += 1;
                          patchSearchTrack(track.id, {
                            evidenceCount: trackEvidence,
                            elapsedMs: Date.now() - t0,
                          });
                          if (!seenUrls.has(payload.source.url)) {
                            seenUrls.add(payload.source.url);
                            webSources.push(payload.source);
                            patchSourceMonitor(runId, 'web', {
                              status: 'scanning',
                              isReal: true,
                              count: webSources.length,
                              lastMessage: `${track.label} · ${payload.source.domain}`,
                            });
                            appendInvestigationEvent(runId, {
                              source: 'web',
                              kind: 'source',
                              label: payload.source.title,
                              meta: `${track.label} · ${payload.source.domain}`,
                              detail: payload.source.snippet,
                              url: payload.source.url,
                              isReal: true,
                            });
                            appendEvidence(runId, {
                              id: `ev-web-${payload.source.url}`,
                              source: 'web',
                              title: payload.source.title,
                              subtitle: payload.source.domain,
                              excerpt: payload.source.snippet,
                              url: payload.source.url,
                              meta: track.label,
                              isReal: true,
                            });
                          }
                        } else if (payload.type === 'excerpt' && payload.text) {
                          appendInvestigationEvent(runId, {
                            source: 'web',
                            kind: 'excerpt',
                            label: `“${payload.text}”`,
                            meta: `${track.label} 발췌`,
                            isReal: true,
                          });
                        } else if (payload.type === 'done' && payload.answer) {
                          trackAnswer = payload.answer;
                        }
                      }
                    }

                    anyTrackSucceeded = true;
                    if (trackAnswer) answerParts.push(`[${track.label}] ${trackAnswer}`);
                    patchSearchTrack(track.id, {
                      status: 'done',
                      elapsedMs: Date.now() - t0,
                      evidenceCount: trackEvidence,
                    });
                  } catch (trackErr) {
                    if (controller.signal.aborted) return;
                    hadFallback = true;
                    const reason =
                      trackErr instanceof Error ? trackErr.message : '검색 응답 시간 초과 또는 한도 초과';
                    const fallbackUrl = `https://www.google.com/search?q=${encodeURIComponent(track.query)}`;
                    patchSearchTrack(track.id, {
                      status: 'fallback',
                      elapsedMs: Date.now() - t0,
                      evidenceCount: trackEvidence,
                      fallbackReason: reason,
                      fallbackUrl,
                      isReal: false,
                    });
                    appendInvestigationEvent(runId, {
                      source: 'web',
                      kind: 'fallback',
                      label: `${track.label} 검색 실패 → 직접 검색 링크로 자동 전환`,
                      detail: reason,
                      url: fallbackUrl,
                      isReal: false,
                    });
                  }
                })
              );

              const webAnswer = answerParts.join('\n');
              const resultText =
                webSources.length > 0
                  ? `${initialTracks.length}개 병렬 트랙에서 ${webSources.length}개 출처를 확보했습니다.`
                  : anyTrackSucceeded
                    ? '웹 검색 요약을 완료했습니다.'
                    : '검색 한도/오류로 직접 구글 검색 링크를 안내합니다.';

              patchSourceMonitor(runId, 'web', {
                status: anyTrackSucceeded || webSources.length > 0 ? 'done' : 'error',
                isReal: anyTrackSucceeded,
                count: webSources.length,
                lastMessage: resultText,
              });
              patchStep(runId, realStepId, (s) => ({
                ...s,
                status: 'completed',
                logs: [...s.logs, `완료: ${resultText}`],
                resultText,
                resultPreview: { queries: webQueries, sources: webSources, summary: webAnswer },
              }));
              stepResults.push({
                step: pStep.title,
                action: pStep.action,
                status: anyTrackSucceeded ? 'completed' : 'fallback',
                result: { queries: webQueries, sources: webSources, summary: webAnswer },
              });
              return;
            }

            if (pStep.action === 'gmail_list') {
              const filterText =
                typeof pStep.params.query === 'string' && pStep.params.query.trim()
                  ? pStep.params.query.trim()
                  : '최근 수신함 전체';
              patchSourceMonitor(runId, 'gmail', {
                status: 'scanning',
                isReal: true,
                queryLabel: filterText,
                count: 0,
                lastMessage: 'Gmail 메일함 스캔 중...',
              });
              appendInvestigationEvent(runId, {
                source: 'gmail',
                kind: 'filter',
                label: `filter: ${filterText}`,
                isReal: true,
              });

              const wsToken = await ensureWorkspaceToken();
              const meta = await listGmailMessagesWithMeta(
                wsToken,
                pStep.params as { query?: string; maxResults?: number },
                {
                  onScanInfo: ({ scannedCount, resultSizeEstimate }) => {
                    appendInvestigationEvent(runId, {
                      source: 'gmail',
                      kind: 'scan_progress',
                      label: `스캔한 메일 ${scannedCount}건 (전체 추정 ${resultSizeEstimate}건)`,
                      isReal: true,
                    });
                  },
                  onMessage: (msg, index) => {
                    patchSourceMonitor(runId, 'gmail', {
                      status: 'scanning',
                      isReal: true,
                      count: index,
                      lastMessage: msg.subject,
                    });
                    appendInvestigationEvent(runId, {
                      source: 'gmail',
                      kind: 'email_match',
                      label: msg.subject,
                      meta: msg.from,
                      detail: msg.snippet ? msg.snippet.slice(0, 120) : undefined,
                      isReal: true,
                    });
                    appendEvidence(runId, {
                      id: `ev-mail-${msg.id}`,
                      source: 'gmail',
                      title: msg.subject,
                      subtitle: msg.from,
                      excerpt: msg.snippet ? msg.snippet.slice(0, 140) : undefined,
                      meta: msg.date ? msg.date.slice(0, 16) : undefined,
                      isReal: true,
                    });
                  },
                }
              );

              const resultText =
                meta.messages.length > 0
                  ? `${meta.messages.length}개의 메일을 조회했습니다.`
                  : '조회된 메일이 없습니다.';
              patchSourceMonitor(runId, 'gmail', {
                status: 'done',
                isReal: true,
                count: meta.messages.length,
                lastMessage: resultText,
              });
              patchStep(runId, realStepId, (s) => ({
                ...s,
                status: 'completed',
                logs: [...s.logs, `완료: ${resultText}`],
                resultText,
                resultPreview: meta.messages,
              }));
              stepResults.push({
                step: pStep.title,
                action: pStep.action,
                status: 'completed',
                result: meta.messages,
              });
              return;
            }

            if (pStep.action === 'calendar_list') {
              const qLabel =
                typeof pStep.params.q === 'string' && pStep.params.q.trim()
                  ? `키워드: ${pStep.params.q.trim()}`
                  : '다가오는 일정 범위';
              patchSourceMonitor(runId, 'calendar', {
                status: 'scanning',
                isReal: true,
                queryLabel: qLabel,
                count: 0,
                lastMessage: 'Google Calendar 조회 중...',
              });

              const wsToken = await ensureWorkspaceToken();
              const meta = await listCalendarEventsWithMeta(
                wsToken,
                pStep.params as { timeMin?: string; timeMax?: string; q?: string; maxResults?: number }
              );
              const fmtDate = (iso?: string) =>
                iso
                  ? new Date(iso).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' })
                  : '이후';
              const rangeLabel = `${fmtDate(meta.timeMin)} ~ ${fmtDate(meta.timeMax)}`;

              patchSourceMonitor(runId, 'calendar', {
                status: 'scanning',
                isReal: true,
                queryLabel: rangeLabel,
                count: meta.items.length,
              });
              appendInvestigationEvent(runId, {
                source: 'calendar',
                kind: 'filter',
                label: `조회 범위: ${rangeLabel}${meta.query ? ` · "${meta.query}"` : ''}`,
                isReal: true,
              });

              for (const ev of meta.items) {
                const startFmt = ev.start
                  ? new Date(ev.start).toLocaleString('ko-KR', {
                      month: 'numeric',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })
                  : '';
                appendInvestigationEvent(runId, {
                  source: 'calendar',
                  kind: 'calendar_event',
                  label: ev.summary,
                  meta: startFmt,
                  detail: ev.location ? `장소: ${ev.location}` : undefined,
                  url: ev.htmlLink,
                  checked: true,
                  isReal: true,
                });
                appendEvidence(runId, {
                  id: `ev-cal-${ev.id}`,
                  source: 'calendar',
                  title: ev.summary,
                  subtitle: startFmt,
                  excerpt: ev.location ? `장소: ${ev.location}` : ev.description?.slice(0, 100),
                  url: ev.htmlLink,
                  isReal: true,
                });
              }

              const resultText =
                meta.items.length > 0
                  ? `${meta.items.length}개의 일정을 조회했습니다.`
                  : '조회된 일정이 없습니다.';
              patchSourceMonitor(runId, 'calendar', {
                status: 'done',
                isReal: true,
                count: meta.items.length,
                lastMessage: resultText,
              });
              patchStep(runId, realStepId, (s) => ({
                ...s,
                status: 'completed',
                logs: [...s.logs, `완료: ${resultText}`],
                resultText,
                resultPreview: meta.items,
              }));
              stepResults.push({
                step: pStep.title,
                action: pStep.action,
                status: 'completed',
                result: meta.items,
              });
              return;
            }

            if (pStep.action === 'drive_list') {
              const qLabel =
                typeof pStep.params.query === 'string' && pStep.params.query.trim()
                  ? `name contains "${pStep.params.query.trim()}"`
                  : '최근 수정 파일';
              patchSourceMonitor(runId, 'drive', {
                status: 'scanning',
                isReal: true,
                queryLabel: qLabel,
                count: 0,
                lastMessage: 'Google Drive 스캔 중...',
              });
              appendInvestigationEvent(runId, {
                source: 'drive',
                kind: 'filter',
                label: `조회 조건: ${qLabel}`,
                isReal: true,
              });

              const wsToken = await ensureWorkspaceToken();
              const files = await listDriveFiles(
                wsToken,
                pStep.params as { query?: string; maxResults?: number }
              );

              for (const file of files) {
                const modFmt = file.modifiedTime
                  ? new Date(file.modifiedTime).toLocaleDateString('ko-KR')
                  : '';
                appendInvestigationEvent(runId, {
                  source: 'drive',
                  kind: 'drive_file',
                  label: file.name,
                  meta: modFmt,
                  url: file.webViewLink,
                  checked: true,
                  isReal: true,
                });
                appendEvidence(runId, {
                  id: `ev-drv-${file.id}`,
                  source: 'drive',
                  title: file.name,
                  subtitle: modFmt,
                  meta: file.mimeType.split('.').pop() || file.mimeType,
                  url: file.webViewLink,
                  isReal: true,
                });
              }

              const resultText =
                files.length > 0
                  ? `${files.length}개의 파일을 조회했습니다.`
                  : '조회된 파일이 없습니다.';
              patchSourceMonitor(runId, 'drive', {
                status: 'done',
                isReal: true,
                count: files.length,
                lastMessage: resultText,
              });
              patchStep(runId, realStepId, (s) => ({
                ...s,
                status: 'completed',
                logs: [...s.logs, `완료: ${resultText}`],
                resultText,
                resultPreview: files,
              }));
              stepResults.push({
                step: pStep.title,
                action: pStep.action,
                status: 'completed',
                result: files,
              });
            }
          } catch (apiErr) {
            if (apiErr instanceof WorkspaceApiError && apiErr.status === 401) {
              handleAuthExpired();
              return;
            }
            hadFallback = true;
            const errMsg = apiErr instanceof Error ? apiErr.message : '조회 실행 실패';
            if (pStep.service !== 'system' && pStep.service !== 'device') {
              patchSourceMonitor(runId, pStep.service, {
                status: 'error',
                isReal: true,
                lastMessage: errMsg,
              });
              appendInvestigationEvent(runId, {
                source: pStep.service,
                kind: 'fallback',
                label: `${pStep.title} 실패 → 대안 요약 경로로 전환`,
                detail: errMsg,
                isReal: false,
              });
            }
            patchStep(runId, realStepId, (s) => ({
              ...s,
              status: 'error',
              logs: [...s.logs, `실패/우회: ${errMsg}`],
              resultText: errMsg,
            }));
            stepResults.push({
              step: pStep.title,
              action: pStep.action,
              status: 'error',
              error: errMsg,
            });
          }
        };

        // Run all read-only lookups concurrently (Split Scan!)
        if (readOnlySteps.length > 0) {
          await Promise.all(readOnlySteps.map((st) => executeReadOnlyStep(st)));
        }

        // Execute mutating steps sequentially with mandatory safety approval gate
        for (let idx = 0; idx < mutatingSteps.length; idx++) {
          if (controller.signal.aborted) break;
          const pStep = mutatingSteps[idx];
          const realStepId = stepIdMap.get(pStep.id)!;

          let resolvedParams = { ...pStep.params };
          let matchedEventId: string | undefined;

          if (pStep.action === 'calendar_delete') {
            setStatus('executing');
            patchStep(runId, realStepId, (s) => ({
              ...s,
              status: 'running',
              logs: ['삭제 대상 일정을 Google Calendar에서 확인 중...'],
            }));

            const wsToken = await ensureWorkspaceToken();
            const foundEvents = await listCalendarEvents(wsToken, {
              q: typeof pStep.params.eventQuery === 'string' ? pStep.params.eventQuery : undefined,
              timeMin: typeof pStep.params.timeMin === 'string' ? pStep.params.timeMin : undefined,
              timeMax: typeof pStep.params.timeMax === 'string' ? pStep.params.timeMax : undefined,
              maxResults: 5,
            });

            if (foundEvents.length === 0) {
              patchStep(runId, realStepId, (s) => ({
                ...s,
                status: 'completed',
                logs: ['일치하는 일정을 찾지 못해 삭제 작업을 건너뛰었습니다.'],
                resultText: '조건에 맞는 일정이 없습니다.',
                resultPreview: [],
              }));
              stepResults.push({
                step: pStep.title,
                action: pStep.action,
                status: 'no_match',
                result: [],
              });
              continue;
            }

            const target = foundEvents[0];
            matchedEventId = target.id;
            resolvedParams = {
              eventId: target.id,
              summary: target.summary,
              start: target.start,
              end: target.end,
            };
            patchStep(runId, realStepId, (s) => ({
              ...s,
              params: resolvedParams,
              approvalSummary: `일정 '${target.summary}' (${target.start})을 Google Calendar에서 영구 삭제합니다. 계속할까요?`,
              matchedEventId: target.id,
            }));
          }

          if (pStep.requiresApproval) {
            setStatus('awaiting_approval');
            patchStep(runId, realStepId, (s) => ({
              ...s,
              status: 'awaiting_approval',
              logs: [...s.logs, '사용자 승인 대기 중 — 승인해야 다음 단계로 진행합니다.'],
            }));

            const approved = await requestUserApproval();
            if (controller.signal.aborted) break;

            if (!approved) {
              patchStep(runId, realStepId, (s) => ({
                ...s,
                status: 'cancelled',
                logs: [...s.logs, '사용자가 작업을 취소했습니다. 계정은 변경되지 않았습니다.'],
                resultText: '사용자 취소로 실행되지 않았습니다.',
              }));
              stepResults.push({
                step: pStep.title,
                action: pStep.action,
                status: 'cancelled_by_user',
              });
              continue;
            }
          }

          setStatus('executing');
          patchStep(runId, realStepId, (s) => ({
            ...s,
            status: 'running',
            logs: [...s.logs, `${pStep.title} 요청 전송 중...`],
          }));

          try {
            let apiResult: unknown = null;
            let resultText = '';

            if (pStep.action === 'calendar_create') {
              const wsToken = await ensureWorkspaceToken();
              const created = await createCalendarEvent(wsToken, resolvedParams as {
                summary: string;
                startIso: string;
                endIso?: string;
                description?: string;
                location?: string;
              });
              apiResult = created;
              resultText = `일정 '${created.summary}'을 생성했습니다.`;
            } else if (pStep.action === 'calendar_delete') {
              const wsToken = await ensureWorkspaceToken();
              await deleteCalendarEvent(wsToken, matchedEventId || String(resolvedParams.eventId || ''));
              apiResult = { deletedEventId: matchedEventId };
              resultText = `일정 '${String(resolvedParams.summary || '')}'을 삭제했습니다.`;
            } else if (pStep.action === 'gmail_send') {
              const to = String(resolvedParams.to || '').trim();
              if (!to || !to.includes('@')) {
                throw new Error('유효한 수신자 이메일 주소가 필요합니다.');
              }
              const wsToken = await ensureWorkspaceToken();
              const sent = await sendGmailMessage(wsToken, {
                to,
                subject: String(resolvedParams.subject || '(제목 없음)'),
                body: String(resolvedParams.body || ''),
              });
              apiResult = sent;
              resultText = `'${to}' 앞으로 메일을 발송했습니다.`;
            } else if (pStep.action === 'drive_save') {
              const wsToken = await ensureWorkspaceToken();
              const saved = await saveDriveFile(wsToken, {
                fileName: String(resolvedParams.fileName || `jarvis-note-${Date.now()}.txt`),
                content: String(resolvedParams.content || ''),
                mimeType: typeof resolvedParams.mimeType === 'string' ? resolvedParams.mimeType : 'text/plain',
              });
              apiResult = saved;
              resultText = `Google Drive에 '${saved.name}' 파일을 저장했습니다.`;
            } else if (pStep.action === 'device_action') {
              const target = String(resolvedParams.target || pStep.title || '기기');
              const actionLabel = String(resolvedParams.actionLabel || '기기 제어');
              const actionPayload = {
                type: 'jarvis_device_action',
                category: typeof resolvedParams.category === 'string' ? resolvedParams.category : 'routine',
                actionLabel,
                target,
                payload: typeof resolvedParams.payload === 'string' ? resolvedParams.payload : '',
                shortcutName: typeof resolvedParams.shortcutName === 'string' ? resolvedParams.shortcutName : undefined,
                deepLink: typeof resolvedParams.deepLink === 'string' ? resolvedParams.deepLink : undefined,
                requestedAt: new Date().toISOString(),
              };

              const webhook = deviceWebhookUrl.trim();
              if (webhook && /^https?:\/\//i.test(webhook)) {
                const hookController = new AbortController();
                const hookTimeout = window.setTimeout(() => hookController.abort(), 6000);
                try {
                  const hookRes = await fetch(webhook, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    signal: hookController.signal,
                    body: JSON.stringify(actionPayload),
                  });
                  if (!hookRes.ok) {
                    throw new Error(`자동화 웹훅 응답 오류 (HTTP ${hookRes.status})`);
                  }
                  apiResult = { handedOff: true, mode: 'webhook', status: hookRes.status, ...actionPayload };
                  resultText = `'${target} · ${actionLabel}' 요청을 연결된 자동화 웹훅으로 전송했습니다.`;
                } catch (hookErr) {
                  hadFallback = true;
                  const reason =
                    hookErr instanceof Error && hookErr.name === 'AbortError'
                      ? '자동화 웹훅 응답 시간 초과(6초)'
                      : hookErr instanceof Error
                        ? hookErr.message
                        : '자동화 웹훅 전송 실패';
                  appendInvestigationEvent(runId, {
                    source: 'web',
                    kind: 'fallback',
                    label: `웹훅 전송 실패 → 수동 실행 / 루틴 복사 카드로 자동 전환`,
                    detail: reason,
                    isReal: false,
                  });
                  apiResult = {
                    handedOff: false,
                    mode: 'manual_fallback',
                    fallbackReason: reason,
                    ...actionPayload,
                  };
                  resultText = `웹훅 연결 실패(${reason})로 수동 실행·루틴 복사 모드로 자동 전환했습니다.`;
                } finally {
                  window.clearTimeout(hookTimeout);
                }
              } else {
                apiResult = { handedOff: true, mode: 'manual_or_shortcut', ...actionPayload };
                resultText = `'${target} · ${actionLabel}' 기기 액션 요청이 승인되어 단축어/루틴 전달 준비가 완료되었습니다.`;
              }
            }

            patchStep(runId, realStepId, (s) => ({
              ...s,
              status: 'completed',
              logs: [...s.logs, `완료: ${resultText}`],
              resultText,
              resultPreview: apiResult,
            }));

            stepResults.push({
              step: pStep.title,
              action: pStep.action,
              status: 'completed',
              result: apiResult,
            });
          } catch (apiErr) {
            if (apiErr instanceof WorkspaceApiError && apiErr.status === 401) {
              handleAuthExpired();
              return;
            }
            const errMsg = apiErr instanceof Error ? apiErr.message : 'Google API 실행 실패';
            patchStep(runId, realStepId, (s) => ({
              ...s,
              status: 'error',
              logs: [...s.logs, `오류: ${errMsg}`],
              resultText: errMsg,
            }));
            stepResults.push({
              step: pStep.title,
              action: pStep.action,
              status: 'error',
              error: errMsg,
            });
          }
        }

        if (controller.signal.aborted) {
          restoreAfterRun('idle');
          return;
        }

        // 4. Stream final grounded summary from Gemini
        setStatus('executing');
        appendStep(runId, {
          id: summaryStepId,
          index: 3 + plan.steps.length,
          title: '결과 요약 브리핑',
          service: 'system',
          action: 'summary',
          status: 'running',
          reasoning: '실제 Google Workspace API 응답만을 바탕으로 간결한 브리핑을 작성 중입니다.',
          params: { completedSteps: stepResults.length },
          logs: ['실행 결과 종합 및 스트리밍 요약 생성 중...'],
          timestamp: nowTimeLabel(),
        });

        const sumRes = await fetch('/api/summarize', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({ prompt, stepResults }),
        });

        if (!sumRes.ok || !sumRes.body) {
          throw new Error('결과 요약 스트림을 열지 못했습니다.');
        }

        const reader = sumRes.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let pending = '';
        let summaryText = '';

        setRuns((prev) =>
          prev.map((r) => (r.id === runId ? { ...r, isStreamingSummary: true } : r))
        );

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          pending += decoder.decode(value, { stream: true });
          const frames = pending.split('\n\n');
          pending = frames.pop() ?? '';

          for (const frame of frames) {
            const line = frame.split('\n').find((l) => l.startsWith('data:'));
            if (!line) continue;
            const raw = line.slice(5).trim();
            if (!raw) continue;
            try {
              const payload = JSON.parse(raw) as { type: string; text?: string; message?: string };
              if (payload.type === 'error') throw new Error(payload.message || '요약 오류');
              if (payload.type === 'delta' && payload.text) {
                summaryText += payload.text;
                setRuns((prev) =>
                  prev.map((r) =>
                    r.id === runId ? { ...r, finalSummary: summaryText, isStreamingSummary: true } : r
                  )
                );
              }
            } catch {
              // skip malformed chunk
            }
          }
        }

        patchStep(runId, summaryStepId, (s) => ({
          ...s,
          status: 'completed',
          logs: [...s.logs, '브리핑 생성 완료'],
          resultText: summaryText,
        }));

        // 5. Verify stage (Look -> Act -> Verify)
        const verifyStepId = `${runId}-verify`;
        setRuns((prev) =>
          prev.map((r) => (r.id === runId ? { ...r, phase: 'verify', isStreamingSummary: false } : r))
        );
        appendStep(runId, {
          id: verifyStepId,
          index: 4 + plan.steps.length,
          title: 'Verify · 결과 검증',
          service: 'system',
          action: 'verify',
          status: 'running',
          reasoning: '캘린더 시간 중복, 출처 URL 열람 가능 여부, 자동 우회(Fallback) 발생 여부를 스스로 점검합니다.',
          params: { hadFallback },
          logs: ['결과 교차 검증 진행 중...'],
          timestamp: nowTimeLabel(),
        });

        const snapshotRun = runsRef.current.find((r) => r.id === runId);
        const verification = await verifyExecutionRun({
          steps: snapshotRun?.steps ?? [],
          evidence: snapshotRun?.evidence ?? [],
          hasFallback: hadFallback,
          signal: controller.signal,
        });

        const proactiveActions = buildProactiveActions(
          prompt,
          snapshotRun?.steps ?? [],
          snapshotRun?.evidence ?? [],
          summaryText
        );

        appendInvestigationEvent(runId, {
          source: 'web',
          kind: 'verify',
          label: `검증 등급: ${verification.badge} — ${verification.summary}`,
          checked: verification.badge === 'Verified',
          isReal: true,
        });

        patchStep(runId, verifyStepId, (s) => ({
          ...s,
          status: 'completed',
          logs: verification.checks.map((c) => `[${c.status.toUpperCase()}] ${c.label}: ${c.detail}`),
          resultText: `${verification.badge} · ${verification.summary}`,
          resultPreview: verification,
        }));

        setRuns((prev) =>
          prev.map((r) =>
            r.id === runId
              ? {
                  ...r,
                  phase: 'verify',
                  verification,
                  proactiveActions,
                  isStreamingSummary: false,
                }
              : r
          )
        );

        speakText(summaryText);
        setChatTurns((prev) => [
          ...prev,
          {
            id: `u-ws-${runId}`,
            role: 'user',
            text: prompt,
            timestamp: nowTimeLabel(),
          },
          {
            id: `a-ws-${runId}`,
            role: 'assistant',
            text: summaryText,
            timestamp: nowTimeLabel(),
            linkedRunId: runId,
            sources: (snapshotRun?.evidence ?? [])
              .filter((e) => e.url && /^https?:\/\//i.test(e.url))
              .map((e) => ({
                url: e.url!,
                domain: e.subtitle || e.source,
                title: e.title,
                snippet: e.excerpt,
              })),
            searchGrounded: (snapshotRun?.evidence ?? []).some((e) => e.source === 'web' && e.isReal),
          },
        ]);
        setSelectedTurnId(`a-ws-${runId}`);
        restoreAfterRun('completed');
      } catch (err) {
        if (controller.signal.aborted) {
          restoreAfterRun('idle');
          return;
        }
        const msg = err instanceof Error ? err.message : '실행 중 오류가 발생했습니다.';
        patchStep(runId, intentStepId, (s) =>
          s.status === 'running'
            ? { ...s, status: 'error', logs: [...s.logs, msg], resultText: msg }
            : s
        );
        setRuns((prev) =>
          prev.map((r) =>
            r.id === runId ? { ...r, finalSummary: msg, isStreamingSummary: false } : r
          )
        );
        restoreAfterRun('error');
      } finally {
        abortRef.current = null;
      }
    },
    [
      appendEvidence,
      appendInvestigationEvent,
      appendStep,
      clearWakeTimers,
      deviceWebhookUrl,
      ensureWorkspaceToken,
      handleAuthExpired,
      inputValue,
      openOverlay,
      patchSourceMonitor,
      patchStep,
      requestUserApproval,
      speakText,
      stopSpeaking,
      stopWakeListener,
      user,
    ]
  );

  executeCommandRef.current = executeCommand;

  /**
   * Primary Gemini-first voice & chat handler:
   * - Normal questions go directly to POST /api/chat (1 fast call!) with streaming answer + live side search results + TTS voice output.
   * - Explicit Calendar / Gmail / Drive / Device control keywords route to executeCommand with safety approvals.
   */
  const sendPrompt = useCallback(
    async (overridePrompt?: string) => {
      const prompt = (overridePrompt ?? inputValue).trim();
      if (!prompt) return;

      clearWakeTimers();
      wakeActiveRef.current = false;
      capturedCommandRef.current = '';
      setCapturedCommand('');
      setWakePromptBanner(null);
      setInputValue('');
      setInterimTranscript('');
      stopSpeaking();
      stopWakeListener();
      setLinkBanner(null);

      // 0ms Instant Action Router: TTS + simultaneous window.open in the same synchronous flow (no AI API call!)
      const instant = parseInstantCommand(prompt);
      if (instant) {
        const userTurnId = `u-${Date.now()}`;
        const assistantTurnId = `a-${Date.now() + 1}`;
        // 1) Immediately cancel any previous speech & start TTS (non-blocking)
        speakText(instant.confirmation);
        if (instant.kind === 'timer') {
          setTimerTotalSec(instant.durationSec);
          setTimerRemainingSec(instant.durationSec);
          setTimerLabel(instant.label);
          setTimerFinished(false);
        } else {
          // 2) Immediately open the target site in the exact same synchronous execution flow (no waiting for TTS!)
          const opened = tryOpenExternalUrl(instant.url);
          // 3) Show matching HUD caption + prominent [방금 연 사이트 다시 열기] button until next command
          setLinkBanner({
            url: instant.url,
            label: instant.buttonLabel,
            title: instant.confirmation,
            blocked: !opened,
          });
        }
        setChatTurns((prev) => [
          ...prev,
          { id: userTurnId, role: 'user', text: prompt, timestamp: nowTimeLabel() },
          {
            id: assistantTurnId,
            role: 'assistant',
            text: instant.confirmation,
            timestamp: nowTimeLabel(),
            ...(instant.kind === 'open_url'
              ? { fallbackSearchUrl: instant.url, searchFallback: false }
              : {}),
          },
        ]);
        setSelectedTurnId(assistantTurnId);
        setStatus('completed');
        if (wakeModeEnabledRef.current) {
          window.setTimeout(() => {
            if (wakeModeEnabledRef.current && !isExecutingRef.current && !isListeningRef.current) {
              setStatus('standby');
              startWakeListenerRef.current();
            }
          }, 900);
        }
        return;
      }

      // Direct free Open-Meteo weather route (never calls Google Search Grounding)
      if (isWeatherQuestion(prompt)) {
        abortRef.current?.abort();
        const userTurnId = `u-${Date.now()}`;
        const assistantTurnId = `a-${Date.now() + 1}`;
        setChatViewOpen(true);
        setOverlayOpen(false);
        setChatTurns((prev) => [
          ...prev,
          { id: userTurnId, role: 'user', text: prompt, timestamp: nowTimeLabel() },
          {
            id: assistantTurnId,
            role: 'assistant',
            text: '',
            timestamp: nowTimeLabel(),
            isStreaming: true,
            queries: [],
            sources: [],
          },
        ]);
        setSelectedTurnId(assistantTurnId);
        setIsExecuting(true);
        isExecutingRef.current = true;
        setStatus('thinking');
        try {
          const weather = await fetchOpenMeteoWeather(prompt);
          setChatTurns((prev) =>
            prev.map((t) =>
              t.id === assistantTurnId
                ? {
                    ...t,
                    text: weather.summary,
                    isStreaming: false,
                    modelUsed: weather.source || 'kma',
                  }
                : t
            )
          );
          isExecutingRef.current = false;
          setIsExecuting(false);
          setStatus('completed');
          speakText(weather.summary);
        } catch {
          const errText = '날씨 정보를 가져오지 못했습니다. 잠시 후 다시 시도해 주세요.';
          setChatTurns((prev) =>
            prev.map((t) =>
              t.id === assistantTurnId
                ? { ...t, text: errText, isStreaming: false, isError: true }
                : t
            )
          );
          isExecutingRef.current = false;
          setIsExecuting(false);
          setStatus('error');
          speakText(errText);
        }
        if (wakeModeEnabledRef.current) {
          window.setTimeout(() => {
            if (wakeModeEnabledRef.current && !isExecutingRef.current && !isListeningRef.current) {
              setStatus('standby');
              startWakeListenerRef.current();
            }
          }, 900);
        }
        return;
      }

      // Route explicit Workspace / Device commands through the action engine
      if (isExplicitWorkspaceOrDeviceIntent(prompt)) {
        setChatViewOpen(true);
        await executeCommand(prompt);
        return;
      }

      // Abort any previous in-flight response for snappy Barge-in
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const userTurnId = `u-${Date.now()}`;
      const assistantTurnId = `a-${Date.now() + 1}`;
      const history = chatTurnsRef.current
        .filter((t) => !t.isStreaming && !t.isError && t.text.trim().length > 0)
        .slice(-8)
        .map((t) => ({ role: t.role === 'user' ? 'user' : 'model', text: t.text }));

      setChatViewOpen(true);
      setOverlayOpen(false);
      setChatTurns((prev) => [
        ...prev,
        {
          id: userTurnId,
          role: 'user',
          text: prompt,
          timestamp: nowTimeLabel(),
        },
        {
          id: assistantTurnId,
          role: 'assistant',
          text: '',
          timestamp: nowTimeLabel(),
          isStreaming: true,
          queries: [],
          sources: [],
        },
      ]);
      setSelectedTurnId(assistantTurnId);

      setIsExecuting(true);
      isExecutingRef.current = true;
      setStatus('thinking');

      const patchTurn = (updater: (t: ChatTurn) => ChatTurn) => {
        setChatTurns((prev) => prev.map((t) => (t.id === assistantTurnId ? updater(t) : t)));
      };

      const finishChat = (nextStatus: AssistantStatus) => {
        isExecutingRef.current = false;
        setIsExecuting(false);
        setStatus(nextStatus);
        if (wakeModeEnabledRef.current) {
          window.setTimeout(() => {
            if (wakeModeEnabledRef.current && !isExecutingRef.current && !isListeningRef.current) {
              setStatus('standby');
              startWakeListenerRef.current();
            }
          }, 900);
        }
      };

      try {
        // Alexa+ central agent flow: parallel function calling + multi-step reasoning + persistent memory
        if (shouldUseAlexaAgent(prompt)) {
          let currentMemories = memoriesRef.current;
          const allToolRecords: AgentToolCallRecord[] = [];
          let priorSteps: unknown[] = [];
          let lastToolResults: Array<{ type: 'function_result'; call_id: string; name: string; result: string }> = [];
          let finalAnswer = '';
          let modelUsed = '';

          for (let round = 0; round < 3; round++) {
            const resp = await fetch('/api/agent', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              signal: controller.signal,
              body: JSON.stringify({
                message: prompt,
                history,
                userMemory: formatMemoriesForPrompt(currentMemories),
                timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Seoul',
                nowIso: new Date().toISOString(),
                ...(priorSteps.length > 0 ? { priorSteps, toolResults: lastToolResults } : {}),
              }),
            });

            if (!resp.ok) {
              const errData = (await resp.json().catch(() => ({}))) as { error?: string };
              throw new Error(errData.error || `에이전트 오류 (HTTP ${resp.status})`);
            }

            const data = (await resp.json()) as {
              type: 'tool_calls' | 'final';
              calls?: Array<{ id: string; name: string; arguments: Record<string, unknown> }>;
              rawSteps?: unknown[];
              assistantText?: string;
              answer?: string;
              modelUsed?: string;
            };

            if (data.modelUsed) modelUsed = data.modelUsed;

            if (data.type === 'tool_calls' && Array.isArray(data.calls) && data.calls.length > 0) {
              setStatus('executing');
              const roundResults: Array<{
                type: 'function_result';
                call_id: string;
                name: string;
                result: string;
              }> = [];

              for (const call of data.calls) {
                const outcome = executeAgentToolLocally(call, currentMemories);
                if (outcome.nextMemories) {
                  currentMemories = outcome.nextMemories;
                  memoriesRef.current = currentMemories;
                  setMemories(currentMemories);
                }
                allToolRecords.push(outcome.record);
                roundResults.push({
                  type: 'function_result',
                  call_id: call.id,
                  name: call.name,
                  result: JSON.stringify(outcome.toolResultJson),
                });
              }

              patchTurn((t) => ({
                ...t,
                agentCalls: [...allToolRecords],
                text: data.assistantText || t.text,
                modelUsed,
              }));

              priorSteps = [...priorSteps, ...(data.rawSteps ?? [])];
              lastToolResults = roundResults;

              // Check if this round only produced approval-gated actions -> ask model for brief confirmation now.
              const hasPendingApproval = allToolRecords.some((r) => r.status === 'awaiting_approval');
              if (round === 2) {
                finalAnswer =
                  data.assistantText ||
                  (hasPendingApproval
                    ? '요청하신 작업을 준비했으며, 승인 대기 중인 항목을 확인해 주세요.'
                    : '요청하신 작업을 모두 처리했습니다.');
                break;
              }
              continue;
            }

            finalAnswer = (data.answer || '요청하신 작업을 처리했습니다.').trim();
            break;
          }

          if (!finalAnswer) {
            finalAnswer = '요청하신 작업을 처리했습니다.';
          }

          const hasApproval = allToolRecords.some((r) => r.status === 'awaiting_approval');
          patchTurn((t) => ({
            ...t,
            text: finalAnswer,
            agentCalls: allToolRecords.length > 0 ? [...allToolRecords] : t.agentCalls,
            isStreaming: false,
            modelUsed,
          }));
          finishChat(hasApproval ? 'awaiting_approval' : 'completed');
          speakText(finalAnswer);
          return;
        }
        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            message: prompt,
            history,
            nowIso: new Date().toISOString(),
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Seoul',
          }),
        });

        if (!res.ok || !res.body) {
          const errJson = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errJson.error || `응답을 불러오지 못했습니다 (${res.status})`);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let pending = '';
        let fullText = '';
        const collectedQueries: string[] = [];
        const collectedSources: ChatSearchResult[] = [];
        const seenUrls = new Set<string>();
        let searchGrounded = false;
        let searchFallback = false;
        let fallbackReason: string | undefined;
        let fallbackSearchUrl: string | undefined;

        setStatus('executing');

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          pending += decoder.decode(value, { stream: true });
          const frames = pending.split('\n\n');
          pending = frames.pop() ?? '';

          for (const frame of frames) {
            const line = frame.split('\n').find((l) => l.startsWith('data:'));
            if (!line) continue;
            const raw = line.slice(5).trim();
            if (!raw) continue;

            let payload: {
              type: string;
              text?: string;
              query?: string;
              source?: ChatSearchResult;
              reason?: string;
              searchUrl?: string;
              answer?: string;
              searchGrounded?: boolean;
              searchFallback?: boolean;
              fallbackReason?: string;
              modelUsed?: string;
              message?: string;
            };
            try {
              payload = JSON.parse(raw);
            } catch {
              continue;
            }

            if (payload.type === 'error') {
              throw new Error(payload.message || 'JARVIS 응답 오류가 발생했습니다.');
            }

            if (payload.type === 'query' && payload.query) {
              if (!collectedQueries.includes(payload.query)) {
                collectedQueries.push(payload.query);
                patchTurn((t) => ({ ...t, queries: [...collectedQueries] }));
              }
            } else if (payload.type === 'source' && payload.source) {
              if (!seenUrls.has(payload.source.url)) {
                seenUrls.add(payload.source.url);
                collectedSources.push(payload.source);
                patchTurn((t) => ({ ...t, sources: [...collectedSources], searchGrounded: true }));
              }
            } else if (payload.type === 'search_fallback') {
              searchFallback = true;
              fallbackReason = payload.reason;
              fallbackSearchUrl =
                payload.searchUrl || `https://www.google.com/search?q=${encodeURIComponent(prompt)}`;
              const conciseMsg = '실시간 검색 결과 페이지를 엽니다.';
              speakText(conciseMsg);
              const opened = tryOpenExternalUrl(fallbackSearchUrl);
              setLinkBanner({
                url: fallbackSearchUrl,
                label: '방금 연 사이트 다시 열기',
                title: conciseMsg,
                blocked: !opened,
              });
              patchTurn((t) => ({
                ...t,
                text: conciseMsg,
                isStreaming: false,
                searchFallback: true,
                fallbackReason,
                fallbackSearchUrl,
              }));
              await reader.cancel().catch(() => {});
              finishChat('completed');
              return;
            } else if (payload.type === 'delta' && payload.text) {
              fullText += payload.text;
              patchTurn((t) => ({ ...t, text: fullText, isStreaming: true }));
            } else if (payload.type === 'done') {
              searchGrounded = Boolean(payload.searchGrounded);
              if (payload.searchFallback) {
                searchFallback = true;
                fallbackReason = payload.fallbackReason || fallbackReason;
              }
              patchTurn((t) => ({
                ...t,
                text: (payload.answer || fullText).trim(),
                isStreaming: false,
                queries: collectedQueries,
                sources: collectedSources,
                searchGrounded,
                searchFallback,
                fallbackReason,
                fallbackSearchUrl,
                modelUsed: payload.modelUsed,
              }));
            }
          }
        }

        const finalAnswer = fullText.trim();
        patchTurn((t) => ({
          ...t,
          text: finalAnswer || t.text,
          isStreaming: false,
        }));

        if (finalAnswer) {
          speakText(finalAnswer);
        }
        finishChat('completed');
      } catch (err) {
        if (controller.signal.aborted) {
          patchTurn((t) => ({ ...t, isStreaming: false }));
          finishChat('idle');
          return;
        }
        const msg = err instanceof Error ? err.message : '응답 처리 중 오류가 발생했습니다.';
        const isQuotaOrTimeout = /429|한도|quota|timeout|타임아웃|시간\s*초과|rate\s*limit/i.test(msg);
        if (isQuotaOrTimeout) {
          const fallbackUrl = `https://www.google.com/search?q=${encodeURIComponent(prompt)}`;
          const conciseMsg = '실시간 검색 결과 페이지를 엽니다.';
          speakText(conciseMsg);
          const opened = tryOpenExternalUrl(fallbackUrl);
          setLinkBanner({
            url: fallbackUrl,
            label: '방금 연 사이트 다시 열기',
            title: conciseMsg,
            blocked: !opened,
          });
          patchTurn((t) => ({
            ...t,
            text: conciseMsg,
            isStreaming: false,
            searchFallback: true,
            fallbackSearchUrl: fallbackUrl,
          }));
          finishChat('completed');
          return;
        }
        patchTurn((t) => ({
          ...t,
          text: msg,
          isStreaming: false,
          isError: true,
        }));
        finishChat('error');
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
      }
    },
    [
      clearWakeTimers,
      executeCommand,
      inputValue,
      speakText,
      stopSpeaking,
      stopWakeListener,
    ]
  );

  sendDirectGeminiRef.current = sendPrompt;
  executeCommandRef.current = sendPrompt;

  const handleStop = useCallback(() => {
    clearSimTimers();
    abortRef.current?.abort();
    approvalResolverRef.current?.(false);
    approvalResolverRef.current = null;
    stopSpeaking();
    isExecutingRef.current = false;
    setIsExecuting(false);
    if (wakeModeEnabledRef.current) {
      setStatus('standby');
      startWakeListenerRef.current();
    } else {
      setStatus('idle');
    }
  }, [clearSimTimers, stopSpeaking]);

  const handleToggleListening = useCallback(() => {
    if (isListening) {
      manualRecognitionRef.current?.stop();
      isListeningRef.current = false;
      setIsListening(false);
      setInterimTranscript('');
      setStatus(wakeModeEnabledRef.current ? 'standby' : 'idle');
      if (wakeModeEnabledRef.current) {
        window.setTimeout(() => startWakeListenerRef.current(), 250);
      }
      return;
    }

    setSpeechNotice(null);
    const SpeechRecognitionCtor = getSpeechRecognitionCtor();
    if (!SpeechRecognitionCtor) {
      setSpeechNotice('이 브라우저는 음성 인식을 지원하지 않습니다. 텍스트 입력을 이용해 주세요.');
      return;
    }

    stopWakeListener();
    wakeActiveRef.current = false;
    setWakePromptBanner(null);
    stopSpeaking();
    if (isExecutingRef.current) {
      abortRef.current?.abort();
      isExecutingRef.current = false;
      setIsExecuting(false);
    }

    const recognition = new SpeechRecognitionCtor();
    recognition.lang = 'ko-KR';
    recognition.continuous = false;
    recognition.interimResults = true;
    manualRecognitionRef.current = recognition;

    let finalText = '';
    recognition.onresult = (event: SpeechRecognitionEventLike) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        if (res.isFinal) finalText += res[0].transcript;
        else interim += res[0].transcript;
      }
      setInterimTranscript(interim || finalText);
    };

    recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
      if (event.error === 'not-allowed') {
        setSpeechNotice('마이크 접근 권한이 거부되었습니다.');
      } else if (event.error !== 'aborted' && event.error !== 'no-speech') {
        setSpeechNotice(`음성 인식 오류: ${event.error}`);
      }
      isListeningRef.current = false;
      setIsListening(false);
      setInterimTranscript('');
      setStatus(wakeModeEnabledRef.current ? 'standby' : 'idle');
      if (wakeModeEnabledRef.current) {
        window.setTimeout(() => startWakeListenerRef.current(), 350);
      }
    };

    recognition.onend = () => {
      manualRecognitionRef.current = null;
      isListeningRef.current = false;
      setIsListening(false);
      const cleaned = finalText.trim();
      setInterimTranscript('');
      if (cleaned) {
        const m = cleaned.match(WAKE_WORD_REGEX);
        const cmd = m && m[2].trim() ? m[2].trim() : cleaned;
        setInputValue(cmd);
        void executeCommandRef.current(cmd);
      } else if (wakeModeEnabledRef.current) {
        setStatus('standby');
        window.setTimeout(() => startWakeListenerRef.current(), 300);
      } else {
        setStatus((prev) => (prev === 'listening' ? 'idle' : prev));
      }
    };

    try {
      recognition.start();
      isListeningRef.current = true;
      setIsListening(true);
      setActiveRunId(null);
      setShowDetails(false);
      setIsPinned(false);
      setOverlayOpen(false);
      setChatViewOpen(true);
      setStatus('listening');
    } catch {
      window.setTimeout(() => {
        try {
          recognition.start();
          isListeningRef.current = true;
          setIsListening(true);
          setStatus('listening');
        } catch {
          setSpeechNotice('음성 인식을 시작하지 못했습니다. 마이크 권한을 확인해 주세요.');
        }
      }, 120);
    }
  }, [isListening, stopSpeaking, stopWakeListener]);

  const handleReset = useCallback(() => {
    clearSimTimers();
    handleStop();
    setRuns([]);
    setChatTurns([]);
    setSelectedTurnId(null);
    setChatViewOpen(false);
    setActiveRunId(null);
    setOverlayOpen(false);
    setIsClosingOverlay(false);
    setIsPinned(false);
    setShowDetails(false);
    setAutoDismissLeft(null);
    setSpeechNotice(null);
    setInterimTranscript('');
    setMonitorOpen(false);
  }, [clearSimTimers, handleStop]);

  /**
   * Plays a clearly labeled [시뮬레이션] 4-source parallel split-scan demo
   * so users can preview live streaming rows, connector highlights, and evidence replay.
   */
  const runSimulationDemo = useCallback(() => {
    if (isExecutingRef.current) return;
    clearSimTimers();

    const runId = `sim-${Date.now()}`;
    setActiveRunId(runId);
    setIsPinned(false);
    setShowDetails(false);
    openOverlay();
    if (typeof window !== 'undefined' && window.innerWidth >= 1100) {
      setMonitorOpen(true);
    }

    setRuns((prev) => [
      ...prev,
      {
        id: runId,
        prompt: '최신 AI 에이전트 트렌드와 관련 메일·일정·자료 교차 조사 (미리보기)',
        startedAt: nowTimeLabel(),
        finalSummary: '',
        isStreamingSummary: false,
        isSimulated: true,
        investigationEvents: [],
        sourceMonitors: createInitialSourceMonitors(),
        evidence: [],
        steps: [
          {
            id: `${runId}-web`,
            index: 1,
            title: '구글 웹 검색 (시뮬레이션)',
            service: 'web',
            action: 'web_search',
            status: 'running',
            reasoning: '외부 최신 동향 샘플 스트림을 시뮬레이션합니다.',
            params: { query: '최신 AI 에이전트 트렌드' },
            logs: ['[시뮬레이션] 병렬 스캔 시작'],
            timestamp: nowTimeLabel(),
          },
          {
            id: `${runId}-gmail`,
            index: 2,
            title: 'Gmail 탐색 (시뮬레이션)',
            service: 'gmail',
            action: 'gmail_list',
            status: 'running',
            reasoning: '필터 조건에 매칭된 메일 요약 표시 흐름을 시뮬레이션합니다.',
            params: { query: 'from:팀장 OR subject:회의' },
            logs: ['[시뮬레이션] 메일함 스캔 시작'],
            timestamp: nowTimeLabel(),
          },
          {
            id: `${runId}-cal`,
            index: 3,
            title: 'Calendar 조회 (시뮬레이션)',
            service: 'calendar',
            action: 'calendar_list',
            status: 'running',
            reasoning: '일정 범위 스캔 체크 표시 흐름을 시뮬레이션합니다.',
            params: { range: '이번 주' },
            logs: ['[시뮬레이션] 캘린더 조회 시작'],
            timestamp: nowTimeLabel(),
          },
          {
            id: `${runId}-drv`,
            index: 4,
            title: 'Drive 조회 (시뮬레이션)',
            service: 'drive',
            action: 'drive_list',
            status: 'running',
            reasoning: '문서 파일 목록 스캔 체크 흐름을 시뮬레이션합니다.',
            params: { query: 'AI 에이전트' },
            logs: ['[시뮬레이션] 드라이브 조회 시작'],
            timestamp: nowTimeLabel(),
          },
        ],
      },
    ]);

    setIsExecuting(true);
    isExecutingRef.current = true;
    setStatus('executing');

    const schedule = (ms: number, fn: () => void) => {
      simTimersRef.current.push(window.setTimeout(fn, ms));
    };

    schedule(100, () => {
      patchSourceMonitor(runId, 'web', { status: 'scanning', isReal: false, queryLabel: 'query: "최신 AI 에이전트 트렌드"', count: 0 });
      patchSourceMonitor(runId, 'gmail', { status: 'scanning', isReal: false, queryLabel: 'from:팀장 OR subject:회의', count: 0 });
      patchSourceMonitor(runId, 'calendar', { status: 'scanning', isReal: false, queryLabel: '이번 주 일정 범위', count: 0 });
      patchSourceMonitor(runId, 'drive', { status: 'scanning', isReal: false, queryLabel: 'name contains "AI"', count: 0 });

      appendInvestigationEvent(runId, { source: 'web', kind: 'query', label: 'query: "최신 AI 에이전트 트렌드"', isReal: false });
      appendInvestigationEvent(runId, { source: 'gmail', kind: 'filter', label: 'filter: from:팀장 OR subject:회의', isReal: false });
    });

    schedule(650, () => {
      patchSourceMonitor(runId, 'gmail', { status: 'scanning', isReal: false, count: 1, lastMessage: '스캔 48건' });
      appendInvestigationEvent(runId, { source: 'gmail', kind: 'scan_progress', label: '스캔한 메일 48건 (시뮬레이션 샘플)', isReal: false });
      appendInvestigationEvent(runId, { source: 'calendar', kind: 'calendar_event', label: 'AI 제품 전략 주간 회의', meta: '수 14:00', checked: true, isReal: false });
      patchSourceMonitor(runId, 'calendar', { status: 'scanning', isReal: false, count: 1 });
      appendEvidence(runId, { id: `${runId}-e-cal1`, source: 'calendar', title: 'AI 제품 전략 주간 회의', subtitle: '수요일 14:00 (시뮬레이션 예시)', isReal: false });
    });

    schedule(1200, () => {
      appendInvestigationEvent(runId, { source: 'web', kind: 'source', label: '멀티 에이전트 워크플로우 아키텍처 동향', meta: 'example-research.dev', isReal: false });
      appendInvestigationEvent(runId, { source: 'drive', kind: 'drive_file', label: 'Q4_AI_에이전트_기획안.pdf', meta: '최근 수정', checked: true, isReal: false });
      patchSourceMonitor(runId, 'web', { status: 'scanning', isReal: false, count: 1 });
      patchSourceMonitor(runId, 'drive', { status: 'scanning', isReal: false, count: 1 });
      appendEvidence(runId, { id: `${runId}-e-drv1`, source: 'drive', title: 'Q4_AI_에이전트_기획안.pdf', subtitle: '시뮬레이션 예시 문서', isReal: false });
    });

    schedule(1750, () => {
      appendInvestigationEvent(runId, { source: 'gmail', kind: 'email_match', label: 'Re: 다음 주 AI 에이전트 PoC 회의 안건', meta: '팀장 (예시)', detail: '핵심 요약: 멀티 소스 자동화 데모 범위 논의 요청', isReal: false });
      appendInvestigationEvent(runId, { source: 'web', kind: 'excerpt', label: '“도구 호출과 근거 검증(grounding)을 결합한 하이브리드 에이전트 채택이 빠르게 늘고 있습니다.”', meta: '발췌 예시', isReal: false });
      patchSourceMonitor(runId, 'gmail', { status: 'scanning', isReal: false, count: 2 });
      appendEvidence(runId, { id: `${runId}-e-mail1`, source: 'gmail', title: 'Re: 다음 주 AI 에이전트 PoC 회의 안건', subtitle: '팀장 (시뮬레이션 예시)', excerpt: '멀티 소스 자동화 데모 범위 논의 요청', isReal: false });
      appendEvidence(runId, { id: `${runId}-e-web1`, source: 'web', title: '멀티 에이전트 워크플로우 아키텍처 동향', subtitle: 'example-research.dev (시뮬레이션)', excerpt: '도구 호출과 근거 검증을 결합한 하이브리드 에이전트 채택 확대', isReal: false });
    });

    schedule(2350, () => {
      appendInvestigationEvent(runId, { source: 'calendar', kind: 'calendar_event', label: 'PoC 데모 리허설', meta: '금 10:30', checked: true, isReal: false });
      appendInvestigationEvent(runId, { source: 'drive', kind: 'drive_file', label: '에이전트_평가체크리스트.txt', meta: '최근 수정', checked: true, isReal: false });
      patchSourceMonitor(runId, 'web', { status: 'done', isReal: false, count: 1 });
      patchSourceMonitor(runId, 'gmail', { status: 'done', isReal: false, count: 2 });
      patchSourceMonitor(runId, 'calendar', { status: 'done', isReal: false, count: 2 });
      patchSourceMonitor(runId, 'drive', { status: 'done', isReal: false, count: 2 });

      patchStep(runId, `${runId}-web`, (s) => ({ ...s, status: 'completed', logs: [...s.logs, '완료 (시뮬레이션)'] }));
      patchStep(runId, `${runId}-gmail`, (s) => ({ ...s, status: 'completed', logs: [...s.logs, '완료 (시뮬레이션)'] }));
      patchStep(runId, `${runId}-cal`, (s) => ({ ...s, status: 'completed', logs: [...s.logs, '완료 (시뮬레이션)'] }));
      patchStep(runId, `${runId}-drv`, (s) => ({ ...s, status: 'completed', logs: [...s.logs, '완료 (시뮬레이션)'] }));

      setRuns((prev) =>
        prev.map((r) =>
          r.id === runId
            ? {
                ...r,
                finalSummary:
                  '[시뮬레이션 미리보기] 4개 소스(구글 웹 검색·Gmail·Calendar·Drive)를 병렬로 스캔하는 화면 흐름을 시연했습니다. 실제 명령을 입력하시면 실시간 웹 검색 grounding 메타데이터와 실제 Google 계정 응답이 [실제 조회]로 표시됩니다.',
                isStreamingSummary: false,
              }
            : r
        )
      );
      isExecutingRef.current = false;
      setIsExecuting(false);
      setStatus('completed');
    });
  }, [appendEvidence, appendInvestigationEvent, clearSimTimers, openOverlay, patchSourceMonitor, patchStep]);

  if (isCheckingAuth) {
    return (
      <main className="jarvis-ambient min-h-screen w-full flex items-center justify-center text-[#00F0FF]">
        <div className="flex items-center gap-3 text-sm">
          <Loader2 className="w-5 h-5 animate-spin" />
          <span>연결 상태 확인 중...</span>
        </div>
      </main>
    );
  }

  if (needsAuth) {
    return (
      <SignedOutScreen
        onSignIn={handleLogin}
        onEnterGuest={handleEnterGuestMode}
        isSigningIn={isLoggingIn}
        notice={authNotice}
      />
    );
  }

  const timeText = clockNow.toLocaleTimeString('ko-KR', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const dateText = clockNow.toLocaleDateString('ko-KR', {
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  });

  return (
    <div className="jarvis-ambient h-screen w-screen overflow-hidden flex flex-col text-slate-100 relative">
      <TopBar
        userEmail={user?.email || ''}
        isGuestMode={isGuestMode}
        activeServices={activeServices}
        workspaceConnected={Boolean(accessToken)}
        isReconnecting={isReconnecting}
        ttsEnabled={ttsEnabled}
        monitorOpen={monitorOpen}
        monitorActiveCount={monitorActiveCount}
        memoryCount={memories.filter((m) => !m.isDefault).length}
        onOpenMemory={() => setMemoryOpen(true)}
        onReconnectWorkspace={handleReconnectWorkspace}
        onToggleMonitor={() => setMonitorOpen((prev) => !prev)}
        onToggleTts={() => {
          setTtsEnabled((prev) => {
            if (prev) stopSpeaking();
            return !prev;
          });
        }}
        onReset={handleReset}
        onLogout={handleLogout}
      />

      {chatViewOpen ? (
        <GeminiSplitView
          status={status}
          turns={chatTurns}
          selectedTurnId={selectedTurnId}
          interimTranscript={interimTranscript}
          wakePromptBanner={wakePromptBanner}
          onSelectTurn={setSelectedTurnId}
          onSpeakTurn={(text) => speakText(text)}
          onStopSpeaking={stopSpeaking}
          onOpenLinkedRun={(runId) => {
            setActiveRunId(runId);
            setIsPinned(true);
            setShowDetails(false);
            openOverlay();
          }}
          onApproveAgentCall={(turnId, callId) => {
            let approvedSummary = '';
            setChatTurns((prev) =>
              prev.map((turn) => {
                if (turn.id !== turnId || !turn.agentCalls) return turn;
                const updatedCalls = turn.agentCalls.map((call) => {
                  if (call.id !== callId) return call;
                  approvedSummary = call.label.replace(' (승인 대기)', '');
                  return {
                    ...call,
                    status: 'completed' as const,
                    summary: `${call.summary} · 승인 완료(시뮬레이션)`,
                    result: { ...(call.result || {}), approvedAt: new Date().toISOString(), status: 'approved_simulated' },
                  };
                });
                return { ...turn, agentCalls: updatedCalls };
              })
            );
            setStatus('completed');
            if (approvedSummary) {
              speakText(`${approvedSummary} 요청이 승인되어 처리했습니다.`);
            }
          }}
          onCancelAgentCall={(turnId, callId) => {
            setChatTurns((prev) =>
              prev.map((turn) => {
                if (turn.id !== turnId || !turn.agentCalls) return turn;
                return {
                  ...turn,
                  agentCalls: turn.agentCalls.map((call) =>
                    call.id === callId
                      ? { ...call, status: 'cancelled' as const, summary: `${call.summary} · 취소됨` }
                      : call
                  ),
                };
              })
            );
            setStatus('completed');
            speakText('요청을 취소했습니다.');
          }}
          onNewChat={() => {
            handleStop();
            setChatTurns([]);
            setSelectedTurnId(null);
          }}
          onBackToStandby={() => setChatViewOpen(false)}
          onSuggestPrompt={(q) => void sendPrompt(q)}
        />
      ) : (
        /* Minimal Echo Show Ambient Standby Screen */
        <main className="flex-1 min-h-0 flex flex-col items-center justify-center px-6 text-center select-none">
          <div className="flex flex-col items-center gap-6">
            <div>
              <p className="font-[var(--font-display)] text-6xl sm:text-7xl md:text-8xl font-semibold tracking-tight text-white/95 tabular-nums leading-none">
                {timeText}
              </p>
              <p className="mt-2.5 text-sm sm:text-base text-slate-400 tracking-wide">
                {dateText}
              </p>
            </div>

            <AudioVisualizer status={overlayOpen ? 'idle' : status} size={220} hideLabel />

            <div className="space-y-2">
              <p className="text-lg sm:text-xl font-medium text-cyan-100/90 tracking-tight">
                {wakeModeEnabled ? '“자비스” 호출 대기 중' : '자비스를 불러보세요'}
              </p>
              <p className="text-xs sm:text-sm text-slate-500">
                {wakeModeEnabled
                  ? '음성으로 질문하면 답을 말해주고, 옆에 검색 결과를 바로 띄워드립니다'
                  : '하단의 호출 대기 스위치를 켜거나 마이크·입력창으로 질문하세요'}
              </p>
            </div>

            {chatTurns.length > 0 && !overlayOpen && (
              <button
                type="button"
                onClick={() => setChatViewOpen(true)}
                className="mt-1 flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium text-[#00F0FF]/90 bg-[#00F0FF]/8 border border-[#00F0FF]/25 hover:border-[#00F0FF]/55 hover:bg-[#00F0FF]/14 transition-colors cursor-pointer"
              >
                <History className="w-3.5 h-3.5" />
                <span>이전 대화 이어가기</span>
              </button>
            )}
          </div>

          {/* Corner Local History Button (last 20 runs) */}
          <button
            type="button"
            onClick={() => setHistoryOpen(true)}
            title="지난 탐색 기록 및 JSON 스냅샷"
            className="fixed left-4 bottom-24 sm:bottom-20 z-20 inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium text-slate-300 bg-[#071224]/85 border border-[#00F0FF]/22 hover:border-[#00F0FF]/55 hover:text-[#00F0FF] backdrop-blur-md transition-colors cursor-pointer"
          >
            <History className="w-3.5 h-3.5" />
            <span className="tabular-nums">기록 {runs.length}</span>
          </button>
        </main>
      )}

      {/* Echo Show Pop-Up Live Execution Overlay */}
      <ExecutionOverlay
        visible={overlayOpen}
        isClosing={isClosingOverlay}
        status={status}
        run={activeRun}
        capturedCommand={capturedCommand}
        interimTranscript={interimTranscript}
        wakePromptBanner={wakePromptBanner}
        isPinned={isPinned}
        showDetails={showDetails}
        monitorOpen={monitorOpen}
        autoDismissLeft={autoDismissLeft}
        autoDismissTotal={AUTO_DISMISS_SECONDS}
        deviceWebhookUrl={deviceWebhookUrl}
        onDeviceWebhookUrlChange={handleDeviceWebhookUrlChange}
        onWebViewerFallback={(fallbackRunId, url, reason) => {
          appendInvestigationEvent(fallbackRunId, {
            source: 'web',
            kind: 'fallback',
            label: '미니 웹 뷰어 차단/지연 → 요약 카드 + 새 탭 열기 자동 전환',
            detail: reason,
            url,
            isReal: false,
          });
          setRuns((prev) =>
            prev.map((r) => {
              if (r.id !== fallbackRunId) return r;
              const prevChecks = r.verification?.checks ?? [];
              const alreadyLogged = prevChecks.some((c) => c.id === 'chk-iframe-fallback');
              const checks = alreadyLogged
                ? prevChecks
                : [
                    ...prevChecks,
                    {
                      id: 'chk-iframe-fallback',
                      label: '미니 웹 뷰어 임베드 점검',
                      status: 'fallback' as const,
                      detail: reason,
                    },
                  ];
              return {
                ...r,
                verification: r.verification
                  ? { ...r.verification, badge: 'Fallback', summary: '임베드 차단 감지 · 요약 카드 우회', checks }
                  : r.verification,
              };
            })
          );
        }}
        onRunProactiveAction={(action: ProactiveAction) => {
          if (action.kind === 'command' && action.command) {
            void executeCommand(action.command);
          }
        }}
        onTogglePin={() => setIsPinned((p) => !p)}
        onToggleDetails={() => {
          setShowDetails((prev) => {
            const next = !prev;
            if (next) setIsPinned(true);
            return next;
          });
        }}
        onToggleMonitor={() => setMonitorOpen((prev) => !prev)}
        onClose={() => {
          if (status === 'awaiting_approval') {
            handleCancelStep();
          }
          clearWakeTimers();
          wakeActiveRef.current = false;
          closeOverlaySmooth();
        }}
        onApprove={handleApproveStep}
        onCancel={handleCancelStep}
      />

      {/* Local 20-Run History Drawer */}
      <HistoryDrawer
        open={historyOpen}
        runs={runs}
        onClose={() => setHistoryOpen(false)}
        onSelectRun={(id) => {
          setActiveRunId(id);
          setIsPinned(true);
          setShowDetails(false);
          openOverlay();
        }}
        onDeleteRun={(id) => {
          setRuns((prev) => prev.filter((r) => r.id !== id));
          if (activeRunId === id) {
            setActiveRunId(null);
            closeOverlaySmooth();
          }
        }}
        onClearAll={() => {
          setRuns([]);
          setActiveRunId(null);
          closeOverlaySmooth();
        }}
      />

      {/* Side Investigation Live Monitor */}
      <InvestigationSideMonitor
        open={monitorOpen}
        run={activeRun}
        onClose={() => setMonitorOpen(false)}
        onRunSimulationDemo={runSimulationDemo}
        isBusy={isExecuting}
      />

      {/* Persistent Long-Term Memory Drawer */}
      <MemoryDrawer
        open={memoryOpen}
        memories={memories}
        onClose={() => setMemoryOpen(false)}
        onAddMemory={(category: MemoryCategory, key: string, value: string) => {
          const { next } = applyMemoryOperation(memoriesRef.current, 'save', category, key, value);
          memoriesRef.current = next;
          setMemories(next);
        }}
        onDeleteMemory={(id: string) => {
          const next = memoriesRef.current.filter((m) => m.id !== id || m.isDefault);
          saveUserMemories(next);
          memoriesRef.current = next;
          setMemories(next);
        }}
      />

      <InstantHudBar
        timerRemainingSec={timerRemainingSec}
        timerTotalSec={timerTotalSec}
        timerLabel={timerLabel}
        timerFinished={timerFinished}
        onCancelTimer={() => {
          setTimerRemainingSec(null);
          setTimerTotalSec(0);
          setTimerLabel('');
          setTimerFinished(false);
        }}
        linkBanner={linkBanner}
        onDismissLinkBanner={() => setLinkBanner(null)}
      />

      <CommandBar
        status={status}
        inputValue={inputValue}
        interimTranscript={interimTranscript}
        capturedCommand={capturedCommand}
        wakeModeEnabled={wakeModeEnabled}
        wakePromptBanner={wakePromptBanner}
        isListening={isListening}
        isBusy={isExecuting}
        speechSupported={speechSupported}
        speechNotice={speechNotice}
        onInputChange={setInputValue}
        onSubmit={sendPrompt}
        onStop={handleStop}
        onToggleListening={handleToggleListening}
        onToggleWakeMode={handleToggleWakeMode}
        onTriggerWakeTest={() => triggerWakeActivation('', true)}
        onCancelAwakened={() => {
          clearWakeTimers();
          closeOverlaySmooth();
          returnToRestStatus();
        }}
      />
    </div>
  );
}
