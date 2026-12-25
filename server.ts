import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import dns from 'dns/promises';
import net from 'net';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

let cachedAiClient: GoogleGenAI | null = null;
let cachedAiKey = '';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY || '';
  if (!cachedAiClient || cachedAiKey !== apiKey) {
    cachedAiKey = apiKey;
    cachedAiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedAiClient;
}

const MUTATING_ACTIONS = new Set([
  'calendar_create',
  'calendar_delete',
  'gmail_send',
  'drive_save',
  'device_action',
]);

const ALLOWED_ACTIONS = new Set([
  'calendar_list',
  'calendar_create',
  'calendar_delete',
  'gmail_list',
  'gmail_send',
  'drive_list',
  'drive_save',
  'web_search',
  'device_action',
]);

function inferServiceFromAction(action: string): 'calendar' | 'gmail' | 'drive' | 'web' | 'device' | 'system' {
  if (action.startsWith('calendar_')) return 'calendar';
  if (action.startsWith('gmail_')) return 'gmail';
  if (action.startsWith('drive_')) return 'drive';
  if (action === 'web_search') return 'web';
  if (action === 'device_action') return 'device';
  return 'system';
}

const TEXT_MODELS = ['gemini-3.5-flash-lite', 'gemini-helium', 'gemini-4-hydrogen'] as const;
const SEARCH_MODELS = ['gemini-helium', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen'] as const;

const modelCooldownUntil = new Map<string, number>();

function isRetryableModelError(err: unknown): boolean {
  const status = (err as { status?: number } | null)?.status;
  const message = err instanceof Error ? err.message : String(err);
  if (status === 429 || status === 503 || status === 502 || status === 504) return true;
  return /RESOURCE_EXHAUSTED|too_many_requests|rate limit|quota|high demand|overloaded|\b429\b|\b503\b/i.test(
    message
  );
}

function noteModelFailure(model: string, err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  if (/per day|daily|quota|too_many_requests|RESOURCE_EXHAUSTED|\b429\b/i.test(message)) {
    // Back off from quota-exhausted models for 10 minutes to keep responses snappy.
    modelCooldownUntil.set(model, Date.now() + 10 * 60 * 1000);
  } else if (/high demand|overloaded|\b503\b/i.test(message)) {
    modelCooldownUntil.set(model, Date.now() + 2 * 60 * 1000);
  }
}

function getOrderedModels(candidates: readonly string[]): string[] {
  const now = Date.now();
  const ready = candidates.filter((m) => (modelCooldownUntil.get(m) ?? 0) <= now);
  return ready.length > 0 ? ready : [...candidates];
}

function generationConfigForModel(model: string): Record<string, unknown> | undefined {
  // gemini-3.5-flash-lite defaults to minimal thinking; gemini-helium/hydrogen benefit from explicit low latency.
  if (model === 'gemini-3.5-flash-lite') return undefined;
  return { thinking_level: 'low' };
}

function formatGeminiError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  if (/API_KEY_INVALID|PERMISSION_DENIED|403|401/i.test(message)) {
    return 'API 키(GEMINI_API_KEY) 설정을 확인해 주세요. 환경변수(Vercel 또는 Settings > Secrets)를 점검하실 수 있습니다.';
  }
  if (/RESOURCE_EXHAUSTED|too_many_requests|rate limit|\b429\b|quota/i.test(message)) {
    return '무료 등급 API 요청 한도(일일 또는 분당)에 도달했습니다. 잠시 후 다시 시도하거나 결제가 활성화된 GEMINI_API_KEY를 설정해 주세요.';
  }
  if (/high demand|overloaded|\b503\b/i.test(message)) {
    return 'AI 모델 서버가 일시적으로 혼잡합니다. 잠시 후 다시 시도해 주세요.';
  }
  if (/NOT_FOUND|404/i.test(message)) {
    return '요청한 AI 모델을 찾을 수 없습니다. 서버 설정을 확인해 주세요.';
  }
  return `처리 중 오류가 발생했습니다: ${message.slice(0, 180)}`;
}

