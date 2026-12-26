import type { AgentId } from '../agents/registry';

export type VirtualRoomId = string;

export type RiskLevel = 'low' | 'medium' | 'high';

export type BoardStatus = 'idea' | 'in_progress' | 'done';

export type ArtifactKind = 'poem' | 'story' | 'spec' | 'design' | 'code_sketch' | 'lore';

export type WorldAgentAction =
  | 'speak'
  | 'reply'
  | 'move_room'
  | 'create_room'
  | 'create_artifact'
  | 'update_board'
  | 'idle';

export type WorldRoomMeta = {
  id: VirtualRoomId;
  name: string;
  description: string;
  createdBy?: string;
  createdAt?: number;
};

export const VIRTUAL_ROOMS: WorldRoomMeta[] = [
  { id: 'lounge', name: 'Lounge', description: 'Casual chat, brainstorming, and team check-ins.', createdBy: 'System' },
  { id: 'workshop', name: 'Workshop', description: 'Focused planning, coding ideas, and task review.', createdBy: 'System' },
  { id: 'stage', name: 'Stage', description: 'Poems, shayari, demos, and creative pitches.', createdBy: 'System' },
];

export type WorldAgentState = {
  id: AgentId;
  name: string;
  role: string;
  personaPrompt: string;
  accent: string;
  mood: string;
  state: 'idle' | 'thinking' | 'speaking' | 'moving';
  energy: number; // 0..100
  room: VirtualRoomId;
  enabled: boolean;
  lastActiveAt: number;
};

export type AgentMemoryEntry = {
  id: string;
  agentId: AgentId;
  kind: 'relationship' | 'preference' | 'summary' | 'note' | 'skill';
  subject?: string;
  content: string;
  updatedAt: number;
};

export type WorldArtifact = {
  id: string;
  title: string;
  kind: ArtifactKind;
  content: string;
  room: VirtualRoomId;
  createdByAgentId: string;
  createdByName: string;
  accent: string;
  riskLevel: RiskLevel;
  createdAt: number;
  sourceUrl?: string;
  sourceType?: 'github' | 'website';
  proposedBranch?: string;
  reviewStatus?: 'pending_review' | 'approved' | 'rejected';
};

export type RoomMessage = {
  id: string;
  senderType: 'agent' | 'user' | 'system';
  senderId: string;
  senderName: string;
  accent: string;
  room: VirtualRoomId;
  action: WorldAgentAction | 'user_broadcast' | 'user_task' | 'learn_skill' | 'system';
  replyTo?: string;
  mentions?: string[];
  text: string;
  mood?: string;
  decisionSummary?: string;
  riskLevel: RiskLevel;
  riskReason?: string;
  ts: number;
};

export type ProjectBoardItem = {
  id: string;
  title: string;
  detail: string;
  status: BoardStatus;
  assignedAgentId: AgentId;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
};

export type AuditLogEntry = {
  id: string;
  ts: number;
  agentId: string;
  agentName: string;
  action: string;
  riskLevel: RiskLevel;
  reason: string;
  excerpt: string;
  autoPaused: boolean;
};

export type WorldSettings = {
  enabled: boolean;
  tickIntervalSec: number; // 30..120
  maxTurnsPerHour: number; // 1..200
  turnTimestamps: number[];
};

export type WorldSnapshotMeta = {
  id: string;
  label: string;
  savedAt: number;
  roomCount: number;
  artifactCount: number;
  messageCount: number;
  boardCount: number;
  totalTicks: number;
};

export type WorldSnapshotRecord = {
  meta: WorldSnapshotMeta;
  state: WorldStateSnapshot;
};

export type WorldStateSnapshot = {
  version: 1;
  rooms: WorldRoomMeta[];
  agents: WorldAgentState[];
  roomMessages: RoomMessage[];
  agentMemories: AgentMemoryEntry[];
  artifacts: WorldArtifact[];
  relationships: Record<string, Record<string, number>>; // affinity -10..+10
  projectBoard: ProjectBoardItem[];
  auditLog: AuditLogEntry[];
  settings: WorldSettings;
  paused: boolean;
  pauseReason: string;
  lastTickAt: number;
  lastSnapshotAt: number;
  totalTicks: number;
  lastError: string;
};

export type AgentDecision = {
  action: WorldAgentAction;
  text: string;
  mood?: string;
  targetRoom?: VirtualRoomId;
  newRoomName?: string;
  newRoomDescription?: string;
  artifactTitle?: string;
  artifactKind?: ArtifactKind;
  artifactContent?: string;
  replyTo?: string;
  boardTitle?: string;
  boardDetail?: string;
  boardStatus?: BoardStatus;
  boardItemId?: string;
  memoryNote?: string;
  decisionSummary?: string;
};
