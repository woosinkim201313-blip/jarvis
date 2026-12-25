import { useState } from 'react';
import { Brain, Plus, Trash2, X } from 'lucide-react';
import type { MemoryCategory, MemoryEntry } from '../lib/memoryStore';

interface MemoryDrawerProps {
  open: boolean;
  memories: MemoryEntry[];
  onClose: () => void;
  onAddMemory: (category: MemoryCategory, key: string, value: string) => void;
  onDeleteMemory: (id: string) => void;
}

const CATEGORY_LABELS: Record<MemoryCategory, string> = {
  profile: '프로필',
  preference: '선호도',
  home: '집/기기',
  contact: '지인/가족',
  routine: '패턴',
};

export function MemoryDrawer({
  open,
  memories,
  onClose,
  onAddMemory,
  onDeleteMemory,
}: MemoryDrawerProps) {
  const [category, setCategory] = useState<MemoryCategory>('preference');
  const [keyInput, setKeyInput] = useState('');
  const [valueInput, setValueInput] = useState('');

  if (!open) return null;

  const defaults = memories.filter((m) => m.isDefault);
  const learned = memories.filter((m) => !m.isDefault);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!keyInput.trim() || !valueInput.trim()) return;
    onAddMemory(category, keyInput.trim(), valueInput.trim());
    setKeyInput('');
    setValueInput('');
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button
        type="button"
        aria-label="메모리 패널 닫기"
        onClick={onClose}
        className="absolute inset-0 bg-black/55 backdrop-blur-[2px] cursor-pointer"
      />
      <aside className="relative z-10 w-full max-w-md h-full bg-[#071122] border-l border-[#00F0FF]/25 shadow-[0_0_60px_rgba(0,0,0,0.65)] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#00F0FF]/16">
          <div className="flex items-center gap-2">
            <Brain className="w-5 h-5 text-[#00F0FF]" />
            <div>
              <h2 className="text-sm font-semibold text-white">장기 메모리 & 프로필</h2>
              <p className="text-[11px] text-slate-400">대화에서 학습된 선호도가 모든 도구 호출에 자동 적용됩니다.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="닫기"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/70 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-6">
          <section className="space-y-2.5">
            <h3 className="text-xs font-medium text-[#00F0FF]">기본 사용자 프로필</h3>
            <div className="space-y-2">
              {defaults.map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl border border-[#00F0FF]/18 bg-[#0A1830]/75 px-3.5 py-2.5"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-cyan-200 font-medium">{item.key}</span>
                    <span className="text-slate-500">{CATEGORY_LABELS[item.category]}</span>
                  </div>
                  <p className="mt-1 text-xs text-slate-100">{item.value}</p>
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-medium text-teal-300">학습된 메모리 ({learned.length})</h3>
            </div>
            {learned.length === 0 ? (
              <p className="text-xs text-slate-500 rounded-xl border border-slate-800 bg-[#081326]/60 px-3.5 py-4 text-center">
                아직 저장된 개인 메모리가 없습니다. 대화 중 선호도나 집 기기 정보를 말씀하시면 자동 저장됩니다.
              </p>
            ) : (
              <div className="space-y-2">
                {learned.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-xl border border-teal-400/25 bg-[#08192A]/80 px-3.5 py-2.5 flex items-start justify-between gap-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-[11px]">
                        <span className="text-teal-200 font-medium truncate">{item.key}</span>
                        <span className="text-slate-500 shrink-0">{CATEGORY_LABELS[item.category]}</span>
                      </div>
                      <p className="mt-1 text-xs text-slate-100 break-words">{item.value}</p>
                      <p className="mt-1 text-[10px] text-slate-500 font-mono">{item.updatedAt}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDeleteMemory(item.id)}
                      aria-label={`${item.key} 삭제`}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-red-300 hover:bg-red-500/10 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        <form
          onSubmit={handleSubmit}
          className="border-t border-[#00F0FF]/16 p-4 bg-[#060E1C] space-y-2.5 shrink-0"
        >
          <div className="flex items-center gap-2">
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as MemoryCategory)}
              className="h-9 px-2.5 rounded-lg text-xs bg-[#0B1B34] border border-[#00F0FF]/20 text-slate-200 focus:outline-none focus:border-[#00F0FF]/60"
            >
              {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
              placeholder="항목명 (예: 커피 취향)"
              className="flex-1 min-w-0 h-9 px-3 rounded-lg text-xs bg-[#0B1B34] border border-[#00F0FF]/20 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#00F0FF]/60"
            />
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={valueInput}
              onChange={(e) => setValueInput(e.target.value)}
              placeholder="값 (예: 아이스 아메리카노 선호)"
              className="flex-1 min-w-0 h-9 px-3 rounded-lg text-xs bg-[#0B1B34] border border-[#00F0FF]/20 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#00F0FF]/60"
            />
            <button
              type="submit"
              disabled={!keyInput.trim() || !valueInput.trim()}
              className="h-9 px-3.5 rounded-lg bg-[#00F0FF]/18 border border-[#00F0FF]/45 text-[#00F0FF] text-xs font-medium inline-flex items-center gap-1 hover:bg-[#00F0FF]/28 disabled:opacity-40 cursor-pointer shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>저장</span>
            </button>
          </div>
        </form>
      </aside>
    </div>
  );
}
