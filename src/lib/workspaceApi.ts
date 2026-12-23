export class WorkspaceApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function fetchJson(url: string, token: string, init?: RequestInit) {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.headers ?? {}),
    },
  });

  if (res.status === 401) {
    throw new WorkspaceApiError('Google 인증이 만료되었습니다. 다시 로그인해 주세요.', 401);
  }

  if (!res.ok) {
    let detail = `Google API 오류 (${res.status})`;
    try {
      const errBody = (await res.json()) as { error?: { message?: string } };
      if (errBody.error?.message) detail = errBody.error.message;
    } catch {
      // keep fallback detail
    }
    throw new WorkspaceApiError(detail, res.status);
  }

  if (res.status === 204) return null;
  return res.json();
}

function encodeBase64UrlUtf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function encodeMimeHeader(value: string): string {
  if (/^[\x20-\x7E]*$/.test(value)) return value;
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `=?UTF-8?B?${btoa(binary)}?=`;
}

export interface CalendarEventItem {
  id: string;
  summary: string;
  start: string;
  end: string;
  location?: string;
  description?: string;
  htmlLink?: string;
}

export interface CalendarListMetaResult {
  items: CalendarEventItem[];
  timeMin: string;
  timeMax?: string;
  query?: string;
}

export async function listCalendarEventsWithMeta(
  token: string,
  params: { timeMin?: string; timeMax?: string; q?: string; maxResults?: number }
): Promise<CalendarListMetaResult> {
  const effectiveTimeMin = params.timeMin || new Date(Date.now() - 1000 * 60 * 60 * 6).toISOString();
  const query = new URLSearchParams({
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: String(Math.min(20, Math.max(1, params.maxResults ?? 10))),
    timeMin: effectiveTimeMin,
  });
  if (params.timeMax) query.set('timeMax', params.timeMax);
  if (params.q) query.set('q', params.q);

  const data = (await fetchJson(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events?${query.toString()}`,
    token
  )) as {
    items?: Array<{
      id: string;
      summary?: string;
      start?: { dateTime?: string; date?: string };
      end?: { dateTime?: string; date?: string };
      location?: string;
      description?: string;
      htmlLink?: string;
    }>;
  };

  return {
    items: (data.items ?? []).map((item) => ({
      id: item.id,
      summary: item.summary || '(제목 없음)',
      start: item.start?.dateTime || item.start?.date || '',
      end: item.end?.dateTime || item.end?.date || '',
      location: item.location,
      description: item.description,
      htmlLink: item.htmlLink,
    })),
    timeMin: effectiveTimeMin,
    timeMax: params.timeMax,
    query: params.q,
  };
}

export async function listCalendarEvents(
  token: string,
  params: { timeMin?: string; timeMax?: string; q?: string; maxResults?: number }
): Promise<CalendarEventItem[]> {
  const res = await listCalendarEventsWithMeta(token, params);
  return res.items;
}

export async function createCalendarEvent(
  token: string,
  params: { summary: string; startIso: string; endIso?: string; description?: string; location?: string }
): Promise<CalendarEventItem> {
  const startDate = new Date(params.startIso);
  const safeStart = Number.isNaN(startDate.getTime()) ? new Date(Date.now() + 3600000) : startDate;
  const parsedEnd = params.endIso ? new Date(params.endIso) : null;
  const safeEnd =
    parsedEnd && !Number.isNaN(parsedEnd.getTime()) && parsedEnd.getTime() > safeStart.getTime()
      ? parsedEnd
      : new Date(safeStart.getTime() + 60 * 60 * 1000);

  const data = (await fetchJson(
    'https://www.googleapis.com/calendar/v3/calendars/primary/events',
    token,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        summary: params.summary || '새 일정',
        description: params.description || undefined,
        location: params.location || undefined,
        start: { dateTime: safeStart.toISOString() },
        end: { dateTime: safeEnd.toISOString() },
      }),
    }
  )) as {
    id: string;
    summary?: string;
    start?: { dateTime?: string; date?: string };
    end?: { dateTime?: string; date?: string };
    location?: string;
  };

  return {
    id: data.id,
    summary: data.summary || params.summary,
    start: data.start?.dateTime || data.start?.date || safeStart.toISOString(),
    end: data.end?.dateTime || data.end?.date || safeEnd.toISOString(),
    location: data.location,
  };
}

export async function deleteCalendarEvent(token: string, eventId: string): Promise<void> {
  await fetchJson(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}`,
    token,
    { method: 'DELETE' }
  );
}

export interface GmailMessageItem {
  id: string;
  subject: string;
  from: string;
  date: string;
  snippet: string;
}

export interface GmailListMetaResult {
  messages: GmailMessageItem[];
  scannedCount: number;
  resultSizeEstimate: number;
  query?: string;
}

export async function listGmailMessagesWithMeta(
  token: string,
  params: { query?: string; maxResults?: number },
  callbacks?: {
    onScanInfo?: (info: { scannedCount: number; resultSizeEstimate: number; query?: string }) => void;
    onMessage?: (msg: GmailMessageItem, index: number, total: number) => void;
  }
): Promise<GmailListMetaResult> {
  const qs = new URLSearchParams({
    maxResults: String(Math.min(12, Math.max(1, params.maxResults ?? 6))),
  });
  if (params.query) qs.set('q', params.query);

  const list = (await fetchJson(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages?${qs.toString()}`,
    token
  )) as { messages?: Array<{ id: string }>; resultSizeEstimate?: number };

  const allIds = (list.messages ?? []).map((m) => m.id);
  const ids = allIds.slice(0, 6);
  const resultSizeEstimate =
    typeof list.resultSizeEstimate === 'number' ? list.resultSizeEstimate : allIds.length;

  callbacks?.onScanInfo?.({
    scannedCount: allIds.length,
    resultSizeEstimate,
    query: params.query,
  });

  if (ids.length === 0) {
    return { messages: [], scannedCount: 0, resultSizeEstimate, query: params.query };
  }

  const messages: GmailMessageItem[] = [];
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    const msg = (await fetchJson(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date`,
      token
    )) as {
      id: string;
      snippet?: string;
      payload?: { headers?: Array<{ name: string; value: string }> };
    };
    const headers = msg.payload?.headers ?? [];
    const getHeader = (name: string) =>
      headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value || '';
    const item: GmailMessageItem = {
      id: msg.id,
      subject: getHeader('Subject') || '(제목 없음)',
      from: getHeader('From') || '(발신자 정보 없음)',
      date: getHeader('Date') || '',
      snippet: msg.snippet || '',
    };
    messages.push(item);
    callbacks?.onMessage?.(item, i + 1, ids.length);
  }

  return {
    messages,
    scannedCount: allIds.length,
    resultSizeEstimate,
    query: params.query,
  };
}

