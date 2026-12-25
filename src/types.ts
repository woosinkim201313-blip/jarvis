export type AssistantStatus =
  | 'idle'
  | 'standby'
  | 'awakened'
  | 'listening'
  | 'thinking'
  | 'executing'
  | 'awaiting_approval'
  | 'speaking'
  | 'completed'
  | 'error';

export type WorkspaceService = 'drive' | 'gmail' | 'calendar' | 'web' | 'device' | 'system';

export type InvestigationSource = Exclude<WorkspaceService, 'system' | 'device'>;

export type ExecutionPhase = 'look' | 'act' | 'verify';

export type VerificationBadge = 'Verified' | 'Partial' | 'Fallback';

export interface VerificationCheck {
  id: string;
  label: string;
  status: 'pass' | 'warn' | 'fallback';
  detail: string;
}

export interface VerificationReport {
  badge: VerificationBadge;
  summary: string;
  checks: VerificationCheck[];
  verifiedAt: string;
}

export type SearchTrackStatus = 'pending' | 'running' | 'done' | 'fallback' | 'error';

export interface SearchTrack {
  id: string;
  label: string; // e.g., Q1, Q2, Q3
  query: string;
  status: SearchTrackStatus;
  startedAt?: number;
  elapsedMs: number;
  evidenceCount: number;
  fallbackReason?: string;
  fallbackUrl?: string;
  isReal: boolean;
}

export type ProactiveActionKind = 'command' | 'link' | 'copy_draft';

export interface ProactiveAction {
  id: string;
  label: string;
  kind: ProactiveActionKind;
  command?: string;
  url?: string;
  draftText?: string;
  reason?: string;
}

export type DeviceActionCategory =
  | 'app_open'
  | 'alarm'
  | 'timer'
  | 'setting'
  | 'media'
  | 'communication'
  | 'routine';

export interface DeviceActionPayload {
  category?: DeviceActionCategory;
  target?: string;
  actionLabel?: string;
  payload?: string;
  shortcutName?: string;
  deepLink?: string;
}

export type ExecutionAction =
  | 'intent_analysis'
  | 'plan_build'
  | 'calendar_list'
  | 'calendar_create'
  | 'calendar_delete'
  | 'gmail_list'
  | 'gmail_send'
  | 'drive_list'
  | 'drive_save'
  | 'web_search'
  | 'device_action'
  | 'verify'
  | 'summary';

export type StepStatus =
  | 'pending'
  | 'running'
  | 'awaiting_approval'
  | 'completed'
  | 'cancelled'
  | 'error';

export type InvestigationEventKind =
  | 'query'
  | 'filter'
  | 'source'
  | 'excerpt'
  | 'email_match'
  | 'calendar_event'
  | 'drive_file'
  | 'scan_progress'
  | 'fallback'
  | 'verify'
  | 'status';

export interface InvestigationEvent {
  id: string;
  source: InvestigationSource;
  kind: InvestigationEventKind;
  timestamp: string;
  label: string;
  detail?: string;
  meta?: string;
  url?: string;
  checked?: boolean;
  isReal: boolean;
}

export type SourceScanStatus = 'idle' | 'scanning' | 'done' | 'error';

export interface SourceMonitorEntry {
  source: InvestigationSource;
  status: SourceScanStatus;
  isReal: boolean;
  queryLabel?: string;
  count: number;
  lastPulseAt?: number;
  lastMessage?: string;
}

export interface EvidenceItem {
  id: string;
  source: InvestigationSource;
  title: string;
  subtitle?: string;
  excerpt?: string;
  url?: string;
  meta?: string;
  isReal: boolean;
}

export interface PlannedStep {
  id: string;
  title: string;
  service: WorkspaceService;
  action: ExecutionAction;
  requiresApproval: boolean;
  reasoning: string;
  params: Record<string, unknown>;
  approvalSummary?: string;
}

export interface ExecutionPlan {
  intentSummary: string;
  intentReasoning: string;
  planReasoning: string;
  steps: PlannedStep[];
}

export interface TimelineStep {
  id: string;
  index: number;
  title: string;
  service: WorkspaceService;
  action: ExecutionAction;
  status: StepStatus;
  reasoning: string;
  params: Record<string, unknown>;
  logs: string[];
  resultPreview?: unknown;
  resultText?: string;
  requiresApproval?: boolean;
  approvalSummary?: string;
  matchedEventId?: string;
  timestamp: string;
}

export interface ExecutionRun {
  id: string;
  prompt: string;
  startedAt: string;
  phase?: ExecutionPhase;
  verification?: VerificationReport;
  searchTracks?: SearchTrack[];
  proactiveActions?: ProactiveAction[];
  steps: TimelineStep[];
  finalSummary: string;
  isStreamingSummary: boolean;
  investigationEvents: InvestigationEvent[];
  sourceMonitors: Record<InvestigationSource, SourceMonitorEntry>;
  evidence: EvidenceItem[];
  isSimulated?: boolean;
}

export function createInitialSourceMonitors(): Record<InvestigationSource, SourceMonitorEntry> {
  return {
    web: { source: 'web', status: 'idle', isReal: true, count: 0 },
    gmail: { source: 'gmail', status: 'idle', isReal: true, count: 0 },
    calendar: { source: 'calendar', status: 'idle', isReal: true, count: 0 },
    drive: { source: 'drive', status: 'idle', isReal: true, count: 0 },
  };
}

export interface ChatSearchResult {
  url: string;
  domain: string;
  title: string;
  snippet?: string;
}

export type AgentToolCallStatus =
  | 'running'
  | 'awaiting_approval'
  | 'completed'
  | 'cancelled'
  | 'error';

export interface AgentToolCallRecord {
  id: string;
  name: string;
  label: string;
  args: Record<string, unknown>;
  status: AgentToolCallStatus;
  summary: string;
  result?: Record<string, unknown>;
  requiresApproval: boolean;
  isReal: boolean;
  searchUrl?: string;
}

export interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  isStreaming?: boolean;
  queries?: string[];
  sources?: ChatSearchResult[];
  searchGrounded?: boolean;
  searchFallback?: boolean;
  fallbackReason?: string;
  fallbackSearchUrl?: string;
  modelUsed?: string;
  /** Optional parallel/multi-step agent tool invocations */
  agentCalls?: AgentToolCallRecord[];
  /** Optional linked Workspace/Device run for explicit Calendar/Gmail/Drive/Device commands */
  linkedRunId?: string;
  isError?: boolean;
}

