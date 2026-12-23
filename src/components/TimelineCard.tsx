import { useState } from 'react';
import {
  AlertCircle,
  Ban,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  Globe,
  HardDrive,
  Loader2,
  Mail,
  ShieldAlert,
  Smartphone,
} from 'lucide-react';
import type { TimelineStep, WorkspaceService } from '../types';

interface TimelineCardProps {
  step: TimelineStep;
  onApprove: (stepId: string) => void;
  onCancel: (stepId: string) => void;
  approvalDisabled?: boolean;
}

const SERVICE_META: Record<WorkspaceService, { label: string; Icon: typeof Cpu }> = {
  system: { label: 'J.A.R.V.I.S. 코어', Icon: Cpu },
  web: { label: '구글 웹 검색', Icon: Globe },
  calendar: { label: 'Google Calendar', Icon: Calendar },
  gmail: { label: 'Gmail', Icon: Mail },
  drive: { label: 'Google Drive', Icon: HardDrive },
  device: { label: '기기 제어 · 루틴', Icon: Smartphone },
};

const STATUS_LABEL: Record<TimelineStep['status'], string> = {
  pending: '대기',
  running: '실행 중',
  awaiting_approval: '승인 대기',
  completed: '완료',
  cancelled: '취소됨',
  error: '오류',
};

