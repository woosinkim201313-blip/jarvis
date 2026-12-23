import { useEffect, useRef } from 'react';
import type { AssistantStatus } from '../types';

interface AudioVisualizerProps {
  status: AssistantStatus;
  size?: number;
  hideLabel?: boolean;
}

const STATUS_META: Record<
  AssistantStatus,
  { label: string; color: string; rgb: string; secondaryRgb?: string }
> = {
  idle: { label: '대기 중', color: '#00F0FF', rgb: '0, 240, 255' },
  standby: { label: '호출 대기 중', color: '#22D3EE', rgb: '34, 211, 238' },
  awakened: { label: '네, 말씀하세요', color: '#34D399', rgb: '52, 211, 153' },
  listening: { label: '듣는 중', color: '#10B981', rgb: '16, 185, 129' },
  thinking: {
    label: '추론 중',
    color: '#C084FC',
    rgb: '168, 85, 247',
    secondaryRgb: '248, 250, 252',
  },
  executing: {
    label: '검색 · 실행 중',
    color: '#E9D5FF',
    rgb: '168, 85, 247',
    secondaryRgb: '255, 255, 255',
  },
  awaiting_approval: { label: '승인 대기 중', color: '#FBBF24', rgb: '251, 191, 36' },
  speaking: { label: '브리핑 중', color: '#38BDF8', rgb: '56, 189, 248' },
  completed: { label: '완료', color: '#2DD4BF', rgb: '45, 212, 191' },
  error: { label: '오류 발생', color: '#F87171', rgb: '248, 113, 113' },
};

