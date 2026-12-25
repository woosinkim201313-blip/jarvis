export type MemoryCategory = 'profile' | 'preference' | 'home' | 'contact' | 'routine';

export interface MemoryEntry {
  id: string;
  category: MemoryCategory;
  key: string;
  value: string;
  isDefault?: boolean;
  updatedAt: string;
}

const MEMORY_STORAGE_KEY = 'jarvis_user_memory_v1';

export const DEFAULT_USER_MEMORIES: MemoryEntry[] = [
  {
    id: 'default-location',
    category: 'profile',
    key: '현재 위치',
    value: '대한민국 경기도 수원시 권선구',
    isDefault: true,
    updatedAt: '기본 프로필',
  },
  {
    id: 'default-timezone',
    category: 'profile',
    key: '기본 시간대',
    value: 'Asia/Seoul (KST)',
    isDefault: true,
    updatedAt: '기본 프로필',
  },
  {
    id: 'default-lighting',
    category: 'preference',
    key: '조명 선호도',
    value: '따뜻한 전구색(3000K) 선호',
    isDefault: true,
    updatedAt: '기본 프로필',
  },
  {
    id: 'default-restaurant',
    category: 'preference',
    key: '식당 예약 우선 조건',
    value: '주차 가능 여부 우선 확인',
    isDefault: true,
    updatedAt: '기본 프로필',
  },
  {
    id: 'default-shopping',
    category: 'preference',
    key: '생필품 배송 우선 조건',
    value: '로켓배송/빠른배송 우선',
    isDefault: true,
    updatedAt: '기본 프로필',
  },
];

export function loadUserMemories(): MemoryEntry[] {
  if (typeof window === 'undefined') return [...DEFAULT_USER_MEMORIES];
  try {
    const raw = window.localStorage.getItem(MEMORY_STORAGE_KEY);
    if (!raw) return [...DEFAULT_USER_MEMORIES];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...DEFAULT_USER_MEMORIES];
    const valid = parsed.filter(
      (item): item is MemoryEntry =>
        Boolean(
          item &&
            typeof item === 'object' &&
            typeof item.id === 'string' &&
            typeof item.key === 'string' &&
            typeof item.value === 'string'
        )
    );
    return valid.length > 0 ? valid : [...DEFAULT_USER_MEMORIES];
  } catch {
    return [...DEFAULT_USER_MEMORIES];
  }
}

export function saveUserMemories(entries: MemoryEntry[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(MEMORY_STORAGE_KEY, JSON.stringify(entries.slice(0, 60)));
  } catch {
    // ignore storage errors
  }
}

export function applyMemoryOperation(
  entries: MemoryEntry[],
  op: 'save' | 'update' | 'delete',
  category: MemoryCategory,
  key: string,
  value: string
): { next: MemoryEntry[]; result: Record<string, unknown> } {
  const cleanKey = key.trim();
  const cleanValue = value.trim();
  const nowLabel = new Date().toLocaleDateString('ko-KR', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  if (!cleanKey) {
    return { next: entries, result: { status: 'error', reason: '메모리 키가 비어 있습니다.' } };
  }

  if (op === 'delete') {
    const next = entries.filter((e) => !(e.key === cleanKey && !e.isDefault));
    saveUserMemories(next);
    return {
      next,
      result: { status: 'deleted', key: cleanKey, deletedCount: entries.length - next.length },
    };
  }

  const existingIdx = entries.findIndex((e) => e.key.toLowerCase() === cleanKey.toLowerCase());
  let next: MemoryEntry[];
  if (existingIdx >= 0) {
    next = entries.map((e, i) =>
      i === existingIdx
        ? { ...e, category, value: cleanValue || e.value, isDefault: e.isDefault, updatedAt: nowLabel }
        : e
    );
  } else {
    next = [
      ...entries,
      {
        id: `mem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        category,
        key: cleanKey,
        value: cleanValue,
        isDefault: false,
        updatedAt: nowLabel,
      },
    ];
  }
  saveUserMemories(next);
  return {
    next,
    result: {
      status: existingIdx >= 0 ? 'updated' : 'saved',
      category,
      key: cleanKey,
      value: cleanValue,
    },
  };
}

export function formatMemoriesForPrompt(entries: MemoryEntry[]): string {
  return entries.map((e) => `- [${e.category}] ${e.key}: ${e.value}`).join('\n');
}
