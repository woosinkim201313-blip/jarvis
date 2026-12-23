import type {
  EvidenceItem,
  ExecutionRun,
  ProactiveAction,
  TimelineStep,
  VerificationCheck,
  VerificationReport,
} from '../types';

export const RUN_HISTORY_STORAGE_KEY = 'jarvis_run_history_v1';
export const MAX_RUN_HISTORY = 20;

export function loadRunHistory(): ExecutionRun[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RUN_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is ExecutionRun =>
          Boolean(item && typeof item === 'object' && typeof item.id === 'string' && typeof item.prompt === 'string')
      )
      .slice(-MAX_RUN_HISTORY)
      .map((item) => ({
        ...item,
        isStreamingSummary: false,
      }));
  } catch {
    return [];
  }
}

export function saveRunHistory(runs: ExecutionRun[]): void {
  if (typeof window === 'undefined') return;
  try {
    // Only persist finalized/non-simulated runs (or all completed runs, strictly excluding tokens).
    const trimmed = runs
      .filter((r) => !r.isStreamingSummary && (r.finalSummary || r.steps.length > 0))
      .slice(-MAX_RUN_HISTORY)
      .map((r) => ({
        id: r.id,
        prompt: r.prompt,
        startedAt: r.startedAt,
        phase: r.phase,
        verification: r.verification,
        searchTracks: r.searchTracks,
        proactiveActions: r.proactiveActions,
        steps: r.steps.map((s) => ({
          ...s,
          // Guard payload size so localStorage stays well under quota
          logs: s.logs.slice(-20),
        })),
        finalSummary: r.finalSummary,
        isStreamingSummary: false,
        investigationEvents: r.investigationEvents.slice(-50),
        sourceMonitors: r.sourceMonitors,
        evidence: r.evidence.slice(0, 24),
        isSimulated: r.isSimulated,
      }));
    window.localStorage.setItem(RUN_HISTORY_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota or sandbox errors
  }
}

export function buildDebugSnapshot(run: ExecutionRun): string {
  const snapshot = {
    schema: 'jarvis_execution_snapshot_v1',
    id: run.id,
    startedAt: run.startedAt,
    prompt: run.prompt,
    phase: run.phase ?? 'verify',
    verification: run.verification ?? null,
    searchTracks: run.searchTracks?.map((t) => ({
      id: t.label,
      query: t.query,
      status: t.status,
      elapsedMs: t.elapsedMs,
      evidenceCount: t.evidenceCount,
      fallbackReason: t.fallbackReason,
    })),
    steps: run.steps.map((s) => ({
      id: s.id,
      index: s.index,
      title: s.title,
      service: s.service,
      action: s.action,
      status: s.status,
      params: s.params,
      resultText: s.resultText,
      timestamp: s.timestamp,
    })),
    evidence: run.evidence.map((e) => ({
      source: e.source,
      title: e.title,
      url: e.url,
      isReal: e.isReal,
    })),
    proactiveActions: run.proactiveActions ?? [],
    summary: run.finalSummary,
    isSimulated: Boolean(run.isSimulated),
  };
  return JSON.stringify(snapshot, null, 2);
}

export function decomposeSearchQueries(
  primaryQuery: string,
  rawSubQueries?: unknown
): string[] {
  const result: string[] = [];
  const pushUnique = (val: string) => {
    const cleaned = val.trim().replace(/\s+/g, ' ');
    if (!cleaned) return;
    if (result.some((existing) => existing.toLowerCase() === cleaned.toLowerCase())) return;
    result.push(cleaned);
  };

  if (Array.isArray(rawSubQueries)) {
    for (const q of rawSubQueries) {
      if (typeof q === 'string') pushUnique(q);
      if (result.length >= 3) break;
    }
  }

  pushUnique(primaryQuery);

  // If the planner only gave 1 query for a broad/multi-word request, add 2 light angles
  // without overflowing 3 tracks. Only split if user query looks exploratory.
  if (result.length === 1 && primaryQuery.trim().length >= 6) {
    const base = primaryQuery.trim();
    if (/맛집|카페|식당|추천|장소|가볼만한|여행/.test(base)) {
      pushUnique(`${base} 리뷰 평점`);
      pushUnique(`${base} 위치 영업시간`);
    } else if (/트렌드|뉴스|최신|전망|동향|이슈|비교/.test(base)) {
      pushUnique(`${base} 핵심 요약`);
    }
  }

  return result.slice(0, 3);
}

function getTimeContext(): { period: 'morning' | 'afternoon' | 'evening'; label: string } {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return { period: 'morning', label: '아침' };
  if (hour >= 12 && hour < 18) return { period: 'afternoon', label: '오후' };
  return { period: 'evening', label: '저녁' };
}

export function buildProactiveActions(
  prompt: string,
  steps: TimelineStep[],
  evidence: EvidenceItem[],
  summary: string
): ProactiveAction[] {
  const time = getTimeContext();
  const actions: ProactiveAction[] = [];
  const hasAction = (a: string) => steps.some((s) => s.action === a);
  const firstWeb = evidence.find((e) => e.source === 'web' && e.url && /^https?:\/\//i.test(e.url));
  const cleanPrompt = prompt.trim().slice(0, 48);

  if (/맛집|식당|카페|술집|레스토랑|브런치|밥집/.test(prompt)) {
    const placeQuery = encodeURIComponent(prompt.replace(/찾아줘|알려줘|검색해줘|추천해줘/g, '').trim() || prompt);
    actions.push({
      id: 'pa-map',
      label: '길찾기 링크 열기',
      kind: 'link',
      url: `https://map.naver.com/p/search/${placeQuery}`,
      reason: '지도에서 바로 위치와 동선을 확인합니다.',
    });
    actions.push({
      id: 'pa-share',
      label: '친구에게 공유 초안',
      kind: 'copy_draft',
      draftText: `[${cleanPrompt}]\n${summary.slice(0, 200)}${firstWeb?.url ? `\n참고: ${firstWeb.url}` : ''}\n오늘 ${time.label}에 여기 어때?`,
      reason: '메신저에 바로 붙여넣을 수 있도록 복사합니다.',
    });
    return actions;
  }

  if (hasAction('calendar_list') || hasAction('calendar_create')) {
    actions.push({
      id: 'pa-alarm',
      label: time.period === 'evening' ? '내일 오전 7시 알람' : '다음 일정 전 알림',
      kind: 'command',
      command: time.period === 'evening' ? '내일 오전 7시 알람 맞춰줘' : '30분 뒤 타이머 맞춰줘',
      reason: `${time.label} 시간대에 맞춘 알림 루틴`,
    });
    actions.push({
      id: 'pa-save-cal',
      label: '일정 요약 Drive 저장',
      kind: 'command',
      command: `방금 확인한 일정 요약을 드라이브 파일로 저장해줘`,
      reason: '브리핑 내용을 보관용 텍스트 파일로 남깁니다.',
    });
    return actions;
  }

  if (hasAction('gmail_list') || hasAction('gmail_send')) {
    actions.push({
      id: 'pa-reply-draft',
      label: '답장 초안 복사',
      kind: 'copy_draft',
      draftText: `안녕하세요,\n\n보내주신 내용 잘 확인했습니다.\n${summary.slice(0, 140)}\n\n확인 후 다시 회신드리겠습니다.\n감사합니다.`,
      reason: '바로 붙여넣을 수 있는 정중한 회신 초안',
    });
    actions.push({
      id: 'pa-check-cal',
      label: '관련 일정 확인',
      kind: 'command',
      command: '이번 주 일정 확인해줘',
      reason: '메일 내용과 겹치는 일정이 있는지 교차 점검합니다.',
    });
    return actions;
  }

  if (hasAction('device_action')) {
    actions.push({
      id: 'pa-cal-follow',
      label: time.period === 'evening' ? '내일 일정 미리 보기' : '오늘 일정 확인',
      kind: 'command',
      command: time.period === 'evening' ? '내일 일정 확인해줘' : '오늘 일정 확인해줘',
      reason: `${time.label} 루틴과 일정을 함께 확인합니다.`,
    });
    actions.push({
      id: 'pa-routine-copy',
      label: '실행 루틴 초안 복사',
      kind: 'copy_draft',
      draftText: `[J.A.R.V.I.S. ${time.label} 루틴]\n명령: ${prompt}\n상태: ${summary.slice(0, 160)}`,
      reason: '단축어/MacroDroid 메모용 초안을 복사합니다.',
    });
    return actions;
  }

  // Default: web search / drive / general
  actions.push({
    id: 'pa-save-note',
    label: '요약 Drive에 저장',
    kind: 'command',
    command: `다음 핵심 요약을 드라이브 메모 파일로 저장해줘: ${cleanPrompt}`,
    reason: '방금 찾은 결과를 보관합니다.',
  });
  actions.push({
    id: 'pa-share-default',
    label: time.period === 'morning' ? '아침 브리핑 공유 초안' : '핵심 내용 공유 초안',
    kind: 'copy_draft',
    draftText: `[${time.label} 브리핑: ${cleanPrompt}]\n${summary.slice(0, 220)}${firstWeb?.url ? `\n출처: ${firstWeb.url}` : ''}`,
    reason: '메신저/노트에 바로 붙여넣기',
  });
  return actions.slice(0, 2);
}

/**
 * Real Verify phase checking URL accessibility (via /api/check-embed),
 * Calendar overlap/time consistency, and fallback/error status.
 */
export async function verifyExecutionRun(params: {
  steps: TimelineStep[];
  evidence: EvidenceItem[];
  hasFallback: boolean;
  signal?: AbortSignal;
}): Promise<VerificationReport> {
  const { steps, evidence, hasFallback, signal } = params;
  const checks: VerificationCheck[] = [];

  const erroredSteps = steps.filter((s) => s.status === 'error');
  const cancelledSteps = steps.filter((s) => s.status === 'cancelled');

  // 1. Check Calendar event time sanity & overlaps
  const calStep = steps.find((s) => s.action === 'calendar_list' && Array.isArray(s.resultPreview));
  if (calStep) {
    const events = calStep.resultPreview as Array<{ summary?: string; start?: string; end?: string }>;
    const sorted = events
      .map((e) => ({
        summary: e.summary || '(제목 없음)',
        startMs: e.start ? Date.parse(e.start) : NaN,
        endMs: e.end ? Date.parse(e.end) : NaN,
      }))
      .filter((e) => !Number.isNaN(e.startMs))
      .sort((a, b) => a.startMs - b.startMs);

    let overlapPair: string | null = null;
    for (let i = 0; i < sorted.length - 1; i++) {
      const a = sorted[i];
      const b = sorted[i + 1];
      if (!Number.isNaN(a.endMs) && a.endMs > b.startMs) {
        overlapPair = `${a.summary} ↔ ${b.summary}`;
        break;
      }
    }

    checks.push({
      id: 'chk-cal-time',
      label: '캘린더 시간 일치/중복 점검',
      status: overlapPair ? 'warn' : 'pass',
      detail: overlapPair
        ? `겹치는 일정이 감지되었습니다: ${overlapPair}`
        : sorted.length > 0
          ? `조회된 일정 ${sorted.length}건의 시간 충돌이 없습니다.`
          : '조회된 일정이 없어 시간 충돌 점검을 건너뛰었습니다.',
    });
  }

  // 2. Check top web URL reachability / embed policy (max 2 real checks)
  const webUrls = evidence
    .filter((e) => e.source === 'web' && e.isReal && e.url && /^https?:\/\//i.test(e.url))
    .map((e) => e.url!)
    .slice(0, 2);

  if (webUrls.length > 0) {
    let reachableCount = 0;
    let blockedCount = 0;
    for (const url of webUrls) {
      try {
        const res = await fetch(`/api/check-embed?url=${encodeURIComponent(url)}`, { signal });
        if (res.ok) {
          const data = (await res.json()) as { embeddable?: boolean; reason?: string };
          if (data.embeddable) {
            reachableCount += 1;
          } else {
            blockedCount += 1;
          }
        } else {
          blockedCount += 1;
        }
      } catch {
        blockedCount += 1;
      }
    }

    checks.push({
      id: 'chk-web-urls',
      label: '출처 URL 열람 · 임베드 확인',
      status: reachableCount > 0 && blockedCount === 0 ? 'pass' : 'warn',
      detail:
        blockedCount > 0
          ? `확인한 URL ${webUrls.length}건 중 ${blockedCount}건은 보안 정책으로 요약 카드 + 새 탭 열기 경로를 준비했습니다.`
          : `출처 URL ${reachableCount}건 모두 미니 웹 뷰어 열람이 가능합니다.`,
    });
  }

  // 3. Fallback / Error / Cancel audit
  if (hasFallback) {
    checks.push({
      id: 'chk-fallback',
      label: '자동 우회(Fallback) 실행 여부',
      status: 'fallback',
      detail: '일부 도구 또는 웹뷰 제한이 감지되어 자동 우회 경로로 전환했습니다.',
    });
  } else if (erroredSteps.length > 0) {
    checks.push({
      id: 'chk-errors',
      label: '단계별 오류 점검',
      status: 'fallback',
      detail: `${erroredSteps.length}개 단계에서 오류가 발생해 대안 안내로 전환했습니다.`,
    });
  } else if (cancelledSteps.length > 0) {
    checks.push({
      id: 'chk-cancel',
      label: '안전 승인 상태',
      status: 'warn',
      detail: `${cancelledSteps.length}개 변경 작업이 사용자 취소로 안전하게 건너뛰어졌습니다.`,
    });
  } else {
    checks.push({
      id: 'chk-exec-ok',
      label: '실행 결과 정합성',
      status: 'pass',
      detail: `모든 단계(${steps.length}건)가 오류 없이 완료되었습니다.`,
    });
  }

  // Compute single-line reliability badge
  const badge: VerificationReport['badge'] =
    hasFallback || erroredSteps.length > 0
      ? 'Fallback'
      : checks.some((c) => c.status === 'warn')
        ? 'Partial'
        : 'Verified';

  const summary =
    badge === 'Verified'
      ? '출처 및 실행 결과 검증 완료'
      : badge === 'Partial'
        ? '일부 항목 확인 필요 · 요약 기반 안내'
        : '우회 경로 적용됨 · 수동 대안 제공';

  return {
    badge,
    summary,
    checks,
    verifiedAt: new Date().toLocaleTimeString('ko-KR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }),
  };
}
