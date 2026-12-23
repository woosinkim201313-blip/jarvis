import { useState } from 'react';
import {
  AlarmClock,
  Check,
  Copy,
  ExternalLink,
  Music,
  Phone,
  Settings,
  SlidersHorizontal,
  Smartphone,
  Timer,
  Workflow,
} from 'lucide-react';
import type { DeviceActionCategory, DeviceActionPayload, TimelineStep } from '../types';

const ALLOWED_DEEP_LINK_SCHEMES = new Set([
  'https:',
  'http:',
  'tel:',
  'sms:',
  'mailto:',
  'shortcuts:',
  'bixby:',
]);

export function sanitizeDeepLink(raw?: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    return ALLOWED_DEEP_LINK_SCHEMES.has(parsed.protocol.toLowerCase()) ? trimmed : null;
  } catch {
    return null;
  }
}

const CATEGORY_META: Record<
  DeviceActionCategory,
  { label: string; Icon: typeof Smartphone }
> = {
  app_open: { label: '앱 실행', Icon: Smartphone },
  alarm: { label: '알람 설정', Icon: AlarmClock },
  timer: { label: '타이머', Icon: Timer },
  setting: { label: '기기 설정', Icon: SlidersHorizontal },
  media: { label: '미디어 제어', Icon: Music },
  communication: { label: '전화 · 메시지', Icon: Phone },
  routine: { label: '단축어 · 루틴', Icon: Workflow },
};

interface DeviceActionCardProps {
  step: TimelineStep;
  webhookUrl: string;
  onWebhookUrlChange: (url: string) => void;
  onApprove?: (stepId: string) => void;
  onCancel?: (stepId: string) => void;
}

export function DeviceActionCard({
  step,
  webhookUrl,
  onWebhookUrlChange,
  onApprove,
  onCancel,
}: DeviceActionCardProps) {
  const [copied, setCopied] = useState(false);
  const [showConfig, setShowConfig] = useState(false);

  const data = step.params as DeviceActionPayload;
  const category = data.category && CATEGORY_META[data.category] ? data.category : 'routine';
  const { label: categoryLabel, Icon } = CATEGORY_META[category];
  const target = data.target || step.title;
  const actionLabel = data.actionLabel || categoryLabel;
  const payloadText = data.payload || '';
  const shortcutName = data.shortcutName || '';
  const safeDeepLink = sanitizeDeepLink(data.deepLink);

  const isAwaiting = step.status === 'awaiting_approval';
  const isCompleted = step.status === 'completed';
  const isCancelled = step.status === 'cancelled';

  const copyPayload = async () => {
    const text = JSON.stringify(
      {
        type: 'jarvis_device_action',
        category,
        actionLabel,
        target,
        payload: payloadText,
        shortcutName: shortcutName || undefined,
      },
      null,
      2
    );
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard blocked in sandbox
    }
  };

  return (
    <section
      aria-label="기기 액션 요청 카드"
      className={`rounded-xl border p-5 space-y-4 ${
        isAwaiting
          ? 'border-amber-400/65 bg-[#1B1408]/88'
          : isCompleted
            ? 'border-teal-400/40 bg-[#081A22]/85'
            : 'border-slate-700/70 bg-[#0B111E]/85'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
              isAwaiting
                ? 'border-amber-400/50 bg-amber-400/15 text-amber-200'
                : 'border-[#00F0FF]/40 bg-[#00F0FF]/12 text-[#00F0FF]'
            }`}
          >
            <Icon className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-amber-200/95">
              기기 액션 요청 · {categoryLabel}
            </p>
            <h3 className="text-base font-semibold text-white leading-snug">
              {target} · {actionLabel}
            </h3>
            {payloadText && (
              <p className="mt-1 text-sm text-cyan-100/90 font-mono">
                {payloadText}
              </p>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowConfig((prev) => !prev)}
          title="단축어/루틴 자동화 웹훅 설정"
          className={`p-2 rounded-lg border transition-colors cursor-pointer shrink-0 ${
            showConfig
              ? 'border-[#00F0FF]/55 bg-[#00F0FF]/15 text-[#00F0FF]'
              : 'border-transparent text-slate-400 hover:text-white hover:bg-slate-800/70'
          }`}
        >
          <Settings className="w-4 h-4" />
        </button>
      </div>

      <p className="text-xs text-slate-300 leading-relaxed">
        {step.approvalSummary ||
          '웹 브라우저에서는 기기 설정을 직접 바꿀 수 없어, 승인 후 연결된 자동화(단축어/루틴) 또는 실행 링크로 안전하게 전달합니다.'}
      </p>

      {shortcutName && (
        <div className="flex items-center gap-2 text-xs text-slate-300">
          <Workflow className="w-3.5 h-3.5 text-[#00F0FF] shrink-0" />
          <span>
            추천 루틴/단축어: <strong className="text-white font-medium">{shortcutName}</strong>
          </span>
        </div>
      )}

      {/* Optional inline automation webhook setting */}
      {showConfig && (
        <div className="p-3.5 rounded-lg bg-[#060E1D] border border-[#00F0FF]/20 space-y-2">
          <label className="block text-[11px] font-medium text-[#00F0FF]">
            연결할 자동화 웹훅 URL (Apple 단축어 / IFTTT / Make / Home Assistant 등, 선택 사항)
          </label>
          <input
            type="url"
            value={webhookUrl}
            onChange={(e) => onWebhookUrlChange(e.target.value)}
            placeholder="https://hook.example.com/jarvis-device"
            className="w-full px-3 py-2 rounded-lg bg-[#0A1426] border border-slate-700 text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#00F0FF]/60"
          />
          <p className="text-[11px] text-slate-400">
            이 URL은 현재 브라우저에만 저장되며, 승인한 기기 액션 요청 JSON만 전송됩니다.
          </p>
        </div>
      )}

      {isCompleted && step.resultText && (
        <div className="flex items-center gap-2 text-xs text-teal-200">
          <Check className="w-4 h-4 text-teal-300 shrink-0" />
          <span>{step.resultText}</span>
        </div>
      )}

      {isCancelled && (
        <p className="text-xs text-slate-400">
          사용자 취소로 기기 액션 요청을 전달하지 않았습니다.
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={copyPayload}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-slate-200 bg-slate-800/90 border border-slate-600/60 hover:bg-slate-700/80 transition-colors cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-teal-300" />
                <span>복사됨</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>루틴 명령 복사</span>
              </>
            )}
          </button>

          {safeDeepLink && (
            <a
              href={safeDeepLink}
              target={safeDeepLink.startsWith('http') ? '_blank' : undefined}
              rel={safeDeepLink.startsWith('http') ? 'noopener noreferrer' : undefined}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-[#00F0FF] bg-[#00F0FF]/10 border border-[#00F0FF]/35 hover:bg-[#00F0FF]/20 transition-colors"
            >
              <span>연결 앱 열기</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
        </div>

        {isAwaiting && onCancel && onApprove && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onCancel(step.id)}
              className="px-4 py-2 rounded-lg text-xs font-medium text-slate-200 bg-slate-800 border border-slate-600/70 hover:bg-slate-700 transition-colors cursor-pointer"
            >
              취소
            </button>
            <button
              type="button"
              onClick={() => onApprove(step.id)}
              className="px-4 py-2 rounded-lg text-xs font-semibold text-[#06101E] bg-[#00F0FF] hover:bg-cyan-300 shadow-[0_0_18px_rgba(0,240,255,0.4)] transition-colors cursor-pointer"
            >
              {webhookUrl.trim() ? '승인 후 자동화 전송' : '승인 및 전달 준비'}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
