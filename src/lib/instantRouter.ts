export type InstantAction =
  | {
      kind: 'timer';
      durationSec: number;
      label: string;
      confirmation: string;
    }
  | {
      kind: 'open_url';
      url: string;
      siteName: string;
      buttonLabel: string;
      confirmation: string;
    };

const SITE_DIRECTORY: Array<{ aliases: string[]; name: string; url: string }> = [
  { aliases: ['네이버', 'naver'], name: '네이버', url: 'https://www.naver.com' },
  { aliases: ['유튜브', 'youtube', '유튭'], name: '유튜브', url: 'https://www.youtube.com' },
  { aliases: ['인스타', '인스타그램', 'instagram'], name: '인스타그램', url: 'https://www.instagram.com' },
  { aliases: ['기상청', '날씨누리'], name: '기상청', url: 'https://www.weather.go.kr' },
  { aliases: ['구글', 'google'], name: '구글', url: 'https://www.google.com' },
  { aliases: ['네이버지도', '네이버 지도'], name: '네이버 지도', url: 'https://map.naver.com' },
  { aliases: ['구글지도', '구글 지도'], name: '구글 지도', url: 'https://maps.google.com' },
  { aliases: ['카카오맵', '카카오 지도'], name: '카카오맵', url: 'https://map.kakao.com' },
  { aliases: ['쿠팡', 'coupang'], name: '쿠팡', url: 'https://www.coupang.com' },
  { aliases: ['다음', 'daum'], name: '다음', url: 'https://www.daum.net' },
  { aliases: ['깃허브', 'github'], name: 'GitHub', url: 'https://github.com' },
  { aliases: ['넷플릭스', 'netflix'], name: '넷플릭스', url: 'https://www.netflix.com' },
  { aliases: ['멜론', 'melon'], name: '멜론', url: 'https://www.melon.com' },
  { aliases: ['스포티파이', 'spotify'], name: '스포티파이', url: 'https://open.spotify.com' },
  { aliases: ['파파고', 'papago', '번역기'], name: '파파고', url: 'https://papago.naver.com' },
  { aliases: ['나무위키'], name: '나무위키', url: 'https://namu.wiki' },
  { aliases: ['위키백과', '위키'], name: '위키백과', url: 'https://ko.wikipedia.org' },
  { aliases: ['당근', '당근마켓'], name: '당근', url: 'https://www.daangn.com' },
  { aliases: ['트위터', 'twitter'], name: 'X', url: 'https://x.com' },
  { aliases: ['틱톡', 'tiktok'], name: '틱톡', url: 'https://www.tiktok.com' },
  { aliases: ['페이스북', 'facebook'], name: '페이스북', url: 'https://www.facebook.com' },
  { aliases: ['지메일', 'gmail'], name: 'Gmail', url: 'https://mail.google.com' },
  { aliases: ['네이버 뉴스', '뉴스'], name: '네이버 뉴스', url: 'https://news.naver.com' },
];

const COMPOUND_GUARD_REGEX =
  /,\s*|불\s*(꺼|켜)|조명|에어컨|공기청정기|보일러|커튼|식당\s*예약|예약해|주문해|결제|기억해|선호해|우리\s*집|일정|캘린더|메일\s*보내|이메일\s*보내|드라이브|파일\s*저장/;

