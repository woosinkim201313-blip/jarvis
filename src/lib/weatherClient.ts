export interface WeatherResult {
  city: string;
  temperature: number;
  apparentTemperature: number;
  condition: string;
  precipitationProbability: number | null;
  precipitationMm: number;
  humidity?: number | null;
  windSpeedMs: number;
  observedAt?: string;
  source?: string;
  summary: string;
}

const WEATHER_TRIGGER_REGEX =
  /날씨|기온|온도|비\s*(와|오니|오나|올까|오는지|내려|내리)|눈\s*(와|오니|오나|올까|오는지|내려)|강수|풍속|체감\s*온도|우산\s*(챙|필요)|오늘\s*더워|오늘\s*추워|맑아|흐려/;

const CITY_COORDS: Array<{ names: string[]; label: string; lat: number; lon: number }> = [
  { names: ['수원', '권선구', '영통', '장안구', '팔달구', '광교'], label: '수원', lat: 37.2636, lon: 127.0286 },
  { names: ['서울', '강남', '홍대', '잠실', '명동', '여의도', '송파', '마포', '종로'], label: '서울', lat: 37.5665, lon: 126.978 },
  { names: ['인천', '송도', '부평'], label: '인천', lat: 37.4563, lon: 126.7052 },
  { names: ['부산', '해운대', '서면'], label: '부산', lat: 35.1796, lon: 129.0756 },
  { names: ['대구'], label: '대구', lat: 35.8714, lon: 128.6014 },
  { names: ['대전'], label: '대전', lat: 36.3504, lon: 127.3845 },
  { names: ['광주'], label: '광주', lat: 35.1595, lon: 126.8526 },
  { names: ['울산'], label: '울산', lat: 35.5384, lon: 129.3114 },
  { names: ['세종'], label: '세종', lat: 36.48, lon: 127.289 },
  { names: ['제주', '서귀포'], label: '제주', lat: 33.4996, lon: 126.5312 },
  { names: ['성남', '분당', '판교'], label: '성남', lat: 37.42, lon: 127.1265 },
  { names: ['용인', '수지', '기흥'], label: '용인', lat: 37.2411, lon: 127.1776 },
  { names: ['화성', '동탄'], label: '화성', lat: 37.1995, lon: 126.8312 },
  { names: ['고양', '일산'], label: '고양', lat: 37.6584, lon: 126.832 },
  { names: ['안양', '평촌'], label: '안양', lat: 37.3943, lon: 126.9568 },
  { names: ['부천'], label: '부천', lat: 37.5034, lon: 126.766 },
  { names: ['평택'], label: '평택', lat: 36.9921, lon: 127.1129 },
  { names: ['청주'], label: '청주', lat: 36.6424, lon: 127.489 },
  { names: ['천안'], label: '천안', lat: 36.8151, lon: 127.1139 },
  { names: ['전주'], label: '전주', lat: 35.8242, lon: 127.148 },
  { names: ['포항'], label: '포항', lat: 36.019, lon: 129.3435 },
  { names: ['창원'], label: '창원', lat: 35.228, lon: 128.6811 },
  { names: ['강릉'], label: '강릉', lat: 37.7519, lon: 128.8761 },
  { names: ['속초'], label: '속초', lat: 38.207, lon: 128.5918 },
  { names: ['춘천'], label: '춘천', lat: 37.8813, lon: 127.7298 },
  { names: ['원주'], label: '원주', lat: 37.3422, lon: 127.9202 },
  { names: ['여수'], label: '여수', lat: 34.7604, lon: 127.6622 },
  { names: ['경주'], label: '경주', lat: 35.8562, lon: 129.2247 },
  { names: ['파주'], label: '파주', lat: 37.76, lon: 126.78 },
  { names: ['김포'], label: '김포', lat: 37.6152, lon: 126.7156 },
  { names: ['의정부'], label: '의정부', lat: 37.7381, lon: 127.0337 },
  { names: ['남양주'], label: '남양주', lat: 37.636, lon: 127.2165 },
  { names: ['안산'], label: '안산', lat: 37.3219, lon: 126.8309 },
  { names: ['시흥'], label: '시흥', lat: 37.3802, lon: 126.803 },
  { names: ['오산'], label: '오산', lat: 37.1499, lon: 127.0772 },
  { names: ['도쿄', 'tokyo'], label: '도쿄', lat: 35.6762, lon: 139.6503 },
  { names: ['오사카', 'osaka'], label: '오사카', lat: 34.6937, lon: 135.5023 },
  { names: ['뉴욕', 'new york'], label: '뉴욕', lat: 40.7128, lon: -74.006 },
  { names: ['런던', 'london'], label: '런던', lat: 51.5072, lon: -0.1276 },
  { names: ['파리', 'paris'], label: '파리', lat: 48.8566, lon: 2.3522 },
  { names: ['방콕', 'bangkok'], label: '방콕', lat: 13.7563, lon: 100.5018 },
];

const DEFAULT_CITY = CITY_COORDS[0]; // 수원 (37.2636, 127.0286)

export function isWeatherQuestion(prompt: string): boolean {
  if (/방\s*온도|보일러|에어컨\s*온도/.test(prompt)) return false;
  return WEATHER_TRIGGER_REGEX.test(prompt);
}