export function AudioVisualizer({ status, size = 160, hideLabel = false }: AudioVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const statusRef = useRef<AssistantStatus>(status);
  statusRef.current = status;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const k = size / 160;
    const cx = size / 2;
    const cy = size / 2;
    let phase = 0;

    const draw = () => {
      const s = statusRef.current;
      const meta = STATUS_META[s];
      const primaryRgb = meta.rgb;
      const isAwakened = s === 'awakened';
      const isReasoning = s === 'thinking' || s === 'executing';
      const isActive =
        isReasoning || s === 'listening' || s === 'speaking' || isAwakened;

      phase += prefersReduced
        ? 0.004
        : isAwakened
          ? 0.078
          : s === 'executing'
            ? 0.058
            : s === 'thinking'
              ? 0.048
              : s === 'listening' || s === 'speaking'
                ? 0.044
                : s === 'awaiting_approval'
                  ? 0.028
                  : s === 'standby'
                    ? 0.022
                    : 0.014;

      ctx.clearRect(0, 0, size, size);

      const whitePulse = isReasoning ? (Math.sin(phase * 2.2) * 0.5 + 0.5) : 0;
      const glowR = (isAwakened ? 78 : isActive ? 72 : 62) * k;
      const grad = ctx.createRadialGradient(cx, cy, 6 * k, cx, cy, glowR);
      if (isReasoning && meta.secondaryRgb) {
        grad.addColorStop(0, `rgba(${meta.secondaryRgb}, ${0.28 + whitePulse * 0.24})`);
        grad.addColorStop(0.32, `rgba(${primaryRgb}, ${0.34 + (1 - whitePulse) * 0.14})`);
        grad.addColorStop(0.68, `rgba(${primaryRgb}, 0.1)`);
        grad.addColorStop(1, `rgba(${primaryRgb}, 0)`);
      } else {
        grad.addColorStop(0, `rgba(${primaryRgb}, ${isAwakened ? 0.55 : isActive ? 0.36 : 0.2})`);
        grad.addColorStop(0.55, `rgba(${primaryRgb}, 0.08)`);
        grad.addColorStop(1, `rgba(${primaryRgb}, 0)`);
      }
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, glowR, 0, Math.PI * 2);
      ctx.fill();

      // Expanding pulse rings for wake / reasoning / approval
      if ((isAwakened || isReasoning || s === 'awaiting_approval' || s === 'error') && !prefersReduced) {
        for (let r = 0; r < 2; r++) {
          const p = (phase * 0.45 + r * 0.5) % 1;
          const ringRgb = isReasoning && r === 1 && meta.secondaryRgb ? meta.secondaryRgb : primaryRgb;
          ctx.strokeStyle = `rgba(${ringRgb}, ${(1 - p) * (isReasoning ? 0.58 : 0.7)})`;
          ctx.lineWidth = (2 - p) * Math.max(1, k * 0.85);
          ctx.beginPath();
          ctx.arc(cx, cy, (32 + p * 44) * k, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      // Outer arc segments
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(phase * (isAwakened ? 0.9 : isReasoning ? 0.7 : 0.42));
      ctx.strokeStyle = `rgba(${primaryRgb}, ${isAwakened || isReasoning ? 0.92 : isActive ? 0.68 : 0.38})`;
      ctx.lineWidth = (isAwakened || isReasoning ? 2.2 : 1.4) * Math.max(1, k * 0.85);
      for (let i = 0; i < 3; i++) {
        const start = i * ((Math.PI * 2) / 3) + 0.18;
        ctx.beginPath();
        ctx.arc(0, 0, 68 * k, start, start + 1.45);
        ctx.stroke();
      }
      ctx.restore();

      // Tick dial
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-phase * 0.25);
      const ticks = 36;
      for (let i = 0; i < ticks; i++) {
        const angle = (i / ticks) * Math.PI * 2;
        const long = i % 3 === 0;
        const tickRgb = isReasoning && long && meta.secondaryRgb ? meta.secondaryRgb : primaryRgb;
        ctx.strokeStyle = `rgba(${tickRgb}, ${long ? 0.58 : 0.2})`;
        ctx.lineWidth = (long ? 1.3 : 1) * Math.max(0.8, k * 0.8);
        ctx.beginPath();
        ctx.moveTo(Math.cos(angle) * 57 * k, Math.sin(angle) * 57 * k);
        ctx.lineTo(
          Math.cos(angle) * (long ? 62 : 59.5) * k,
          Math.sin(angle) * (long ? 62 : 59.5) * k
        );
        ctx.stroke();
      }
      ctx.restore();

      // Waveform bars
      const bars = 44;
      const baseR = 37 * k;
      for (let i = 0; i < bars; i++) {
        const angle = (i / bars) * Math.PI * 2 - Math.PI / 2;
        let amp = 3;
        if (isAwakened) {
          amp = 9 + Math.abs(Math.sin(phase * 2.5 + i * 0.5)) * 12;
        } else if (s === 'executing') {
          amp = 4 + Math.abs(Math.sin(phase * 2.1 + i * 0.44) * Math.cos(phase + i * 0.22)) * 13;
        } else if (s === 'listening' || s === 'speaking') {
          amp = 4 + Math.abs(Math.sin(phase * 2.6 + i * 0.58)) * 11;
        } else if (s === 'thinking') {
          amp = 3.5 + (Math.sin(phase * 2.1 + i * 0.35) * 0.5 + 0.5) * 9.5;
        } else if (s === 'awaiting_approval') {
          amp = 4 + (Math.sin(phase * 1.6 + i * 0.4) * 0.5 + 0.5) * 7;
        } else if (s === 'standby') {
          amp = 2.5 + (Math.sin(phase * 1.3 + i * 0.3) * 0.5 + 0.5) * 5;
        } else if (s === 'completed') {
          amp = 4 + Math.sin(i * 0.52) * 2.5;
        } else if (s === 'error') {
          amp = i % 4 === 0 ? 8.5 : 2.5;
        } else {
          amp = 2 + (Math.sin(phase + i * 0.28) * 0.5 + 0.5) * 3.5;
        }

        // Purple/white alternating pulse bars during reasoning & search
        ctx.strokeStyle =
          isReasoning && i % 3 === 0
            ? `rgba(255, 255, 255, ${0.55 + whitePulse * 0.45})`
            : meta.color;
        ctx.globalAlpha = isActive || s === 'error' ? 0.94 : 0.65;
        ctx.lineWidth = (isAwakened || isReasoning ? 2.3 : 1.9) * Math.max(0.85, k * 0.85);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(angle) * baseR, cy + Math.sin(angle) * baseR);
        ctx.lineTo(
          cx + Math.cos(angle) * Math.min(68 * k, baseR + amp * k),
          cy + Math.sin(angle) * Math.min(68 * k, baseR + amp * k)
        );
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      // Inner Arc Core
      const pulse =
        isAwakened || isReasoning
          ? 1.06 + Math.sin(phase * 3.2) * 0.08
          : 1 + Math.sin(phase * 2.1) * 0.04;
      ctx.strokeStyle = isReasoning
        ? `rgba(248, 250, 252, ${0.65 + whitePulse * 0.35})`
        : `rgba(${primaryRgb}, ${isAwakened ? 1 : 0.72})`;
      ctx.lineWidth = (isAwakened || isReasoning ? 2.2 : 1.5) * Math.max(0.9, k * 0.85);
      ctx.beginPath();
      ctx.arc(cx, cy, 28 * k * pulse, 0, Math.PI * 2);
      ctx.stroke();

      const coreGrad = ctx.createRadialGradient(cx, cy, 1, cx, cy, 14 * k * pulse);
      coreGrad.addColorStop(0, '#FFFFFF');
      coreGrad.addColorStop(0.5, isReasoning ? '#C084FC' : meta.color);
      coreGrad.addColorStop(1, `rgba(${primaryRgb}, 0)`);
      ctx.fillStyle = coreGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, 14 * k * pulse, 0, Math.PI * 2);
      ctx.fill();

      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(rafId);
  }, [size]);

  const meta = STATUS_META[status];

  return (
    <div className="flex flex-col items-center justify-center shrink-0">
      <canvas
        ref={canvasRef}
        style={{ width: size, height: size }}
        className={`block transition-transform duration-200 ${
          status === 'awakened' ? 'scale-105' : 'scale-100'
        }`}
        aria-label={`자비스 코어 상태: ${meta.label}`}
      />
      {!hideLabel && (
        <div
          className="mt-1.5 flex items-center gap-2 text-xs font-semibold tracking-wide"
          style={{ color: meta.color }}
        >
          <span>{meta.label}</span>
        </div>
      )}
    </div>
  );
}
