import type { AgentToolCallRecord } from '../types';
import {
  applyMemoryOperation,
  type MemoryCategory,
  type MemoryEntry,
} from './memoryStore';

const ALEXA_AGENT_REGEX =
  /불\s*(꺼|켜|끄|켜줘|밝기|줄여|높여)|조명|전등|에어컨|공기청정기|보일러|커튼|로봇청소기|가전|식당|맛집\s*예약|예약해|예약하|주문해|주문하|결제|쇼핑|생필품|생수|화장지|세제|로켓배송|빠른배송|재즈|음악|노래|플레이리스트|틀어|재생해|볼륨|기억해|저장해|선호해|좋아해|싫어해|취향|우리\s*집|안방|거실|주방|현관|문자\s*보내|카톡\s*보내|메시지\s*보내/;

export function shouldUseAlexaAgent(prompt: string): boolean {
  return ALEXA_AGENT_REGEX.test(prompt);
}

const TOOL_LABELS: Record<string, string> = {
  control_smart_home: '스마트홈 기기 제어',
  search_and_book_restaurant: '식당 검색 · 예약',
  shop_essentials: '생필품 확인 · 주문',
  control_media: '미디어 · 음악 제어',
  manage_calendar: '일정 확인 · 관리',
  send_message: '메시지 작성 · 발송',
  web_search: '웹 검색',
  manage_user_memory: '장기 메모리 저장',
};

function sanitizeCategory(raw: unknown): MemoryCategory {
  if (raw === 'profile' || raw === 'preference' || raw === 'home' || raw === 'contact' || raw === 'routine') {
    return raw;
  }
  return 'preference';
}

export interface AgentToolExecutionOutcome {
  record: AgentToolCallRecord;
  toolResultJson: Record<string, unknown>;
  nextMemories?: MemoryEntry[];
}

