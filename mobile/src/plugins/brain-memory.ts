import { registerPlugin } from '@capacitor/core';

export type NativeMemory = {
  id: string;
  kind: string;
  title: string;
  body: string;
  tags: string;
  created: number;
  updated: number;
};

export type NativeAgentMemory = {
  id: string;
  agentId: string;
  kind: string;
  title: string;
  body: string;
  tags: string;
  created: number;
  updated: number;
};

export type NativeAgentTask = {
  id: string;
  agentId: string;
  taskTitle: string;
  dueTime: string;
  status: string;
  result: string;
  requiresApproval: boolean;
  source: string;
  created: number;
  updated: number;
};

export type NativeAgentBoardEntry = {
  id: string;
  sessionId: string;
  agentId: string;
  kind: string;
  message: string;
  round: number;
  created: number;
};

export type NativeKnowledgeChunk = {
  id: string;
  title: string;
  source: string;
  tags: string;
  agentId: string;
  content: string;
  created: number;
};

/** Native SQLite-backed memory brain (BrainMemoryPlugin.java). */
export interface BrainMemoryPlugin {
  put(options: { id?: string; kind?: string; title: string; body?: string; tags?: string[] }): Promise<{ memory: NativeMemory }>;
  get(options: { id: string }): Promise<{ memory: NativeMemory | null }>;
  all(options?: { limit?: number; kind?: string }): Promise<{ memories: NativeMemory[] }>;
  search(options: { query: string; limit?: number }): Promise<{ memories: NativeMemory[] }>;
  delete(options: { id: string }): Promise<{ deleted: number }>;
  clear(): Promise<void>;
  stats(): Promise<{ count: number; db: string }>;

  // Per-agent adaptive memory (`agent_memory` table keyed by `agent_id`)
  putAgentMemory(options: { id?: string; agentId: string; kind?: string; title: string; body?: string; tags?: string }): Promise<{ memory: NativeAgentMemory }>;
  allAgentMemory(options: { agentId: string; limit?: number }): Promise<{ memories: NativeAgentMemory[] }>;
  searchAgentMemory(options: { agentId: string; query: string; limit?: number }): Promise<{ memories: NativeAgentMemory[] }>;
  clearAgentMemory(options: { agentId: string }): Promise<void>;

  // Post-meeting & daytime assigned agent tasks (`agent_tasks` table)
  putAgentTask(options: {
    id?: string;
    agentId: string;
    taskTitle: string;
    dueTime?: string;
    status?: string;
    result?: string;
    requiresApproval?: boolean;
    source?: string;
  }): Promise<{ task: NativeAgentTask }>;
  listAgentTasks(options?: { agentId?: string; status?: string; limit?: number }): Promise<{ tasks: NativeAgentTask[] }>;
  updateAgentTaskStatus(options: { id: string; status: string; result?: string }): Promise<{ task: NativeAgentTask | null }>;
  deleteAgentTask(options: { id: string }): Promise<{ deleted: number }>;

  // Shared multi-agent message board (`agent_board` table)
  postAgentBoard(options: {
    id?: string;
    sessionId?: string;
    agentId: string;
    kind?: string;
    message: string;
    round?: number;
  }): Promise<{ entry: NativeAgentBoardEntry }>;
  listAgentBoard(options?: { sessionId?: string; limit?: number }): Promise<{ entries: NativeAgentBoardEntry[] }>;
  clearAgentBoard(options?: { sessionId?: string }): Promise<void>;

  // Knowledge Base / RAG (`knowledge_chunks` table)
  putKnowledgeChunk(options: { id?: string; title: string; source: string; tags?: string; agentId?: string; content: string }): Promise<{ chunk: NativeKnowledgeChunk }>;
  listKnowledgeChunks(options?: { agentId?: string; limit?: number }): Promise<{ chunks: NativeKnowledgeChunk[] }>;
  searchKnowledgeChunks(options: { query: string; agentId?: string; limit?: number }): Promise<{ chunks: NativeKnowledgeChunk[] }>;
  deleteKnowledgeChunk(options: { id: string }): Promise<{ deleted: number }>;
  clearKnowledgeChunks(options?: { source?: string }): Promise<void>;
}

export const BrainMemory = registerPlugin<BrainMemoryPlugin>('BrainMemory');