export function TimelineCard({
  step,
  onApprove,
  onCancel,
  approvalDisabled,
}: TimelineCardProps) {
  const [expanded, setExpanded] = useState(step.status === 'awaiting_approval');
  const [copiedJson, setCopiedJson] = useState(false);
  const { label: serviceLabel, Icon: ServiceIcon } = SERVICE_META[step.service];

  const handleCopyStepJson = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const payload = {
      id: step.id,
      index: step.index,
      title: step.title,
      service: step.service,
      action: step.action,
      status: step.status,
      params: step.params,
      resultText: step.resultText,
      timestamp: step.timestamp,
    };
    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      setCopiedJson(true);
      window.setTimeout(() => setCopiedJson(false), 1600);
    } catch {
      // clipboard blocked
    }
  };

  const isApproval = step.status === 'awaiting_approval';
  const isRunning = step.status === 'running';
  const isError = step.status === 'error';
  const isCancelled = step.status === 'cancelled';
  const isDone = step.status === 'completed';

  const frameClass = isApproval
    ? 'border-amber-400/65 bg-amber-950/20 shadow-[0_0_28px_rgba(251,191,36,0.16)]'
    : isRunning
      ? 'border-[#00F0FF]/55 bg-[#0A1830]/85 shadow-[0_0_24px_rgba(0,240,255,0.14)]'
      : isError
        ? 'border-red-400/45 bg-red-950/25'
        : isCancelled
          ? 'border-slate-700/70 bg-[#0A1220]/70 opacity-85'
          : 'border-[#00F0FF]/16 bg-[#081224]/78 hover:border-[#00F0FF]/35';

  const statusColor = isApproval
    ? 'text-amber-300'
    : isRunning
      ? 'text-[#00F0FF]'
      : isDone
        ? 'text-teal-300'
        : isError
          ? 'text-red-300'
          : 'text-slate-400';

  const renderStatusIcon = () => {
    if (isRunning) return <Loader2 className="w-4 h-4 text-[#00F0FF] animate-spin shrink-0" />;
    if (isApproval) return <ShieldAlert className="w-4 h-4 text-amber-300 shrink-0" />;
    if (isDone) return <Check className="w-4 h-4 text-teal-300 shrink-0" />;
    if (isCancelled) return <Ban className="w-4 h-4 text-slate-400 shrink-0" />;
    if (isError) return <AlertCircle className="w-4 h-4 text-red-300 shrink-0" />;
    return <span className="w-2 h-2 rounded-full bg-slate-600 shrink-0" />;
  };

  return (
    <article className={`rounded-xl border transition-all duration-200 overflow-hidden ${frameClass}`}>
      {/* Clickable Step Header */}
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#00F0FF]"
        aria-expanded={expanded}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-6 flex items-center justify-center shrink-0">
            {renderStatusIcon()}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[11.5px] text-slate-400">
              <span className="font-mono tabular-nums text-[#00F0FF]/85">
                {step.index}단계
              </span>
              <span aria-hidden="true">·</span>
              <ServiceIcon className="w-3 h-3 shrink-0" />
              <span className="truncate">{serviceLabel}</span>
              <span aria-hidden="true">·</span>
              <span className={statusColor}>{STATUS_LABEL[step.status]}</span>
            </div>
            <h3 className="mt-0.5 text-sm font-semibold text-slate-100 truncate">
              {step.title}
            </h3>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span
            role="button"
            tabIndex={0}
            title="실행 JSON 복사"
            aria-label="실행 JSON 복사"
            onClick={handleCopyStepJson}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                void handleCopyStepJson(e as unknown as React.MouseEvent);
              }
            }}
            className="p-1.5 rounded-md text-slate-500 hover:text-[#00F0FF] hover:bg-[#00F0FF]/12 transition-colors cursor-pointer"
          >
            {copiedJson ? (
              <Check className="w-3.5 h-3.5 text-teal-300" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </span>
          <span className="hidden sm:inline text-[11px] font-mono tabular-nums text-slate-500">
            {step.timestamp}
          </span>
          {expanded ? (
            <ChevronDown className="w-4 h-4 text-slate-400" />
          ) : (
            <ChevronRight className="w-4 h-4 text-slate-400" />
          )}
        </div>
      </button>

      {/* Live Streaming Logs inside step */}
      {step.logs.length > 0 && (
        <div className="px-4 pb-3 pl-[52px] space-y-1">
          {step.logs.map((line, i) => (
            <p key={i} className="text-xs font-mono text-slate-300/90 leading-relaxed">
              {line}
            </p>
          ))}
        </div>
      )}

      {/* Safety Approval Card (Mandatory Pause Gate) */}
      {isApproval && (
        <div className="mx-4 mb-4 p-4 rounded-xl border border-amber-400/50 bg-[#1A1308]/85 space-y-3">
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="w-4 h-4 text-amber-300 mt-0.5 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-amber-200">
                실제 계정 변경 전 안전 승인이 필요합니다
              </p>
              <p className="mt-1 text-xs text-slate-200 leading-relaxed">
                {step.approvalSummary || '아래 파라미터로 Google Workspace 작업을 실행합니다.'}
              </p>
            </div>
          </div>

          <pre className="p-3 rounded-lg bg-[#080E1B]/95 border border-amber-400/20 text-[11.5px] font-mono text-cyan-100 overflow-x-auto leading-relaxed">
            {JSON.stringify(step.params, null, 2)}
          </pre>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={approvalDisabled}
              onClick={() => onCancel(step.id)}
              className="px-4 py-2 rounded-lg text-xs font-medium text-slate-200 bg-slate-800/90 border border-slate-600/70 hover:bg-slate-700 transition-colors cursor-pointer disabled:opacity-45"
            >
              취소
            </button>
            <button
              type="button"
              disabled={approvalDisabled}
              onClick={() => onApprove(step.id)}
              className="px-4 py-2 rounded-lg text-xs font-semibold text-[#06101E] bg-[#00F0FF] hover:bg-cyan-300 shadow-[0_0_18px_rgba(0,240,255,0.4)] transition-colors cursor-pointer disabled:opacity-45"
            >
              승인 및 실행
            </button>
          </div>
        </div>
      )}

      {/* Expandable Reasoning & Request/Response Payload */}
      {expanded && (
        <div className="px-4 py-3.5 border-t border-[#00F0FF]/12 bg-[#060B16]/85 space-y-3 text-xs">
          <div>
            <p className="text-[11px] font-semibold text-[#00F0FF]/90 mb-1">내부 판단 · 추론 내용</p>
            <p className="text-slate-300 leading-relaxed whitespace-pre-wrap">
              {step.reasoning || '기록된 추론 내용이 없습니다.'}
            </p>
          </div>

          {Object.keys(step.params).length > 0 && (
            <div>
              <p className="text-[11px] font-semibold text-[#00F0FF]/90 mb-1">전송 파라미터</p>
              <pre className="p-2.5 rounded-lg bg-[#040812] border border-slate-800 text-[11px] font-mono text-slate-200 overflow-x-auto leading-relaxed">
                {JSON.stringify(step.params, null, 2)}
              </pre>
            </div>
          )}

          {step.resultText && (
            <div>
              <p className="text-[11px] font-semibold text-teal-300 mb-1">실행 결과 요약</p>
              <p className="text-slate-200 leading-relaxed whitespace-pre-wrap">{step.resultText}</p>
            </div>
          )}

          {step.resultPreview !== undefined && (
            <div>
              <p className="text-[11px] font-semibold text-teal-300 mb-1">응답 데이터</p>
              <pre className="p-2.5 rounded-lg bg-[#040812] border border-slate-800 text-[11px] font-mono text-cyan-100/90 overflow-x-auto max-h-60 leading-relaxed">
                {JSON.stringify(step.resultPreview, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </article>
  );
}