export async function listGmailMessages(
  token: string,
  params: { query?: string; maxResults?: number }
): Promise<GmailMessageItem[]> {
  const res = await listGmailMessagesWithMeta(token, params);
  return res.messages;
}

export async function sendGmailMessage(
  token: string,
  params: { to: string; subject: string; body: string }
): Promise<{ id: string; threadId?: string }> {
  const rawMime = [
    `To: ${params.to}`,
    `Subject: ${encodeMimeHeader(params.subject || '(제목 없음)')}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    params.body || '',
  ].join('\r\n');

  const raw = encodeBase64UrlUtf8(rawMime);
  return (await fetchJson(
    'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
    token,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw }),
    }
  )) as { id: string; threadId?: string };
}

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  webViewLink?: string;
}

export async function listDriveFiles(
  token: string,
  params: { query?: string; maxResults?: number }
): Promise<DriveFileItem[]> {
  const qs = new URLSearchParams({
    pageSize: String(Math.min(15, Math.max(1, params.maxResults ?? 8))),
    orderBy: 'modifiedTime desc',
    fields: 'files(id,name,mimeType,modifiedTime,webViewLink)',
  });
  if (params.query) {
    qs.set('q', `trashed = false and name contains '${params.query.replace(/'/g, "\\'")}'`);
  } else {
    qs.set('q', 'trashed = false');
  }

  const data = (await fetchJson(
    `https://www.googleapis.com/drive/v3/files?${qs.toString()}`,
    token
  )) as { files?: DriveFileItem[] };

  return data.files ?? [];
}

export async function saveDriveFile(
  token: string,
  params: { fileName: string; content: string; mimeType?: string }
): Promise<DriveFileItem> {
  const boundary = `jarvis_boundary_${Date.now()}`;
  const mimeType = params.mimeType || 'text/plain';
  const metadata = {
    name: params.fileName || `jarvis-note-${Date.now()}.txt`,
    mimeType,
  };

  const body = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    `Content-Type: ${mimeType}; charset=UTF-8`,
    '',
    params.content || '',
    `--${boundary}--`,
  ].join('\r\n');

  return (await fetchJson(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,modifiedTime,webViewLink',
    token,
    {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    }
  )) as DriveFileItem;
}
