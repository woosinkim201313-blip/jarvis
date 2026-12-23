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

    const systemInstruction = `당신은 아이언맨의 AI 비서 '자비스(J.A.R.V.I.S.)'입니다.
간결하고 똑똑하며 침착한 한국어 존댓말로 결과를 브리핑하세요.
규칙:
- 제공된 실제 실행 결과 JSON(웹 검색 결과, Google Workspace 응답, 기기 액션 처리 상태)만 근거로 답변하세요. 없는 일정, 메일, 파일, URL을 절대로 지어내지 마세요.
- device_action 결과가 있으면 브라우저 보안상 직접 제어 대신 사용자 승인 후 단축어/루틴 자동화 또는 실행 링크로 전달했음을(취소 시 취소됨을) 자연스럽게 알려주세요.
- 결과가 비어 있으면 "조회된 항목이 없습니다"라고 명확히 보고하세요.
- 사용자가 취소한 단계가 있으면 안전하게 취소되어 계정에 변경이 없었음을 알리세요.
- 오류가 난 단계가 있으면 원인을 짧게 알리고 다음 조치를 제안하세요.
- 마크다운 별표나 코드블록 없이 읽기 편한 평문 2~5문장으로 정리하세요 (TTS로 읽기 자연스럽게).`;

    const summaryInput = `[사용자 명령]\n${prompt}\n\n[실행 단계 및 실제 결과]\n${JSON.stringify(stepResults, null, 2).slice(0, 18000)}`;

    try {
      const models = getOrderedModels(TEXT_MODELS);
      let completed = false;
      let lastErr: unknown = null;

      for (const model of models) {
        let emittedAny = false;
        try {
          const genCfg = generationConfigForModel(model);
          const stream = await getAiClient().interactions.create({
            model,
            system_instruction: systemInstruction,
            input: summaryInput,
            ...(genCfg ? { generation_config: genCfg } : {}),
            stream: true,
            store: false,
          });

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

    const systemInstruction = `당신은 자연스럽고 똑똑하며 빠른 한국어 AI 음성 비서 'JARVIS'입니다. 자신을 다른 AI 이름으로 부르지 말고 항상 JARVIS로만 응답하세요.
현재 시각: ${nowIso} (${timezone})
규칙:
- 답변은 음성(TTS)으로 들었을 때 가장 편안하고 자연스러운 한국어 존댓말 평문으로 작성하세요. 마크다운 별표(**, *)나 코드블록 기호는 불필요하게 쓰지 마세요.
- 핵심 결론을 먼저 2~5문장으로 명쾌하게 말하고, 필요한 경우에만 짧게 보충하세요.
- google_search 도구가 연결되어 최신 정보·뉴스·날씨·맛집·사실 확인이 필요하면 검색 결과를 근거로 답변하세요. 없는 URL이나 사실을 절대 지어내지 마세요.
- 이전 대화 맥락이 주어지면 자연스럽게 이어서 대답하세요.`;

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

    // Remember if we know google_search grounding recently failed quota so we skip long waits.
    const searchQuotaCooldownKey = '__google_search_grounding__';
    const searchCoolingDown = (modelCooldownUntil.get(searchQuotaCooldownKey) ?? 0) > Date.now();

    try {
      // Phase 1: Try real Gemini streaming WITH google_search grounding
      if (!searchCoolingDown) {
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
              { maxRetries: 0, timeout: 8000 }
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
            console.warn('[JARVIS /api/chat search] falling back to direct text:', err instanceof Error ? err.message.slice(0, 140) : err);
            break;
          }
        }
      }

      // Phase 2: If google_search grounding was unavailable/quota-limited, transparently fall back to plain Gemini chat streaming
      if (!searchGrounded && !clientClosed) {
        searchFallback = true;
        fallbackReason = '실시간 구글 검색 무료 한도에 도달해 AI 답변과 직접 Google 검색 링크로 안내합니다.';
        if (!searchCoolingDown) {
          modelCooldownUntil.set(searchQuotaCooldownKey, Date.now() + 5 * 60 * 1000);
        }
        sendEvent({
          type: 'search_fallback',
          reason: fallbackReason,
          query: message,
          searchUrl: `https://www.google.com/search?q=${encodeURIComponent(message)}`,
        });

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
                system_instruction: `${systemInstruction}\n(참고: 현재 실시간 웹 검색 도구가 일시적으로 연결되지 않았습니다. 최신 실시간 수치나 변동 정보는 단정하지 말고 직접 검색 링크로 확인하라고 짧게 안내하세요.)`,
                input: conversationTranscript,
                ...(genCfg ? { generation_config: genCfg } : {}),
                stream: true,
                store: false,
              },
              { maxRetries: 0, timeout: 15000 }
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