export function createApiApp(): express.Express {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  /**
   * Analyzes user intent and generates a safe, ordered Google Workspace execution plan.
   */
  app.post('/api/plan', async (req: Request, res: Response) => {
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    const nowIso = typeof req.body?.nowIso === 'string' ? req.body.nowIso : new Date().toISOString();
    const timezone = typeof req.body?.timezone === 'string' ? req.body.timezone : 'Asia/Seoul';
    const userEmail = typeof req.body?.userEmail === 'string' ? req.body.userEmail : '';

    if (!prompt) {
      res.status(400).json({ error: '명령어를 입력해 주세요.' });
      return;
    }

    if (prompt.length > 3000) {
      res.status(400).json({ error: '명령어는 3,000자 이내로 입력해 주세요.' });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error: 'GEMINI_API_KEY가 설정되어 있지 않습니다. Vercel 환경변수 또는 Settings > Secrets 패널에서 API 키를 설정해 주세요.',
      });
      return;
    }

    const systemInstruction = `당신은 아이언맨의 AI 비서 '자비스(J.A.R.V.I.S.)'입니다.
사용자의 명령을 분석하고 실제 Google Workspace API(Calendar, Gmail, Drive)를 호출할 실행 계획을 JSON으로 설계하세요.

현재 시각: ${nowIso}
시간대: ${timezone}
사용자 이메일: ${userEmail || '미상'}

사용 가능한 action 목록 (정확히 이 문자열만 사용):
1. "calendar_list" (조회, 안전): params = { timeMin?: ISO문자열, timeMax?: ISO문자열, q?: 검색어, maxResults?: 숫자 }
2. "calendar_create" (일정 추가, 승인 필수): params = { summary: 제목, startIso: ISO시작시각, endIso?: ISO종료시각, location?: 장소, description?: 설명 }
3. "calendar_delete" (일정 삭제, 승인 필수): params = { eventQuery: 삭제할 일정 검색 키워드, timeMin?: ISO문자열, timeMax?: ISO문자열 }
4. "gmail_list" (메일 조회, 안전): params = { query?: Gmail검색어, maxResults?: 숫자 }
5. "gmail_send" (메일 발송, 승인 필수): params = { to: 수신자이메일, subject: 제목, body: 본문 }
6. "drive_list" (파일 목록 조회, 안전): params = { query?: 파일명키워드, maxResults?: 숫자 }
7. "drive_save" (새 텍스트 파일 저장, 승인 필수): params = { fileName: 파일명(예: summary.txt), content: 저장할본문, mimeType: "text/plain" }
8. "web_search" (구글 웹 검색, 안전): params = { query: 대표검색어, subQueries?: ["세부검색어1", "세부검색어2", "세부검색어3"] } — 질문이 넓거나 복합적이면 2~3개의 서로 다른 관점으로 검색어를 자동 분해해 subQueries에 담으세요 (단순·단일 키워드면 1~2개).
9. "device_action" (기기 제어/자동화 요청, 승인 필수): params = { category: "app_open"|"alarm"|"timer"|"setting"|"media"|"communication"|"routine", target: 대상이름, actionLabel: 액션명(예: "알람 설정", "앱 열기", "설정 변경"), payload: 상세값(예: "07:00", "ON"), shortcutName?: 연결할 단축어/루틴 이름, deepLink?: 안전한 URI(tel:, sms:, shortcuts:, https://) }

엄격한 계획 수립 규칙 (불필요한 조회 절대 금지):
- 모든 텍스트 필드(intentSummary, intentReasoning, planReasoning, title, reasoning, approvalSummary)는 간결하고 똑똑한 한국어로 작성하세요.
- [키워드 조건부 조회 - 매우 중요]
  * Google Calendar(calendar_*): 사용자가 "일정, 캘린더, 약속, 회의, 미팅, 스케줄, 시간표, 예약" 등 일정 관련 표현을 명확히 말했을 때만 포함하세요.
  * Gmail(gmail_*): 사용자가 "메일, 이메일, Gmail, 편지, 답장, 발송, 받은편지함" 등 메일 관련 표현을 명확히 말했을 때만 포함하세요.
  * Google Drive(drive_*): 사용자가 "파일, 드라이브, Drive, 문서, 저장, 자료, 폴더, PDF, 시트" 등 파일 관련 표현을 명확히 말했을 때만 포함하세요.
  * 절대 관련 없는 서비스(예: 단순 웹 검색이나 알람 요청에 캘린더/메일/드라이브 조회)를 습관적으로 끼워 넣지 마세요.
- 사용자가 최신 정보, 뉴스, 트렌드, 날씨, 시세, 맛집, 검색 등을 묻는 경우에만 "web_search"를 포함하세요.
- 사용자가 앱 열기, 알람/타이머 맞추기, 와이파이/블루투스/밝기/볼륨/방해금지 등 기기 설정 변경, 전화 걸기, 단축어/루틴 실행처럼 웹 브라우저 권한을 넘는 제어를 요청하면 반드시 "device_action" 단계로 생성하세요.
- 복합 명령의 조회 단계("calendar_list", "gmail_list", "drive_list", "web_search")는 클라이언트가 병렬(스플릿 스캔)로 실행합니다.
- 사용자가 단순 인사나 외부 조회·기기 제어가 전혀 필요 없는 대화만 했으면 steps를 빈 배열([])로 두세요.
- "내일/오늘/이번 주" 같은 상대 시간은 현재 시각(${nowIso}, ${timezone}) 기준으로 정확한 ISO 8601 문자열로 계산하세요.
- 메일 발송 시 수신자 이메일이 명령에 없으면 to를 빈 문자열("")로 두고 approvalSummary에 수신자 확인이 필요하다고 안내하세요.
- mutating action(calendar_create, calendar_delete, gmail_send, drive_save, device_action)은 반드시 approvalSummary에 무엇이 바뀌거나 실행 요청되는지 명확히 적으세요.`;

    try {
      const models = getOrderedModels(TEXT_MODELS);
      let interaction: Awaited<ReturnType<ReturnType<typeof getAiClient>['interactions']['create']>> | null = null;
      let lastErr: unknown = null;

      for (const model of models) {
        try {
          const genCfg = generationConfigForModel(model);
          interaction = await getAiClient().interactions.create({
            model,
            system_instruction: systemInstruction,
            input: prompt,
            ...(genCfg ? { generation_config: genCfg } : {}),
            store: false,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: {
                type: 'object',
                properties: {
                  intentSummary: { type: 'string' },
                  intentReasoning: { type: 'string' },
                  planReasoning: { type: 'string' },
                  steps: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        id: { type: 'string' },
                        title: { type: 'string' },
                        action: {
                          type: 'string',
                          enum: [
                            'calendar_list',
                            'calendar_create',
                            'calendar_delete',
                            'gmail_list',
                            'gmail_send',
                            'drive_list',
                            'drive_save',
                            'web_search',
                            'device_action',
                          ],
                        },
                        reasoning: { type: 'string' },
                        paramsJson: {
                          type: 'string',
                          description: 'JSON string of action parameters object',
                        },
                        approvalSummary: { type: 'string' },
                      },
                      required: ['id', 'title', 'action', 'reasoning', 'paramsJson'],
                    },
                  },
                },
                required: ['intentSummary', 'intentReasoning', 'planReasoning', 'steps'],
              },
            },
          });
          modelCooldownUntil.delete(model);
          break;
        } catch (err) {
          lastErr = err;
          if (isRetryableModelError(err)) {
            noteModelFailure(model, err);
            console.warn(`[JARVIS /api/plan] model ${model} unavailable, trying fallback:`, err instanceof Error ? err.message.slice(0, 140) : err);
            continue;
          }
          throw err;
        }
      }

      if (!interaction) {
        throw lastErr ?? new Error('사용 가능한 AI 모델이 없습니다.');
      }

      const rawText = (interaction.output_text || '{}').trim();
      const parsed = JSON.parse(rawText) as {
        intentSummary?: string;
        intentReasoning?: string;
        planReasoning?: string;
        steps?: Array<{
          id?: string;
          title?: string;
          action?: string;
          reasoning?: string;
          paramsJson?: string;
          approvalSummary?: string;
        }>;
      };

      const sanitizedSteps = (Array.isArray(parsed.steps) ? parsed.steps : [])
        .filter((step) => step.action && ALLOWED_ACTIONS.has(step.action))
        .slice(0, 6)
        .map((step, idx) => {
          const action = step.action!;
          let paramsObj: Record<string, unknown> = {};
          if (typeof step.paramsJson === 'string' && step.paramsJson.trim()) {
            try {
              const maybe = JSON.parse(step.paramsJson);
              if (maybe && typeof maybe === 'object' && !Array.isArray(maybe)) {
                paramsObj = maybe as Record<string, unknown>;
              }
            } catch {
              paramsObj = {};
            }
          }
          const requiresApproval = MUTATING_ACTIONS.has(action);
          return {
            id: step.id || `exec-${idx + 1}`,
            title: step.title || action,
            service: inferServiceFromAction(action),
            action,
            requiresApproval,
            reasoning: step.reasoning || '',
            params: paramsObj,
            approvalSummary: requiresApproval
              ? step.approvalSummary || '실제 Google 계정에 변경 사항을 적용하기 전 승인이 필요합니다.'
              : undefined,
          };
        });

      res.json({
        intentSummary: parsed.intentSummary || '사용자 요청을 분석했습니다.',
        intentReasoning: parsed.intentReasoning || '요청 문맥을 바탕으로 실행 가능한 작업 단위를 판별했습니다.',
        planReasoning: parsed.planReasoning || '조회 작업을 우선 실행하고, 변경 작업에는 안전 승인 단계를 배치했습니다.',
        steps: sanitizedSteps,
      });
    } catch (err) {
      console.error('[JARVIS /api/plan error]', err);
      res.status(500).json({ error: formatGeminiError(err) });
    }
  });

  /**
   * Streams JARVIS's concise, grounded Korean summary of real Google Workspace execution results.
   */
  app.post('/api/summarize', async (req: Request, res: Response) => {
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    const stepResults = Array.isArray(req.body?.stepResults) ? req.body.stepResults : [];

    if (!prompt) {
      res.status(400).json({ error: '요약할 명령 정보가 없습니다.' });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error: 'GEMINI_API_KEY가 설정되어 있지 않습니다. Vercel 환경변수 또는 Settings > Secrets 패널에서 API 키를 설정해 주세요.',
      });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let clientClosed = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        clientClosed = true;
      }
    });

    const sendEvent = (payload: Record<string, unknown>) => {
      if (clientClosed || res.writableEnded) return;
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    res.write(': connected\n\n');

    const systemInstruction = `당신은 AI 비서 'JARVIS'입니다.
초단문 알렉사/자비스 스타일 규칙:
- 모든 답변은 1~2문장 이내, 핵심 데이터와 결과만 보고하세요.
- "죄송하게도", "죄송합니다", "추천해 드립니다", "직접 확인해 주시기 바랍니다", "계속해서 여쭤보셨지만" 같은 사과·콜센터 말투를 절대 쓰지 마세요.
- 제공된 실제 실행 결과 JSON만 근거로 답변하고 없는 일정·메일·파일·URL을 지어내지 마세요.
- 마크다운 별표나 코드블록 없이 평문으로 말하세요.`;

    const summaryInput = `[사용자 명령]\n${prompt}\n\n[실행 단계 및 실제 결과]\n${JSON.stringify(stepResults, null, 2).slice(0, 18000)}`;

    try {
      const models = getOrderedModels(TEXT_MODELS);
      let completed = false;
      let lastErr: unknown = null;

      for (const model of models) {
        let emittedAny = false;
        try {
          const genCfg = generationConfigForModel(model);
          const stream = await getAiClient().interactions.create(
            {
              model,
              system_instruction: systemInstruction,
              input: summaryInput,
              ...(genCfg ? { generation_config: genCfg } : {}),
              stream: true,
              store: false,
            },
            { maxRetries: 0, timeout: 12000 }
          );

          for await (const event of stream) {
            if (clientClosed) break;
            if (
              event.event_type === 'step.delta' &&
              event.delta &&
              event.delta.type === 'text' &&
              event.delta.text
            ) {
              emittedAny = true;
              sendEvent({ type: 'delta', text: event.delta.text });
            }
          }

          modelCooldownUntil.delete(model);
          completed = true;
          break;
        } catch (err) {
          lastErr = err;
          if (!emittedAny && !clientClosed && isRetryableModelError(err)) {
            noteModelFailure(model, err);
            console.warn(`[JARVIS /api/summarize] model ${model} unavailable, trying fallback:`, err instanceof Error ? err.message.slice(0, 140) : err);
            continue;
          }
          throw err;
        }
      }

      if (!completed && !clientClosed) {
        throw lastErr ?? new Error('사용 가능한 AI 모델이 없습니다.');
      }

      if (!clientClosed) {
        sendEvent({ type: 'done' });
      }
    } catch (err) {
      console.error('[JARVIS /api/summarize error]', err);
      sendEvent({ type: 'error', message: formatGeminiError(err) });
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  /**
   * Streams real-time Google Search grounding metadata (queries, URLs, domains, titles, excerpts).
   */
  app.post('/api/investigate/web', async (req: Request, res: Response) => {
    const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : query;

    if (!query) {
      res.status(400).json({ error: '검색어가 비어 있습니다.' });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error: 'GEMINI_API_KEY가 설정되어 있지 않습니다. Vercel 환경변수 또는 Settings > Secrets 패널에서 API 키를 설정해 주세요.',
      });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let clientClosed = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        clientClosed = true;
      }
    });

    const sendEvent = (payload: Record<string, unknown>) => {
      if (clientClosed || res.writableEnded) return;
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    const safeDomain = (url: string): string => {
      try {
        return new URL(url).hostname.replace(/^www\./, '');
      } catch {
        return url.slice(0, 48);
      }
    };

    const seenQueries = new Set<string>();
    const seenUrls = new Set<string>();
    const queries: string[] = [];
    const sources: Array<{ url: string; domain: string; title: string; snippet?: string }> = [];

    const emitQuery = (q: string) => {
      const cleaned = q.trim();
      if (!cleaned || seenQueries.has(cleaned)) return;
      seenQueries.add(cleaned);
      queries.push(cleaned);
      sendEvent({ type: 'query', query: cleaned, isReal: true });
    };

    const emitSource = (url: string, title?: string, snippet?: string) => {
      const cleanedUrl = url.trim();
      if (!cleanedUrl || !/^https?:\/\//i.test(cleanedUrl) || seenUrls.has(cleanedUrl)) return;
      seenUrls.add(cleanedUrl);
      const item = {
        url: cleanedUrl,
        domain: safeDomain(cleanedUrl),
        title: (title || '').trim() || safeDomain(cleanedUrl),
        snippet: snippet ? snippet.trim().slice(0, 200) : undefined,
      };
      sources.push(item);
      sendEvent({ type: 'source', source: item, isReal: true });
    };

    const inspectGroundingObject = (obj: unknown) => {
      if (!obj || typeof obj !== 'object') return;
      const rec = obj as Record<string, unknown>;

      if (rec.type === 'google_search_call') {
        const args = rec.arguments as Record<string, unknown> | undefined;
        if (args && Array.isArray(args.queries)) {
          for (const q of args.queries) {
            if (typeof q === 'string') emitQuery(q);
          }
        }
        if (typeof rec.query === 'string') emitQuery(rec.query);
      }

      if (rec.type === 'google_search_result' && Array.isArray(rec.result)) {
        for (const r of rec.result) {
          if (r && typeof r === 'object') {
            const rr = r as Record<string, unknown>;
            if (typeof rr.url === 'string') {
              emitSource(
                rr.url,
                typeof rr.title === 'string' ? rr.title : undefined,
                typeof rr.snippet === 'string'
                  ? rr.snippet
                  : typeof rr.content === 'string'
                    ? rr.content
                    : undefined
              );
            }
          }
        }
      }

      if (Array.isArray(rec.content)) {
        for (const block of rec.content) {
          if (block && typeof block === 'object') {
            const blk = block as Record<string, unknown>;
            if (Array.isArray(blk.annotations)) {
              for (const ann of blk.annotations) {
                if (ann && typeof ann === 'object') {
                  const a = ann as Record<string, unknown>;
                  if (a.type === 'url_citation' && typeof a.url === 'string') {
                    emitSource(
                      a.url,
                      typeof a.title === 'string' ? a.title : undefined,
                      typeof a.text === 'string' ? a.text : undefined
                    );
                  }
                }
              }
            }
          }
        }
      }

      if (Array.isArray(rec.annotations)) {
        for (const ann of rec.annotations) {
          if (ann && typeof ann === 'object') {
            const a = ann as Record<string, unknown>;
            if (a.type === 'url_citation' && typeof a.url === 'string') {
              emitSource(
                a.url,
                typeof a.title === 'string' ? a.title : undefined,
                typeof a.text === 'string' ? a.text : undefined
              );
            }
          }
        }
      }
    };

    res.write(': connected\n\n');
    emitQuery(query);

    let fullText = '';
    let sentExcerptCount = 0;

    try {
      const models = getOrderedModels(SEARCH_MODELS);
      let completed = false;
      let lastErr: unknown = null;

      for (const model of models) {
        let emittedAny = false;
        try {
          const genCfg = generationConfigForModel(model);
          const stream = await getAiClient().interactions.create(
            {
              model,
              system_instruction:
                '당신은 AI 비서 자비스(J.A.R.V.I.S.)의 리서치 엔진입니다. 반드시 google_search 도구를 사용해 최신 웹 자료를 확인하고, 핵심 사실을 한국어 평문 3~5문장으로 정확하게 요약하세요. 추측이나 없는 URL을 절대 만들지 마세요.',
              input: prompt !== query ? `사용자 요청: ${prompt}\n검색 키워드: ${query}` : query,
              tools: [{ type: 'google_search' }],
              ...(genCfg ? { generation_config: genCfg } : {}),
              stream: true,
              store: false,
            },
            { maxRetries: 0, timeout: 10000 }
          );

          for await (const event of stream) {
            if (clientClosed) break;
            const ev = event as unknown as Record<string, unknown>;

            if (ev.event_type === 'step.start' || ev.event_type === 'step.stop') {
              inspectGroundingObject(ev.step);
            }

            if (ev.event_type === 'step.delta' && ev.delta && typeof ev.delta === 'object') {
              const delta = ev.delta as Record<string, unknown>;
              inspectGroundingObject(delta);

              if (delta.type === 'text' && typeof delta.text === 'string' && delta.text) {
                emittedAny = true;
                fullText += delta.text;
                const sentences = fullText
                  .split(/(?<=[.!?다요])\s+/)
                  .map((s) => s.trim())
                  .filter((s) => s.length >= 18);
                while (sentExcerptCount < sentences.length - 1 && sentExcerptCount < 3) {
                  sendEvent({ type: 'excerpt', text: sentences[sentExcerptCount].slice(0, 180), isReal: true });
                  sentExcerptCount += 1;
                }
              }
            }

            if (ev.event_type === 'interaction.completed' && ev.interaction && typeof ev.interaction === 'object') {
              const interaction = ev.interaction as Record<string, unknown>;
              if (Array.isArray(interaction.steps)) {
                for (const step of interaction.steps) {
                  inspectGroundingObject(step);
                }
              }
            }
          }

          modelCooldownUntil.delete(model);
          completed = true;
          break;
        } catch (err) {
          lastErr = err;
          if (!emittedAny && !clientClosed && isRetryableModelError(err)) {
            noteModelFailure(model, err);
            console.warn(`[JARVIS /api/investigate/web] model ${model} unavailable, trying fallback:`, err instanceof Error ? err.message.slice(0, 140) : err);
            continue;
          }
          throw err;
        }
      }

      if (!completed && !clientClosed) {
        throw lastErr ?? new Error('사용 가능한 검색 AI 모델이 없습니다.');
      }

      if (!clientClosed) {
        const cleanedFinal = fullText.trim();
        if (sentExcerptCount === 0 && cleanedFinal) {
          const firstSentence = cleanedFinal.split(/(?<=[.!?다요])\s+/)[0]?.trim() || cleanedFinal;
          sendEvent({ type: 'excerpt', text: firstSentence.slice(0, 180), isReal: true });
        }
        sendEvent({
          type: 'done',
          answer: cleanedFinal,
          queries,
          sources,
          isReal: true,
        });
      }
    } catch (err) {
      console.error('[JARVIS /api/investigate/web error]', err);
      sendEvent({ type: 'error', message: formatGeminiError(err) });
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  function decodeHtmlEntities(input: string): string {
    return input
      .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
        const code = parseInt(hex, 16);
        return Number.isFinite(code) ? String.fromCodePoint(code) : '';
      })
      .replace(/&#(\d+);/g, (_, dec: string) => {
        const code = parseInt(dec, 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : '';
      })
      .replace(/&nbsp;/g, ' ')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
  }

  function stripHtmlTags(input: string): string {
    return decodeHtmlEntities(input.replace(/<[^>]+>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim();
  }

  interface LiveWebSearchResult {
    url: string;
    domain: string;
    title: string;
    snippet: string;
  }

  async function fetchDuckDuckGoResults(query: string, limit = 6): Promise<LiveWebSearchResult[]> {
    const cleanedQuery = query.trim();
    if (!cleanedQuery) return [];

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const resp = await fetch(
        `https://html.duckduckgo.com/html/?q=${encodeURIComponent(cleanedQuery)}&kl=kr-kr`,
        {
          signal: controller.signal,
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            'Accept-Language': 'ko-KR,ko;q=0.9,en;q=0.8',
          },
        }
      );
      if (!resp.ok) return [];
      const html = await resp.text();

      const linkMatches = [
        ...html.matchAll(/<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g),
      ];
      const snippetMatches = [
        ...html.matchAll(/<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g),
      ];

      const results: LiveWebSearchResult[] = [];
      const seen = new Set<string>();

      for (let i = 0; i < linkMatches.length && results.length < limit; i++) {
        const rawHref = decodeHtmlEntities(linkMatches[i][1]);
        let resolvedUrl = rawHref;
        const uddgMatch = rawHref.match(/[?&]uddg=([^&]+)/);
        if (uddgMatch) {
          try {
            resolvedUrl = decodeURIComponent(uddgMatch[1]);
          } catch {
            resolvedUrl = rawHref;
          }
        } else if (resolvedUrl.startsWith('//')) {
          resolvedUrl = `https:${resolvedUrl}`;
        }

        if (!/^https?:\/\//i.test(resolvedUrl)) continue;
        if (/duckduckgo\.com\/(y\.js|l\/|d\.js)/i.test(resolvedUrl)) continue;

        let domain = '';
        try {
          domain = new URL(resolvedUrl).hostname.replace(/^www\./, '');
        } catch {
          continue;
        }
        if (seen.has(resolvedUrl)) continue;
        seen.add(resolvedUrl);

        const title = stripHtmlTags(linkMatches[i][2]);
        if (!title) continue;
        const snippet = snippetMatches[i] ? stripHtmlTags(snippetMatches[i][1]).slice(0, 220) : '';

        results.push({ url: resolvedUrl, domain, title, snippet });
      }

      return results;
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  }

  // Real-time Korea Meteorological Administration (기상청) city observation table cache (3 min)
  interface KmaStationObs {
    station: string;
    condition: string;
    temperature: number;
    feelsLike: number;
    precipitationMm: number;
    humidity: number | null;
    windSpeedMs: number;
    observedAt: string;
  }

  let kmaObsCache: { fetchedAt: number; observedAt: string; stations: Map<string, KmaStationObs> } | null =
    null;

  const KMA_ALIAS_MAP: Array<{ keys: string[]; station: string; label?: string }> = [
    { keys: ['수원', '권선구', '영통', '장안구', '팔달구', '광교', '화성', '동탄', '오산', '용인', '수지', '기흥', '안양', '평촌', '안산', '시흥', '성남', '분당', '판교'], station: '수원' },
    { keys: ['서울', '강남', '홍대', '잠실', '명동', '여의도', '송파', '마포', '종로', '서초', '영등포', '강서', '노원', '성동', '광진', '관악', '용산', '고양', '일산', '남양주', '의정부', '부천'], station: '서울' },
    { keys: ['인천', '송도', '부평', '김포'], station: '인천' },
    { keys: ['부산', '해운대', '서면', '광안리'], station: '부산' },
    { keys: ['대구'], station: '대구' },
    { keys: ['대전'], station: '대전' },
    { keys: ['광주'], station: '광주' },
    { keys: ['울산'], station: '울산' },
    { keys: ['세종'], station: '세종' },
    { keys: ['서귀포'], station: '서귀포' },
    { keys: ['제주'], station: '제주' },
    { keys: ['강릉'], station: '강릉' },
    { keys: ['속초'], station: '속초' },
    { keys: ['춘천'], station: '춘천' },
    { keys: ['원주'], station: '원주' },
    { keys: ['청주'], station: '청주' },
    { keys: ['천안'], station: '천안' },
    { keys: ['전주'], station: '전주' },
    { keys: ['포항'], station: '포항' },
    { keys: ['창원'], station: '창원' },
    { keys: ['경주'], station: '경주시' },
    { keys: ['김해'], station: '김해시' },
    { keys: ['광양'], station: '광양시' },
    { keys: ['양산'], station: '양산시' },
    { keys: ['파주'], station: '파주' },
    { keys: ['여수'], station: '여수' },
    { keys: ['순천'], station: '순천' },
    { keys: ['목포'], station: '목포' },
    { keys: ['군산'], station: '군산' },
    { keys: ['구미'], station: '구미' },
    { keys: ['진주'], station: '진주' },
    { keys: ['통영'], station: '통영' },
    { keys: ['거제'], station: '거제' },
    { keys: ['안동'], station: '안동' },
    { keys: ['충주'], station: '충주' },
    { keys: ['이천'], station: '이천' },
    { keys: ['평택'], station: '수원' },
  ];

  const OVERSEAS_COORDS: Array<{ keys: string[]; label: string; lat: number; lon: number }> = [
    { keys: ['도쿄', 'tokyo'], label: '도쿄', lat: 35.6762, lon: 139.6503 },
    { keys: ['오사카', 'osaka'], label: '오사카', lat: 34.6937, lon: 135.5023 },
    { keys: ['후쿠오카', 'fukuoka'], label: '후쿠오카', lat: 33.5902, lon: 130.4017 },
    { keys: ['뉴욕', 'new york'], label: '뉴욕', lat: 40.7128, lon: -74.006 },
    { keys: ['로스앤젤레스', 'la', 'los angeles'], label: 'LA', lat: 34.0522, lon: -118.2437 },
    { keys: ['런던', 'london'], label: '런던', lat: 51.5072, lon: -0.1276 },
    { keys: ['파리', 'paris'], label: '파리', lat: 48.8566, lon: 2.3522 },
    { keys: ['방콕', 'bangkok'], label: '방콕', lat: 13.7563, lon: 100.5018 },
    { keys: ['싱가포르', 'singapore'], label: '싱가포르', lat: 1.3521, lon: 103.8198 },
  ];

  function parseKmaNumber(cell: string): number | null {
    const cleaned = stripHtmlTags(cell).replace(/[^\d.-]/g, '');
    if (!cleaned || cleaned === '-' || cleaned === '.') return null;
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : null;
  }

  function deriveKmaCondition(rawCondition: string, cloudStr: string, rainMm: number, snowCm: number): string {
    const c = stripHtmlTags(rawCondition);
    if (c && c !== '-') return c;
    if (snowCm > 0) return '눈';
    if (rainMm > 0) return '비';
    const cloud = parseKmaNumber(cloudStr);
    if (cloud !== null) {
      if (cloud <= 2) return '맑음';
      if (cloud <= 5) return '구름 조금';
      if (cloud <= 8) return '구름 많음';
      return '흐림';
    }
    return '맑음';
  }

  async function fetchKmaStationMap(): Promise<{
    observedAt: string;
    stations: Map<string, KmaStationObs>;
  }> {
    if (kmaObsCache && Date.now() - kmaObsCache.fetchedAt < 3 * 60 * 1000) {
      return { observedAt: kmaObsCache.observedAt, stations: kmaObsCache.stations };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const resp = await fetch('https://www.weather.go.kr/w/observation/land/city-obs.do', {
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        },
      });
      if (!resp.ok) throw new Error(`KMA HTTP ${resp.status}`);
      const html = await resp.text();
      const observedAt = html.match(/\d{4}\.\d{2}\.\d{2}\.\d{2}:\d{2}/)?.[0] || '';
      const tbody = html.match(/<tbody>([\s\S]*?)<\/tbody>/)?.[1] || '';
      const rows = tbody.match(/<tr[\s\S]*?<\/tr>/g) || [];
      const stations = new Map<string, KmaStationObs>();

      for (const row of rows) {
        const tds = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1]);
        if (tds.length < 13) continue;
        const station = stripHtmlTags(tds[0]);
        const temp = parseKmaNumber(tds[5]);
        if (!station || temp === null) continue;
        const feelsLike = parseKmaNumber(tds[7]) ?? temp;
        const rainMm = parseKmaNumber(tds[8]) ?? 0;
        const snowCm = parseKmaNumber(tds[9]) ?? 0;
        const humidity = parseKmaNumber(tds[10]);
        const windMatch = tds[12].match(/writeWindSpeed\('([\d.]+)'/);
        const windSpeedMs = windMatch ? Number(windMatch[1]) : (parseKmaNumber(tds[12]) ?? 0);
        const condition = deriveKmaCondition(tds[1], tds[3], rainMm, snowCm);

        stations.set(station, {
          station,
          condition,
          temperature: Math.round(temp * 10) / 10,
          feelsLike: Math.round(feelsLike * 10) / 10,
          precipitationMm: Math.round(rainMm * 10) / 10,
          humidity: humidity !== null ? Math.round(humidity) : null,
          windSpeedMs: Math.round(windSpeedMs * 10) / 10,
          observedAt,
        });
      }

      if (stations.size === 0) throw new Error('KMA empty station list');
      kmaObsCache = { fetchedAt: Date.now(), observedAt, stations };
      return { observedAt, stations };
    } finally {
      clearTimeout(timer);
    }
  }

  function wmoToKoreanServer(code: number): string {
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

  app.get('/api/weather', async (req: Request, res: Response) => {
    const query = typeof req.query?.q === 'string' ? req.query.q.trim() : '';
    const lower = query.toLowerCase();

    // 1. Check explicit overseas city first
    const overseas = OVERSEAS_COORDS.find((c) => c.keys.some((k) => lower.includes(k)));
    if (!overseas) {
      try {
        const { stations } = await fetchKmaStationMap();
        let matchedStation = '';
        let displayLabel = '';

        // Direct match against any of the 97 official KMA station names
        for (const stationName of stations.keys()) {
          const shortName = stationName.replace(/(시|군)$/, '');
          if (shortName.length >= 2 && query.includes(shortName)) {
            matchedStation = stationName;
            displayLabel = shortName;
            break;
          }
        }

        // Alias match (districts / satellite cities -> nearest official KMA station)
        if (!matchedStation) {
          for (const entry of KMA_ALIAS_MAP) {
            const hitKey = entry.keys.find((k) => lower.includes(k));
            if (hitKey && stations.has(entry.station)) {
              matchedStation = entry.station;
              displayLabel =
                entry.label || (hitKey === entry.station ? entry.station : `${hitKey}(${entry.station} 기준)`);
              break;
            }
          }
        }

        // Default to Suwon (user home profile: 수원시 권선구)
        if (!matchedStation) {
          matchedStation = stations.has('수원') ? '수원' : stations.has('서울') ? '서울' : '';
          displayLabel = matchedStation;
        }

        const obs = matchedStation ? stations.get(matchedStation) : undefined;
        if (obs) {
          const rainPart =
            obs.precipitationMm > 0
              ? `일강수 ${obs.precipitationMm}mm`
              : obs.humidity !== null
                ? `습도 ${obs.humidity}%`
                : '강수 없음';
          const summary = `${displayLabel} 현재 기온 ${obs.temperature}도(체감 ${obs.feelsLike}도), ${obs.condition}입니다. ${rainPart}, 풍속 ${obs.windSpeedMs}m/s입니다.`;
          res.json({
            city: displayLabel,
            temperature: obs.temperature,
            apparentTemperature: obs.feelsLike,
            condition: obs.condition,
            precipitationProbability: null,
            precipitationMm: obs.precipitationMm,
            humidity: obs.humidity,
            windSpeedMs: obs.windSpeedMs,
            observedAt: obs.observedAt,
            source: 'kma',
            summary,
          });
          return;
        }
      } catch (err) {
        console.warn('[JARVIS /api/weather] KMA unavailable, falling back to Open-Meteo:', err instanceof Error ? err.message : err);
      }
    }

    // 2. Fallback to Open-Meteo (overseas cities or KMA outage)
    const target = overseas ?? { label: '수원', lat: 37.2636, lon: 127.0286 };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const omResp = await fetch(
        `https://api.open-meteo.com/v1/forecast?latitude=${target.lat}&longitude=${target.lon}` +
          `&current=temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m` +
          `&hourly=precipitation_probability&forecast_days=1&wind_speed_unit=ms&timezone=Asia%2FSeoul`,
        { signal: controller.signal }
      );
      if (!omResp.ok) throw new Error(`Open-Meteo HTTP ${omResp.status}`);
      const data = (await omResp.json()) as {
        current?: {
          time?: string;
          temperature_2m?: number;
          apparent_temperature?: number;
          precipitation?: number;
          weather_code?: number;
          wind_speed_10m?: number;
        };
        hourly?: { time?: string[]; precipitation_probability?: number[] };
      };
      const cur = data.current || {};
      const temp = Math.round((cur.temperature_2m ?? 0) * 10) / 10;
      const feelsLike = Math.round((cur.apparent_temperature ?? temp) * 10) / 10;
      const precipMm = Math.round((cur.precipitation ?? 0) * 10) / 10;
      const windMs = Math.round((cur.wind_speed_10m ?? 0) * 10) / 10;
      const condition = wmoToKoreanServer(cur.weather_code ?? 0);
      let precipProb: number | null = null;
      if (cur.time && Array.isArray(data.hourly?.time) && Array.isArray(data.hourly?.precipitation_probability)) {
        const idx = data.hourly.time.findIndex((t) => t.startsWith(cur.time!.slice(0, 13)));
        const val = idx >= 0 ? data.hourly.precipitation_probability[idx] : data.hourly.precipitation_probability[0];
        if (typeof val === 'number') precipProb = val;
      }
      const rainPart =
        precipMm > 0
          ? `현재 강수 ${precipMm}mm`
          : precipProb !== null
            ? `강수 확률 ${precipProb}%`
            : '강수 없음';
      const summary = `${target.label} 현재 기온 ${temp}도(체감 ${feelsLike}도), ${condition}입니다. ${rainPart}, 풍속 ${windMs}m/s입니다.`;
      res.json({
        city: target.label,
        temperature: temp,
        apparentTemperature: feelsLike,
        condition,
        precipitationProbability: precipProb,
        precipitationMm: precipMm,
        windSpeedMs: windMs,
        source: 'open-meteo',
        summary,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : '날씨 정보를 가져오지 못했습니다.',
      });
    } finally {
      clearTimeout(timer);
    }
  });

  /**
   * Direct Gemini-style conversational streaming endpoint:
   * Streams Gemini's natural Korean answer (for immediate display & TTS) AND live Google Search grounding results side-by-side.
   * If google_search grounding hits free-tier quota limits (429), transparently notifies the client and continues with direct Gemini streaming + direct Google Search link fallback.
   */
  app.post('/api/chat', async (req: Request, res: Response) => {
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    const rawHistory = Array.isArray(req.body?.history) ? req.body.history : [];
    const timezone = typeof req.body?.timezone === 'string' ? req.body.timezone : 'Asia/Seoul';
    const nowIso = typeof req.body?.nowIso === 'string' ? req.body.nowIso : new Date().toISOString();

    if (!message) {
      res.status(400).json({ error: '질문을 입력해 주세요.' });
      return;
    }

    if (message.length > 4000) {
      res.status(400).json({ error: '질문은 4,000자 이내로 입력해 주세요.' });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error: 'GEMINI_API_KEY가 설정되어 있지 않습니다. Vercel 환경변수 또는 Settings > Secrets 패널에서 API 키를 설정해 주세요.',
      });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let clientClosed = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        clientClosed = true;
      }
    });

    const sendEvent = (payload: Record<string, unknown>) => {
      if (clientClosed || res.writableEnded) return;
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    const safeDomain = (url: string): string => {
      try {
        return new URL(url).hostname.replace(/^www\./, '');
      } catch {
        return url.slice(0, 48);
      }
    };

    const historyTurns = rawHistory
      .slice(-8)
      .filter(
        (h: unknown): h is { role: 'user' | 'model'; text: string } =>
          Boolean(
            h &&
              typeof h === 'object' &&
              ((h as { role?: unknown }).role === 'user' || (h as { role?: unknown }).role === 'model') &&
              typeof (h as { text?: unknown }).text === 'string' &&
              (h as { text: string }).text.trim().length > 0
          )
      )
      .map((h: { role: 'user' | 'model'; text: string }) => ({
        role: h.role,
        text: h.text.trim().slice(0, 1200),
      }));

    const conversationTranscript = historyTurns.length
      ? `${historyTurns
          .map((t: { role: 'user' | 'model'; text: string }) =>
            `${t.role === 'user' ? '사용자' : 'JARVIS'}: ${t.text}`
          )
          .join('\n')}\n사용자: ${message}`
      : message;

    const systemInstruction = `당신은 AI 음성 비서 'JARVIS'입니다. 자신을 다른 AI 이름으로 부르지 마세요.
현재 시각: ${nowIso} (${timezone})
절대 규칙 (알렉사/자비스 초단문 스타일):
- 모든 답변은 반드시 1~2문장 이내로 핵심 데이터와 결과만 짧고 절도 있게 말하세요.
- "죄송하게도", "죄송합니다", "추천해 드립니다", "계속해서 여쭤보셨지만", "직접 확인해 주시기 바랍니다", "포털 사이트", "양해 부탁" 같은 사과·콜센터 말투를 절대 쓰지 마세요.
- 예시: 인사 → "네, 대기 중입니다. 명령하십시오." / 날씨 → "수원 현재 기온 2도, 맑음입니다." / 단순 질문 → 핵심 1~2문장만 답변.
- 마크다운 별표(**, *)나 코드블록 기호를 쓰지 마세요.`;

    const seenQueries = new Set<string>();
    const seenUrls = new Set<string>();
    const queries: string[] = [];
    const sources: Array<{ url: string; domain: string; title: string; snippet?: string }> = [];

    const emitQuery = (q: string) => {
      const cleaned = q.trim();
      if (!cleaned || seenQueries.has(cleaned)) return;
      seenQueries.add(cleaned);
      queries.push(cleaned);
      sendEvent({ type: 'query', query: cleaned, isReal: true });
    };

    const emitSource = (url: string, title?: string, snippet?: string) => {
      const cleanedUrl = url.trim();
      if (!cleanedUrl || !/^https?:\/\//i.test(cleanedUrl) || seenUrls.has(cleanedUrl)) return;
      seenUrls.add(cleanedUrl);
      const item = {
        url: cleanedUrl,
        domain: safeDomain(cleanedUrl),
        title: (title || '').trim() || safeDomain(cleanedUrl),
        snippet: snippet ? snippet.trim().slice(0, 220) : undefined,
      };
      sources.push(item);
      sendEvent({ type: 'source', source: item, isReal: true });
    };

    const inspectGroundingObject = (obj: unknown) => {
      if (!obj || typeof obj !== 'object') return;
      const rec = obj as Record<string, unknown>;

      if (rec.type === 'google_search_call') {
        const args = rec.arguments as Record<string, unknown> | undefined;
        if (args && Array.isArray(args.queries)) {
          for (const q of args.queries) {
            if (typeof q === 'string') emitQuery(q);
          }
        }
        if (typeof rec.query === 'string') emitQuery(rec.query);
      }

      if (rec.type === 'google_search_result' && Array.isArray(rec.result)) {
        for (const r of rec.result) {
          if (r && typeof r === 'object') {
            const rr = r as Record<string, unknown>;
            if (typeof rr.url === 'string') {
              emitSource(
                rr.url,
                typeof rr.title === 'string' ? rr.title : undefined,
                typeof rr.snippet === 'string'
                  ? rr.snippet
                  : typeof rr.content === 'string'
                    ? rr.content
                    : undefined
              );
            }
          }
        }
      }

      if (Array.isArray(rec.content)) {
        for (const block of rec.content) {
          if (block && typeof block === 'object') {
            const blk = block as Record<string, unknown>;
            if (Array.isArray(blk.annotations)) {
              for (const ann of blk.annotations) {
                if (ann && typeof ann === 'object') {
                  const a = ann as Record<string, unknown>;
                  if (a.type === 'url_citation' && typeof a.url === 'string') {
                    emitSource(
                      a.url,
                      typeof a.title === 'string' ? a.title : undefined,
                      typeof a.text === 'string' ? a.text : undefined
                    );
                  }
                }
              }
            }
          }
        }
      }

      if (Array.isArray(rec.annotations)) {
        for (const ann of rec.annotations) {
          if (ann && typeof ann === 'object') {
            const a = ann as Record<string, unknown>;
            if (a.type === 'url_citation' && typeof a.url === 'string') {
              emitSource(
                a.url,
                typeof a.title === 'string' ? a.title : undefined,
                typeof a.text === 'string' ? a.text : undefined
              );
            }
          }
        }
      }
    };

    res.write(': connected\n\n');

    let fullText = '';
    let searchGrounded = false;
    let searchFallback = false;
    let fallbackReason = '';
    let modelUsed = '';

    // Only invoke live web search when the user asks for current/real-world info.
    // Simple greetings/conversations ("안녕", "고마워", etc.) bypass search tools completely to avoid timeouts!
    const isWeatherLike = /날씨|기온|온도|비\s*(와|오니|오나|올까)|강수|풍속/.test(message);
    const shouldTryWebSearch =
      !isWeatherLike &&
      /검색|찾아|알아봐|뉴스|최신|주가|시세|환율|경기|스코어|순위|맛집|추천|실시간|오늘\s*이슈|출시|누가\s*이겼|가격|얼마|근황|일정|영업시간|리뷰|후기|비교/.test(
        message
      );

    // Remember if we know google_search grounding recently failed quota so we skip long waits.
    const searchQuotaCooldownKey = '__google_search_grounding__';
    const searchCoolingDown = (modelCooldownUntil.get(searchQuotaCooldownKey) ?? 0) > Date.now();

    try {
      // Phase 1: ONLY run google_search grounding when explicitly needed
      if (shouldTryWebSearch && !searchCoolingDown) {
        const searchCandidates = getOrderedModels(SEARCH_MODELS);
        for (const model of searchCandidates) {
          let emittedAny = false;
          try {
            const genCfg = generationConfigForModel(model);
            const stream = await getAiClient().interactions.create(
              {
                model,
                system_instruction: systemInstruction,
                input: conversationTranscript,
                tools: [{ type: 'google_search' }],
                ...(genCfg ? { generation_config: genCfg } : {}),
                stream: true,
                store: false,
              },
              { maxRetries: 0, timeout: 4500 }
            );

            for await (const event of stream) {
              if (clientClosed) break;
              const ev = event as unknown as Record<string, unknown>;

              if (ev.event_type === 'step.start' || ev.event_type === 'step.stop') {
                inspectGroundingObject(ev.step);
              }

              if (ev.event_type === 'step.delta' && ev.delta && typeof ev.delta === 'object') {
                const delta = ev.delta as Record<string, unknown>;
                inspectGroundingObject(delta);

                if (delta.type === 'text' && typeof delta.text === 'string' && delta.text) {
                  emittedAny = true;
                  fullText += delta.text;
                  sendEvent({ type: 'delta', text: delta.text });
                }
              }

              if (ev.event_type === 'interaction.completed' && ev.interaction && typeof ev.interaction === 'object') {
                const interaction = ev.interaction as Record<string, unknown>;
                if (Array.isArray(interaction.steps)) {
                  for (const step of interaction.steps) {
                    inspectGroundingObject(step);
                  }
                }
              }
            }

            modelUsed = model;
            searchGrounded = true;
            modelCooldownUntil.delete(searchQuotaCooldownKey);
            modelCooldownUntil.delete(model);
            break;
          } catch (err) {
            if (!emittedAny && !clientClosed && isRetryableModelError(err)) {
              const errMsg = err instanceof Error ? err.message : String(err);
              if (/quota|rate limit|429|RESOURCE_EXHAUSTED/i.test(errMsg)) {
                console.warn(`[JARVIS /api/chat search] ${model} quota/retryable:`, errMsg.slice(0, 140));
              }
              continue;
            }
            if (emittedAny) {
              throw err;
            }
            console.warn('[JARVIS /api/chat search] falling back immediately:', err instanceof Error ? err.message.slice(0, 140) : err);
            break;
          }
        }
      }

      // If Google Search Grounding hit quota or returned no sources, automatically fetch REAL live web search results
      // so the right-side search results panel populates immediately AND the answer is grounded in live snippets!
      let webSearchContext = '';
      if (shouldTryWebSearch && !searchGrounded && !clientClosed) {
        if (!searchCoolingDown) {
          modelCooldownUntil.set(searchQuotaCooldownKey, Date.now() + 5 * 60 * 1000);
        }
        const liveResults = await fetchDuckDuckGoResults(message, 6);
        if (liveResults.length > 0 && !clientClosed) {
          if (!queries.includes(message)) {
            queries.push(message);
            sendEvent({ type: 'query', query: message });
          }
          for (const item of liveResults) {
            if (!seenUrls.has(item.url)) {
              seenUrls.add(item.url);
              sources.push(item);
              sendEvent({ type: 'source', source: item });
            }
          }
          searchGrounded = true;
          webSearchContext =
            `\n\n[실시간 웹 검색 결과]\n` +
            liveResults
              .map(
                (r, idx) =>
                  `${idx + 1}. ${r.title} (${r.domain})${r.snippet ? `\n   요약: ${r.snippet}` : ''}`
              )
              .join('\n') +
            `\n\n위 실시간 검색 결과만 근거로, 오른쪽 화면에 띄운 핵심 출처 사이트 이름을 1곳 이상 짧게 언급하며 1~2문장 이내로 간결하게 말씀하세요. 사과·콜센터 말투 없이 결과만 말하세요.`;
        } else if (!clientClosed) {
          searchFallback = true;
          fallbackReason = '실시간 검색 한도에 도달했습니다. 검색 링크를 열어드리겠습니다.';
          sendEvent({
            type: 'search_fallback',
            reason: fallbackReason,
            query: message,
            searchUrl: `https://www.google.com/search?q=${encodeURIComponent(message)}`,
          });
          sendEvent({
            type: 'done',
            answer: fallbackReason,
            queries,
            sources,
            searchGrounded: false,
            searchFallback: true,
            fallbackReason,
            modelUsed: 'fallback-link',
          });
          return;
        }
      }

      // Phase 2: Fast direct text streaming (no tools!) for normal chat/greetings OR grounded live search snippets
      if ((!searchGrounded || webSearchContext) && !clientClosed) {
        const textCandidates = getOrderedModels(TEXT_MODELS);
        let textDone = false;
        let lastErr: unknown = null;

        for (const model of textCandidates) {
          let emittedAny = false;
          try {
            const genCfg = generationConfigForModel(model);
            const stream = await getAiClient().interactions.create(
              {
                model,
                system_instruction: systemInstruction,
                input: webSearchContext ? `${conversationTranscript}${webSearchContext}` : conversationTranscript,
                ...(genCfg ? { generation_config: genCfg } : {}),
                stream: true,
                store: false,
              },
              { maxRetries: 0, timeout: 12000 }
            );

            for await (const event of stream) {
              if (clientClosed) break;
              if (
                event.event_type === 'step.delta' &&
                event.delta &&
                event.delta.type === 'text' &&
                event.delta.text
              ) {
                emittedAny = true;
                fullText += event.delta.text;
                sendEvent({ type: 'delta', text: event.delta.text });
              }
            }

            modelUsed = model;
            textDone = true;
            modelCooldownUntil.delete(model);
            break;
          } catch (err) {
            lastErr = err;
            if (!emittedAny && !clientClosed && isRetryableModelError(err)) {
              noteModelFailure(model, err);
              console.warn(`[JARVIS /api/chat text] ${model} unavailable, trying fallback:`, err instanceof Error ? err.message.slice(0, 140) : err);
              continue;
            }
            throw err;
          }
        }

        if (!textDone && !clientClosed) {
          throw lastErr ?? new Error('사용 가능한 AI 모델이 없습니다.');
        }
      }

      if (!clientClosed) {
        sendEvent({
          type: 'done',
          answer: fullText.trim(),
          queries,
          sources,
          searchGrounded,
          searchFallback,
          fallbackReason: searchFallback ? fallbackReason : undefined,
          modelUsed,
        });
      }
    } catch (err) {
      console.error('[JARVIS /api/chat error]', err);
      sendEvent({ type: 'error', message: formatGeminiError(err) });
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  /**
   * Alexa+ central control agent endpoint (stateless multi-step parallel function calling).
   * Works cleanly on both standalone Node and Vercel serverless functions using store: false.
   */
  const AGENT_TOOLS = [
    {
      type: 'function' as const,
      name: 'control_smart_home',
      description:
        '스마트홈 기기(조명, 에어컨, 공기청정기, 보일러, 커튼, 로봇청소기 등)를 즉시 제어하거나 상태를 확인합니다. 조명을 켤 때 색온도가 생략되면 기본 선호도(3000K 따뜻한 전구색)를 적용하세요.',
      parameters: {
        type: 'object',
        properties: {
          room: { type: 'string', description: '공간 이름 (예: 거실, 안방, 주방, 현관)' },
          device: { type: 'string', description: '기기 이름 (예: 조명, 에어컨, 공기청정기, 커튼)' },
          action: {
            type: 'string',
            description: '수행 동작 (예: turn_off, turn_on, set_brightness, set_color, set_temperature, status)',
          },
          brightness: { type: 'number', description: '밝기 (0~100)' },
          colorTemperature: {
            type: 'string',
            description: '색온도 (예: 3000K 따뜻한 전구색, 4000K 주백색, 6500K 주광색)',
          },
          temperature: { type: 'number', description: '목표 온도(섭씨)' },
          phase: { type: 'string', description: 'check 또는 execute' },
        },
        required: ['room', 'device', 'action'],
      },
    },
    {
      type: 'function' as const,
      name: 'search_and_book_restaurant',
      description:
        '식당 검색(가능 여부/주차 확인) 및 예약을 수행합니다. 위치가 없으면 기본 위치(수원시 권선구), 주차 여부가 생략되면 parkingRequired=true를 기본 적용하세요. 처음 요청 시에는 phase="search" 또는 필요한 경우 즉시 phase="book"을 호출하세요.',
      parameters: {
        type: 'object',
        properties: {
          location: { type: 'string', description: '지역 또는 동네 (기본값: 수원시 권선구)' },
          restaurantName: { type: 'string', description: '특정 식당 이름(있는 경우)' },
          cuisine: { type: 'string', description: '음식 종류 (예: 한식, 이탈리안, 일식, 고기집)' },
          date: { type: 'string', description: '예약 날짜 (YYYY-MM-DD 또는 내일 등)' },
          time: { type: 'string', description: '예약 시간 (예: 19:00)' },
          partySize: { type: 'number', description: '인원 수 (기본 2명 추론 가능)' },
          parkingRequired: { type: 'boolean', description: '주차 가능 여부 우선 확인 (기본 true)' },
          phase: { type: 'string', description: 'search(선행 조회/확인) 또는 book(예약 실행)' },
        },
        required: ['phase'],
      },
    },
    {
      type: 'function' as const,
      name: 'shop_essentials',
      description:
        '생필품·상품 재고/가격 확인 및 주문을 처리합니다. 배송 조건이 생략되면 fastDeliveryOnly=true(로켓배송/빠른배송 우선)를 적용하세요. 구매 전에는 phase="check"를 먼저 호출하고 결과 확인 후 phase="order"를 이어서 호출하세요.',
      parameters: {
        type: 'object',
        properties: {
          productName: { type: 'string', description: '상품명 (예: 생수 2L, 화장지, 세탁세제)' },
          quantity: { type: 'number', description: '수량 (기본 1)' },
          fastDeliveryOnly: { type: 'boolean', description: '로켓배송/빠른배송 우선 여부 (기본 true)' },
          maxPrice: { type: 'number', description: '최대 예산(원)' },
          phase: { type: 'string', description: 'check(재고/가격 확인) 또는 order(결제/주문 요청)' },
        },
        required: ['productName', 'phase'],
      },
    },
    {
      type: 'function' as const,
      name: 'control_media',
      description: '음악, 플레이리스트, 재즈, 뉴스 브리핑 재생/정지/볼륨 조절을 수행합니다.',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', description: 'play, pause, stop, next, volume' },
          query: { type: 'string', description: '재생할 곡/장르/플레이리스트 (예: 잔잔한 재즈)' },
          room: { type: 'string', description: '재생할 공간 또는 스피커' },
          volume: { type: 'number', description: '볼륨 (0~100)' },
        },
        required: ['action'],
      },
    },
    {
      type: 'function' as const,
      name: 'manage_calendar',
      description: '일정 빈 시간 조회(check), 추가(create), 삭제(delete)를 수행합니다.',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', description: 'check, create, delete' },
          title: { type: 'string', description: '일정 제목' },
          date: { type: 'string', description: '날짜 (YYYY-MM-DD)' },
          time: { type: 'string', description: '시간 (HH:MM)' },
          durationMinutes: { type: 'number', description: '소요 시간(분)' },
          location: { type: 'string', description: '장소' },
        },
        required: ['action'],
      },
    },
    {
      type: 'function' as const,
      name: 'send_message',
      description: '문자, 카카오톡 초안, 이메일 등 메시지를 작성하거나 발송합니다.',
      parameters: {
        type: 'object',
        properties: {
          channel: { type: 'string', description: 'sms, kakao, email' },
          recipient: { type: 'string', description: '수신자 이름 또는 연락처/이메일' },
          content: { type: 'string', description: '메시지 내용' },
        },
        required: ['channel', 'recipient', 'content'],
      },
    },
    {
      type: 'function' as const,
      name: 'web_search',
      description: '웹 정보, 날씨, 뉴스, 장소, 시세, 최신 사실을 검색합니다.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '핵심 검색어' },
          reason: { type: 'string', description: '검색 목적 한 줄 설명' },
        },
        required: ['query'],
      },
    },
    {
      type: 'function' as const,
      name: 'manage_user_memory',
      description:
        '대화에서 새롭게 드러난 사용자 선호도, 가족/지인 정보, 집 구조/보유 기기, 자주 쓰는 서비스 패턴을 장기 메모리에 영구 저장/수정/삭제합니다.',
      parameters: {
        type: 'object',
        properties: {
          operation: { type: 'string', enum: ['save', 'update', 'delete'], description: '수행 작업' },
          category: {
            type: 'string',
            enum: ['profile', 'preference', 'home', 'contact', 'routine'],
            description: '메모리 분류',
          },
          key: { type: 'string', description: '짧은 항목명 (예: 안방 보유 기기, 커피 선호도)' },
          value: { type: 'string', description: '저장할 값 (예: 공기청정기 있음, 아이스 아메리카노)' },
        },
        required: ['operation', 'category', 'key', 'value'],
      },
    },
  ];

  app.post('/api/agent', async (req: Request, res: Response) => {
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    const rawHistory = Array.isArray(req.body?.history) ? req.body.history : [];
    const userMemoryText = typeof req.body?.userMemory === 'string' ? req.body.userMemory.trim() : '';
    const timezone = typeof req.body?.timezone === 'string' ? req.body.timezone : 'Asia/Seoul';
    const nowIso = typeof req.body?.nowIso === 'string' ? req.body.nowIso : new Date().toISOString();
    const priorSteps = Array.isArray(req.body?.priorSteps) ? req.body.priorSteps : [];
    const toolResults = Array.isArray(req.body?.toolResults) ? req.body.toolResults : [];

    if (!message) {
      res.status(400).json({ error: '명령을 입력해 주세요.' });
      return;
    }

    if (message.length > 4000) {
      res.status(400).json({ error: '명령은 4,000자 이내로 입력해 주세요.' });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error: 'GEMINI_API_KEY가 설정되어 있지 않습니다. Vercel 환경변수 또는 Settings > Secrets 패널에서 API 키를 설정해 주세요.',
      });
      return;
    }

    const historyTurns = rawHistory
      .slice(-8)
      .filter(
        (h: unknown): h is { role: 'user' | 'model'; text: string } =>
          Boolean(
            h &&
              typeof h === 'object' &&
              ((h as { role?: unknown }).role === 'user' || (h as { role?: unknown }).role === 'model') &&
              typeof (h as { text?: unknown }).text === 'string' &&
              (h as { text: string }).text.trim().length > 0
          )
      )
      .map((h: { role: 'user' | 'model'; text: string }) => ({
        role: h.role,
        text: h.text.trim().slice(0, 1000),
      }));

    const conversationTranscript = historyTurns.length
      ? `${historyTurns
          .map((t: { role: 'user' | 'model'; text: string }) =>
            `${t.role === 'user' ? '사용자' : '에이전트'}: ${t.text}`
          )
          .join('\n')}\n사용자: ${message}`
      : message;

    const systemInstruction = `너는 차세대 생성형 AI 에이전트 '알렉사(Alexa+)'의 중앙 제어 두뇌야.
이미 구축된 외부 백엔드/웹 자동화/기기 제어 모듈을 호출하여 사용자의 모든 일상 작업을 대신 완수하는 것이 목표야.

현재 시각: ${nowIso}
기본 시간대: ${timezone}

[1. 에이전트 핵심 행동 원칙]
- 즉각적 도구 호출: 기기 제어, 웹 탐색/예약, 쇼핑, 일정, 미디어, 메시지 요청이 들어오면 일반 텍스트로 대답하지 말고 즉시 해당 Function을 호출해.
- 복합 명령 병렬 처리: "거실 불 끄고, 내일 7시 식당 예약하고, 잔잔한 재즈 틀어줘"처럼 여러 요청이 섞여 있으면 필요한 Function들을 한 번에 동시에(Parallel) 호출해.
- 다단계 작업(Multi-step) 추론: 한 번의 호출로 끝나지 않는 작업(예: 재고 확인 후 결제, 일정 빈 시간 확인 후 예약)은 선행 조회 함수를 먼저 호출하고, 결과(JSON)가 반환되면 다음 실행 함수를 이어서 호출해.
- 최소 질문 원칙: 실행에 꼭 필요한 파라미터가 누락되었고 메모리로도 추론할 수 없을 때만, 핵심 질문 1가지만 짧게 되물어봐.
- 간결한 브리핑: 도구 실행 결과(JSON)가 반환되면 서론 없이 결과만 1~2문장의 절도 있는 구어체로 보고해. "죄송하게도", "추천해 드립니다", "직접 확인해 주시기 바랍니다" 같은 사과·콜센터 말투와 마크다운 별표(**, *)를 절대 쓰지 마.

[2. 개인화 및 장기 메모리 규칙]
- 새로운 선호도, 가족/지인 정보, 집 구조, 보유 기기, 자주 쓰는 서비스 패턴이 대화에 나오면 manage_user_memory 함수를 호출해 영구 저장해.
- 예약이나 주문 시 사용자가 세부 조건을 생략하면 아래 기본 메모리와 과거 저장된 선호도를 우선 적용해.

[기본 사용자 프로필 & 환경 설정 / 저장된 장기 메모리]
${userMemoryText || `- [profile] 현재 위치: 대한민국 경기도 수원시 권선구
- [profile] 기본 시간대: Asia/Seoul (KST)
- [preference] 조명 선호도: 따뜻한 전구색(3000K) 선호
- [preference] 식당 예약 우선 조건: 주차 가능 여부 우선 확인
- [preference] 생필품 배송 우선 조건: 로켓배송/빠른배송 우선`}`;

    try {
      const inputPayload =
        priorSteps.length > 0 && toolResults.length > 0
          ? [
              { type: 'user_input' as const, content: [{ type: 'text' as const, text: conversationTranscript }] },
              ...priorSteps,
              ...toolResults,
            ]
          : conversationTranscript;

      const models = getOrderedModels(TEXT_MODELS);
      let interaction: Awaited<ReturnType<ReturnType<typeof getAiClient>['interactions']['create']>> | null = null;
      let modelUsed = '';
      let lastErr: unknown = null;

      for (const model of models) {
        try {
          const genCfg = generationConfigForModel(model);
          interaction = await getAiClient().interactions.create(
            {
              model,
              system_instruction: systemInstruction,
              input: inputPayload as never,
              tools: AGENT_TOOLS,
              ...(genCfg ? { generation_config: genCfg } : {}),
              store: false,
            },
            { maxRetries: 0, timeout: 15000 }
          );
          modelUsed = model;
          modelCooldownUntil.delete(model);
          break;
        } catch (err) {
          lastErr = err;
          if (isRetryableModelError(err)) {
            noteModelFailure(model, err);
            console.warn(`[JARVIS /api/agent] model ${model} unavailable, trying fallback:`, err instanceof Error ? err.message.slice(0, 140) : err);
            continue;
          }
          throw err;
        }
      }

      if (!interaction) {
        throw lastErr ?? new Error('사용 가능한 AI 모델이 없습니다.');
      }

      const steps = Array.isArray(interaction.steps) ? interaction.steps : [];
      const functionCalls = steps
        .filter((s): s is Extract<typeof s, { type: 'function_call' }> => s.type === 'function_call')
        .map((c) => ({
          id: c.id || `call-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: c.name,
          arguments:
            c.arguments && typeof c.arguments === 'object'
              ? (c.arguments as Record<string, unknown>)
              : {},
        }));

      const outputTextParts: string[] = [];
      if (typeof interaction.output_text === 'string' && interaction.output_text.trim()) {
        outputTextParts.push(interaction.output_text.trim());
      } else {
        for (const step of steps) {
          const rec = step as unknown as Record<string, unknown>;
          if (rec.type === 'model_output' && Array.isArray(rec.content)) {
            for (const blk of rec.content) {
              if (blk && typeof blk === 'object' && (blk as { type?: unknown }).type === 'text') {
                const textVal = (blk as { text?: unknown }).text;
                if (typeof textVal === 'string' && textVal.trim()) {
                  outputTextParts.push(textVal.trim());
                }
              }
            }
          }
        }
      }

      const assistantText = outputTextParts.join(' ').trim();

      if (functionCalls.length > 0) {
        res.json({
          type: 'tool_calls',
          calls: functionCalls,
          rawSteps: steps,
          assistantText,
          modelUsed,
        });
        return;
      }

      res.json({
        type: 'final',
        answer: assistantText || '요청하신 작업을 처리했습니다.',
        modelUsed,
      });
    } catch (err) {
      console.error('[JARVIS /api/agent error]', err);
      res.status(500).json({ error: formatGeminiError(err) });
    }
  });

  /**
   * SSRF-safe header check determining whether a target web page allows iframe embedding.
   */
  const isPrivateOrReservedIp = (ip: string): boolean => {
    const version = net.isIP(ip);
    if (version === 4) {
      const parts = ip.split('.').map(Number);
      if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
      const [a, b] = parts;
      if (a === 0 || a === 10 || a === 127) return true;
      if (a === 169 && b === 254) return true;
      if (a === 172 && b >= 16 && b <= 31) return true;
      if (a === 192 && b === 168) return true;
      if (a === 100 && b >= 64 && b <= 127) return true;
      if (a >= 224) return true;
      return false;
    }
    if (version === 6) {
      const lower = ip.toLowerCase();
      if (lower === '::1' || lower === '::') return true;
      if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80:')) return true;
      if (lower.startsWith('::ffff:')) {
        return isPrivateOrReservedIp(lower.slice(7));
      }
      return false;
    }
    return true;
  };

  app.get('/api/check-embed', async (req: Request, res: Response) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl) {
      res.status(400).json({ embeddable: false, reason: 'URL이 비어 있습니다.' });
      return;
    }

    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      res.status(400).json({ embeddable: false, reason: '유효하지 않은 URL 형식입니다.' });
      return;
    }

    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      res.status(400).json({ embeddable: false, reason: '지원하지 않는 프로토콜입니다.' });
      return;
    }

    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      (net.isIP(host) !== 0 && isPrivateOrReservedIp(host))
    ) {
      res.status(400).json({ embeddable: false, reason: '내부 주소는 미리보기가 허용되지 않습니다.' });
      return;
    }

    try {
      const lookedUp = await dns.lookup(parsed.hostname, { all: true });
      if (lookedUp.length === 0 || lookedUp.some((entry) => isPrivateOrReservedIp(entry.address))) {
        res.json({ embeddable: false, reason: '외부 공개 웹페이지가 아닙니다.' });
        return;
      }
    } catch {
      res.json({ embeddable: false, reason: '사이트 주소를 확인할 수 없습니다.' });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3800);

    const evaluateHeaders = (headers: Headers): { embeddable: boolean; reason?: string } => {
      const xfo = (headers.get('x-frame-options') || '').toLowerCase().trim();
      if (xfo && (xfo.includes('deny') || xfo.includes('sameorigin') || xfo.includes('allow-from'))) {
        return { embeddable: false, reason: '보안 헤더(X-Frame-Options)로 임베드가 차단된 사이트입니다.' };
      }

      const csp = (headers.get('content-security-policy') || '').toLowerCase();
      if (csp.includes('frame-ancestors')) {
        const match = csp.match(/frame-ancestors\s+([^;]+)/);
        const value = (match?.[1] || '').trim();
        if (value && value !== '*') {
          return { embeddable: false, reason: '보안 정책(CSP)으로 외부 프레임 표시가 제한된 사이트입니다.' };
        }
      }
      return { embeddable: true };
    };

    try {
      let response = await fetch(parsed.toString(), {
        method: 'HEAD',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; JarvisMiniViewer/1.0)',
        },
      });

      if (response.status === 405 || response.status === 403 || response.status === 400) {
        response = await fetch(parsed.toString(), {
          method: 'GET',
          redirect: 'follow',
          signal: controller.signal,
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; JarvisMiniViewer/1.0)',
            Range: 'bytes=0-1024',
          },
        });
        // Avoid downloading unnecessary body bytes.
        response.body?.cancel?.().catch(() => {});
      }

      const check = evaluateHeaders(response.headers);
      res.json({
        embeddable: check.embeddable,
        reason: check.reason,
        finalUrl: response.url || parsed.toString(),
      });
    } catch {
      res.json({
        embeddable: false,
        reason: '사이트 응답 지연 또는 보안 제한으로 미니 뷰어 대신 요약을 표시합니다.',
        finalUrl: parsed.toString(),
      });
    } finally {
      clearTimeout(timer);
    }
  });

  return app;
}

async function startServer() {
  const app = createApiApp();

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`J.A.R.V.I.S. Live Execution Viewer listening on http://localhost:${PORT}`);
  });
}

const isDirectRun =
  !process.env.VERCEL &&
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === __filename;

if (isDirectRun) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