function cleanParticle(text: string): string {
  return text
    .trim()
    .replace(/^['"“‘]+|['"”’]+$/g, '')
    .replace(/(을|를|이|가|은|는|에|에서|로|으로|좀|한번|바로)$/u, '')
    .trim();
}

function withObjectParticle(word: string): string {
  const trimmed = word.trim();
  const last = trimmed.charCodeAt(trimmed.length - 1);
  if (last >= 0xac00 && last <= 0xd7a3) {
    return (last - 0xac00) % 28 === 0 ? `${trimmed}를` : `${trimmed}을`;
  }
  return `${trimmed}을`;
}

function formatTimerLabel(totalSec: number): string {
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const parts: string[] = [];
  if (h > 0) parts.push(`${h}시간`);
  if (m > 0) parts.push(`${m}분`);
  if (s > 0 || parts.length === 0) parts.push(`${s}초`);
  return parts.join(' ');
}

export function formatCountdown(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/**
 * Zero-latency client-side router: resolves search, YouTube, map, site-open,
 * and countdown timer commands immediately without calling the Gemini API.
 */
export function parseInstantCommand(rawPrompt: string): InstantAction | null {
  const text = rawPrompt.trim();
  if (!text) return null;

  // Let compound Alexa+ / Workspace commands go to their dedicated engines.
  if (COMPOUND_GUARD_REGEX.test(text)) {
    return null;
  }

  // 1. Timer: e.g., "3분 타이머 맞춰줘", "1분 30초 타이머", "10초 타이머 시작"
  if (/타이머|카운트다운/.test(text) || /^\d+\s*(시간|분|초)\s*(맞춰|설정|재|알려)/.test(text)) {
    const hMatch = text.match(/(\d+)\s*시간/);
    const mMatch = text.match(/(\d+)\s*분/);
    const sMatch = text.match(/(\d+)\s*초/);
    const hours = hMatch ? Number(hMatch[1]) : 0;
    const mins = mMatch ? Number(mMatch[1]) : 0;
    const secs = sMatch ? Number(sMatch[1]) : 0;
    const totalSec = hours * 3600 + mins * 60 + secs;
    if (totalSec > 0 && totalSec <= 86400) {
      const label = formatTimerLabel(totalSec);
      return {
        kind: 'timer',
        durationSec: totalSec,
        label,
        confirmation: `${label} 타이머를 시작합니다.`,
      };
    }
  }

  // 2. YouTube search / play
  if (/유튜브|youtube|유튭/i.test(text) && /(틀어|찾아|검색|재생|보여|열어|봐)/.test(text)) {
    const query = cleanParticle(
      text
        .replace(/유튜브(에서|로|에)?|youtube|유튭/gi, '')
        .replace(/(틀어\s*줘|틀어줘|틀어|찾아\s*줘|찾아줘|검색\s*해\s*줘|검색해줘|검색해|검색|재생\s*해\s*줘|재생해줘|재생|보여\s*줘|보여줘|열어\s*줘|열어줘|봐\s*줘|좀)/g, '')
    );
    if (query) {
      return {
        kind: 'open_url',
        url: `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
        siteName: '유튜브',
        buttonLabel: '방금 연 사이트 다시 열기',
        confirmation: `유튜브에서 ${withObjectParticle(query)} 엽니다.`,
      };
    }
  }

  // 3. Maps / directions (default Naver Map as requested)
  if (/(지도에서\s*(보여|찾아|검색)|길찾기|길\s*안내|지도\s*(보여|열어|검색))/.test(text)) {
    const useGoogle = /구글/.test(text);
    const useKakao = /카카오/.test(text);
    const place = cleanParticle(
      text
        .replace(/(네이버\s*지도|구글\s*지도|카카오\s*맵|카카오\s*지도|지도에서|지도|네이버|구글|카카오)/g, '')
        .replace(/(보여\s*줘|보여줘|찾아\s*줘|찾아줘|검색\s*해\s*줘|검색해줘|길\s*찾기|길찾기|길\s*안내|열어\s*줘|열어줘|알려\s*줘|해\s*줘|좀)/g, '')
    );
    if (place) {
      const url = useGoogle
        ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`
        : useKakao
          ? `https://map.kakao.com/link/search/${encodeURIComponent(place)}`
          : `https://map.naver.com/p/search/${encodeURIComponent(place)}`;
      const isDir = /길찾기|길\s*안내/.test(text);
      const mapName = useGoogle ? '구글 지도' : useKakao ? '카카오맵' : '네이버 지도';
      return {
        kind: 'open_url',
        url,
        siteName: mapName,
        buttonLabel: '방금 연 사이트 다시 열기',
        confirmation: isDir
          ? `${mapName}에서 ${place} 길찾기를 엽니다.`
          : `${mapName}에서 ${withObjectParticle(place)} 표시합니다.`,
      };
    }
  }

  // 4. Open known site directly: "[사이트명] 열어줘 / 켜줘 / 들어가줘"
  if (/(열어\s*줘|열어줘|열어|켜\s*줘|켜줘|들어가\s*줘|이동\s*해\s*줘|접속\s*해\s*줘)$/.test(text)) {
    const stripped = text
      .replace(/(사이트|홈페이지|페이지|웹)?\s*(열어\s*줘|열어줘|열어|켜\s*줘|켜줘|들어가\s*줘|이동\s*해\s*줘|접속\s*해\s*줘)$/g, '')
      .trim()
      .toLowerCase();

    for (const site of SITE_DIRECTORY) {
      if (site.aliases.some((alias) => stripped === alias.toLowerCase() || stripped === `${alias.toLowerCase()}앱`)) {
        return {
          kind: 'open_url',
          url: site.url,
          siteName: site.name,
          buttonLabel: '방금 연 사이트 다시 열기',
          confirmation: `${site.name} 페이지를 엽니다.`,
        };
      }
    }
  }

  // 5. Instant web search: "[키워드] 검색해줘 / 찾아줘" (Google default) or "[키워드] 네이버에서 검색해줘"
  if (/(네이버에서\s*검색|구글에서\s*검색|검색\s*해\s*줘|검색해줘|검색해|찾아\s*줘|찾아줘|찾아\s*봐)/.test(text)) {
    const useNaver = /네이버/.test(text);
    const query = cleanParticle(
      text
        .replace(/(구글에서|구글로|구글|네이버에서|네이버로|네이버)/g, '')
        .replace(/(검색\s*해\s*줘|검색해줘|검색해|검색|찾아\s*줘|찾아줘|찾아\s*봐|좀)/g, '')
    );
    if (query) {
      const url = useNaver
        ? `https://search.naver.com/search.naver?query=${encodeURIComponent(query)}`
        : `https://www.google.com/search?q=${encodeURIComponent(query)}`;
      const engineName = useNaver ? '네이버' : '구글';
      return {
        kind: 'open_url',
        url,
        siteName: engineName,
        buttonLabel: '방금 연 사이트 다시 열기',
        confirmation: `${engineName}에서 ${query} 검색 결과를 표시합니다.`,
      };
    }
  }

  return null;
}

/**
 * Attempts to open an external http(s) URL in a new tab.
 * Returns true if the browser allowed opening the tab, false if blocked.
 */
export function tryOpenExternalUrl(rawUrl: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const win = window.open(parsed.toString(), '_blank', 'noopener,noreferrer');
    return Boolean(win);
  } catch {
    return false;
  }
}

/**
 * Plays a short 3-pulse Web Audio API alert chime when a countdown timer finishes.
 */
export function playTimerBeep(): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = [880, 1046.5, 1318.5];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.2);
      gain.gain.setValueAtTime(0.001, now + idx * 0.2);
      gain.gain.exponentialRampToValueAtTime(0.18, now + idx * 0.2 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.2 + 0.16);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.2);
      osc.stop(now + idx * 0.2 + 0.18);
    });
    window.setTimeout(() => {
      ctx.close().catch(() => {});
    }, 1000);
  } catch {
    // ignore Web Audio autoplay restrictions
  }
}