function wmoToKorean(code: number): string {
  if (code === 0) return '맑음';
  if (code === 1) return '대체로 맑음';
  if (code === 2) return '구름 많음';
  if (code === 3) return '흐림';
  if (code === 45 || code === 48) return '안개';
  if (code >= 51 && code <= 57) return '이슬비';
  if ((code >= 61 && code <= 65) || (code >= 80 && code <= 82)) return '비';
  if (code === 66 || code === 67) return '어는 비';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return '눈';
  if (code >= 95) return '천둥번개';
  return '흐림';
}

function resolveKnownCity(prompt: string): { label: string; lat: number; lon: number } | null {
  const lower = prompt.toLowerCase();
  for (const city of CITY_COORDS) {
    if (city.names.some((n) => lower.includes(n.toLowerCase()))) {
      return { label: city.label, lat: city.lat, lon: city.lon };
    }
  }
  return null;
}

async function resolveCityCoords(prompt: string): Promise<{ label: string; lat: number; lon: number }> {
  const known = resolveKnownCity(prompt);
  if (known) return known;

  const candidate = prompt
    .replace(/(오늘|내일|지금|현재|모레|여기|우리\s*동네|날씨|기온|온도|비\s*와|비\s*오니|비\s*오나|비\s*올까|눈\s*와|강수|풍속|어때|어떨까|알려\s*줘|알려줘|보여\s*줘|체감|바람|은|는|이|가|의|\?)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (candidate && candidate.length >= 2 && candidate.length <= 14) {
    try {
      const geoResp = await fetch(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(candidate)}&count=1&language=ko&format=json`
      );
      if (geoResp.ok) {
        const geo = (await geoResp.json()) as {
          results?: Array<{ name?: string; latitude?: number; longitude?: number }>;
        };
        const hit = geo.results?.[0];
        if (hit && typeof hit.latitude === 'number' && typeof hit.longitude === 'number') {
          return {
            label: hit.name || candidate,
            lat: hit.latitude,
            lon: hit.longitude,
          };
        }
      }
    } catch {
      // fall through to default Suwon coordinates
    }
  }

  return DEFAULT_CITY;
}

/**
 * Fetches live official Korea Meteorological Administration (기상청) weather via /api/weather first.
 * Falls back to Open-Meteo if the server endpoint is unreachable or for overseas cities.
 */
export async function fetchOpenMeteoWeather(prompt: string): Promise<WeatherResult> {
  if (typeof window !== 'undefined') {
    const apiController = new AbortController();
    const apiTimer = setTimeout(() => apiController.abort(), 6000);
    try {
      const apiResp = await fetch(`/api/weather?q=${encodeURIComponent(prompt)}`, {
        signal: apiController.signal,
      });
      if (apiResp.ok) {
        const data = (await apiResp.json()) as WeatherResult;
        if (typeof data.temperature === 'number' && typeof data.summary === 'string' && data.summary.trim()) {
          return data;
        }
      }
    } catch {
      // fall through to Open-Meteo client fallback
    } finally {
      clearTimeout(apiTimer);
    }
  }

  const city = await resolveCityCoords(prompt);
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${city.lat}&longitude=${city.lon}` +
    `&current=temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m` +
    `&hourly=precipitation_probability&forecast_days=1&wind_speed_unit=ms&timezone=Asia%2FSeoul`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await fetch(url, { signal: controller.signal });
    if (!resp.ok) {
      throw new Error(`Open-Meteo HTTP ${resp.status}`);
    }
    const data = (await resp.json()) as {
      current?: {
        time?: string;
        temperature_2m?: number;
        apparent_temperature?: number;
        precipitation?: number;
        weather_code?: number;
        wind_speed_10m?: number;
      };
      hourly?: {
        time?: string[];
        precipitation_probability?: number[];
      };
    };

    const cur = data.current || {};
    const temp = Math.round((cur.temperature_2m ?? 0) * 10) / 10;
    const feelsLike = Math.round((cur.apparent_temperature ?? temp) * 10) / 10;
    const precipMm = Math.round((cur.precipitation ?? 0) * 10) / 10;
    const windMs = Math.round((cur.wind_speed_10m ?? 0) * 10) / 10;
    const condition = wmoToKorean(cur.weather_code ?? 0);

    let precipProb: number | null = null;
    if (cur.time && Array.isArray(data.hourly?.time) && Array.isArray(data.hourly?.precipitation_probability)) {
      const hourPrefix = cur.time.slice(0, 13);
      const idx = data.hourly.time.findIndex((t) => t.startsWith(hourPrefix));
      const val = idx >= 0 ? data.hourly.precipitation_probability[idx] : data.hourly.precipitation_probability[0];
      if (typeof val === 'number') precipProb = val;
    }

    const precipPart =
      precipMm > 0
        ? `현재 강수 ${precipMm}mm`
        : precipProb !== null
          ? `강수 확률 ${precipProb}%`
          : '강수 없음';

    const summary = `${city.label} 현재 기온 ${temp}도(체감 ${feelsLike}도), ${condition}입니다. ${precipPart}, 풍속 ${windMs}m/s입니다.`;

    return {
      city: city.label,
      temperature: temp,
      apparentTemperature: feelsLike,
      condition,
      precipitationProbability: precipProb,
      precipitationMm: precipMm,
      windSpeedMs: windMs,
      summary,
    };
  } finally {
    clearTimeout(timer);
  }
}