export function executeAgentToolLocally(
  call: { id: string; name: string; arguments: Record<string, unknown> },
  memories: MemoryEntry[]
): AgentToolExecutionOutcome {
  const args = call.arguments || {};
  const label = TOOL_LABELS[call.name] || call.name;

  if (call.name === 'manage_user_memory') {
    const op = args.operation === 'delete' || args.operation === 'update' ? args.operation : 'save';
    const category = sanitizeCategory(args.category);
    const key = typeof args.key === 'string' ? args.key : '';
    const value = typeof args.value === 'string' ? args.value : '';
    const { next, result } = applyMemoryOperation(memories, op, category, key, value);
    return {
      nextMemories: next,
      toolResultJson: result,
      record: {
        id: call.id,
        name: call.name,
        label,
        args,
        status: result.status === 'error' ? 'error' : 'completed',
        summary:
          op === 'delete'
            ? `메모리 삭제: ${key}`
            : `${key} → ${value}`,
        result,
        requiresApproval: false,
        isReal: true,
      },
    };
  }

  if (call.name === 'control_smart_home') {
    const room = String(args.room || '거실');
    const device = String(args.device || '조명');
    const action = String(args.action || 'status');
    const isLightOn = /조명|불|전등/.test(device) && /on|brightness|color/i.test(action);
    const colorTemp =
      typeof args.colorTemperature === 'string' && args.colorTemperature.trim()
        ? args.colorTemperature
        : isLightOn
          ? '3000K 따뜻한 전구색 (기본 메모리 적용)'
          : undefined;

    const actionText =
      action === 'turn_off'
        ? '전원 끄기'
        : action === 'turn_on'
          ? '전원 켜기'
          : action;

    const appliedArgs = { ...args, ...(colorTemp ? { colorTemperature: colorTemp } : {}) };
    const result = {
      status: 'simulated_ok',
      room,
      device,
      action,
      ...(colorTemp ? { colorTemperature: colorTemp } : {}),
      ...(args.brightness !== undefined ? { brightness: args.brightness } : {}),
      ...(args.temperature !== undefined ? { temperature: args.temperature } : {}),
      note: '외부 스마트홈 허브 미연결 상태이므로 시뮬레이션으로 실행했습니다.',
    };

    return {
      toolResultJson: result,
      record: {
        id: call.id,
        name: call.name,
        label,
        args: appliedArgs,
        status: 'completed',
        summary: `${room} ${device} · ${actionText}${colorTemp ? ` (${colorTemp})` : ''}`,
        result,
        requiresApproval: false,
        isReal: false,
      },
    };
  }

  if (call.name === 'control_media') {
    const action = String(args.action || 'play');
    const query = typeof args.query === 'string' ? args.query : '기본 재생목록';
    const room = typeof args.room === 'string' ? args.room : '기본 스피커';
    const result = {
      status: 'simulated_ok',
      action,
      query,
      room,
      ...(args.volume !== undefined ? { volume: args.volume } : {}),
    };
    return {
      toolResultJson: result,
      record: {
        id: call.id,
        name: call.name,
        label,
        args,
        status: 'completed',
        summary:
          action === 'play'
            ? `${room}에서 “${query}” 재생 요청`
            : `${room} 미디어 동작: ${action}`,
        result,
        requiresApproval: false,
        isReal: false,
      },
    };
  }

  if (call.name === 'search_and_book_restaurant') {
    const location = String(args.location || '수원시 권선구');
    const phase = args.phase === 'book' ? 'book' : 'search';
    const date = String(args.date || '내일');
    const time = String(args.time || '19:00');
    const partySize = Number(args.partySize) || 2;
    const parkingRequired = args.parkingRequired !== false;
    const name = typeof args.restaurantName === 'string' && args.restaurantName.trim() ? args.restaurantName : '';
    const cuisine = typeof args.cuisine === 'string' && args.cuisine.trim() ? args.cuisine : '';
    const q = [location, name || cuisine || '맛집', parkingRequired ? '주차 가능' : ''].filter(Boolean).join(' ');
    const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(q)}`;

    if (phase === 'book') {
      const result = {
        status: 'awaiting_user_approval',
        location,
        restaurantName: name || '주차 가능 추천 식당 확인 필요',
        date,
        time,
        partySize,
        parkingRequired,
        note: '실제 식당 예약은 사용자 승인 후 진행됩니다.',
      };
      return {
        toolResultJson: result,
        record: {
          id: call.id,
          name: call.name,
          label: '식당 예약 요청 (승인 대기)',
          args: { ...args, location, parkingRequired, partySize, date, time },
          status: 'awaiting_approval',
          summary: `${location} ${name || cuisine || '식당'} · ${date} ${time} (${partySize}명, ${parkingRequired ? '주차 가능 우선' : '주차 무관'})`,
          result,
          requiresApproval: true,
          isReal: false,
          searchUrl,
        },
      };
    }

    const result = {
      status: 'search_ready',
      location,
      date,
      time,
      partySize,
      parkingRequired,
      searchUrl,
      note: '외부 예약 API 미연결 상태라 조건에 맞는 검색 링크를 준비했습니다.',
    };
    return {
      toolResultJson: result,
      record: {
        id: call.id,
        name: call.name,
        label,
        args: { ...args, location, parkingRequired, partySize, date, time },
        status: 'completed',
        summary: `${location} · ${date} ${time} ${parkingRequired ? '주차 가능 우선 ' : ''}검색 준비 완료`,
        result,
        requiresApproval: false,
        isReal: false,
        searchUrl,
      },
    };
  }

  if (call.name === 'shop_essentials') {
    const productName = String(args.productName || '생필품');
    const quantity = Number(args.quantity) || 1;
    const fastDeliveryOnly = args.fastDeliveryOnly !== false;
    const phase = args.phase === 'order' ? 'order' : 'check';
    const q = `${productName} ${fastDeliveryOnly ? '로켓배송 빠른배송' : ''}`.trim();
    const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(q)}`;

    if (phase === 'order') {
      const result = {
        status: 'awaiting_user_approval',
        productName,
        quantity,
        fastDeliveryOnly,
        note: '결제/주문은 사용자 승인 후에만 진행됩니다.',
      };
      return {
        toolResultJson: result,
        record: {
          id: call.id,
          name: call.name,
          label: '상품 주문 요청 (승인 대기)',
          args: { ...args, productName, quantity, fastDeliveryOnly },
          status: 'awaiting_approval',
          summary: `${productName} ${quantity}개 (${fastDeliveryOnly ? '로켓배송/빠른배송 우선' : '일반배송'}) 주문 승인 대기`,
          result,
          requiresApproval: true,
          isReal: false,
          searchUrl,
        },
      };
    }

    const result = {
      status: 'checked_with_link',
      productName,
      quantity,
      fastDeliveryOnly,
      inStockEstimate: '직접 링크에서 실시간 재고·가격 확인 필요',
      searchUrl,
    };
    return {
      toolResultJson: result,
      record: {
        id: call.id,
        name: call.name,
        label,
        args: { ...args, productName, quantity, fastDeliveryOnly },
        status: 'completed',
        summary: `${productName} ${quantity}개 재고/배송 조건 확인 (${fastDeliveryOnly ? '빠른배송 우선' : '일반'})`,
        result,
        requiresApproval: false,
        isReal: false,
        searchUrl,
      },
    };
  }

  if (call.name === 'send_message') {
    const channel = String(args.channel || 'sms');
    const recipient = String(args.recipient || '수신자 미지정');
    const content = String(args.content || '');
    const result = {
      status: 'awaiting_user_approval',
      channel,
      recipient,
      content,
    };
    return {
      toolResultJson: result,
      record: {
        id: call.id,
        name: call.name,
        label: '메시지 발송 (승인 대기)',
        args,
        status: 'awaiting_approval',
        summary: `[${channel.toUpperCase()}] ${recipient}에게 전송 대기: “${content.slice(0, 60)}”`,
        result,
        requiresApproval: true,
        isReal: false,
      },
    };
  }

  if (call.name === 'manage_calendar') {
    const action = String(args.action || 'check');
    const title = typeof args.title === 'string' ? args.title : '일정';
    const date = typeof args.date === 'string' ? args.date : '';
    const time = typeof args.time === 'string' ? args.time : '';
    const needsApproval = action === 'create' || action === 'delete';
    const result = {
      status: needsApproval ? 'awaiting_user_approval' : 'checked',
      action,
      title,
      date,
      time,
    };
    return {
      toolResultJson: result,
      record: {
        id: call.id,
        name: call.name,
        label: needsApproval ? `일정 ${action === 'delete' ? '삭제' : '추가'} (승인 대기)` : label,
        args,
        status: needsApproval ? 'awaiting_approval' : 'completed',
        summary: `${title} ${date} ${time}`.trim(),
        result,
        requiresApproval: needsApproval,
        isReal: false,
      },
    };
  }

  if (call.name === 'web_search') {
    const query = String(args.query || '');
    const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(query)}`;
    const result = {
      status: 'search_link_ready',
      query,
      searchUrl,
    };
    return {
      toolResultJson: result,
      record: {
        id: call.id,
        name: call.name,
        label,
        args,
        status: 'completed',
        summary: `“${query}” Google 검색 링크 준비됨`,
        result,
        requiresApproval: false,
        isReal: false,
        searchUrl,
      },
    };
  }

  const fallbackResult = { status: 'completed', tool: call.name, args };
  return {
    toolResultJson: fallbackResult,
    record: {
      id: call.id,
      name: call.name,
      label,
      args,
      status: 'completed',
      summary: `${label} 실행됨`,
      result: fallbackResult,
      requiresApproval: false,
      isReal: false,
    },
  };
}
