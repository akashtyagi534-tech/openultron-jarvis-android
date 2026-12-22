/**
 * Google Drive Auto-Sync (`/Jarvis-Brain/`) using Drive v3 REST API (`drive.file` scope).
 *
 * Stores the user's OAuth Access Token strictly in Android Keystore (`SecureKeys`) —
 * never hardcoded in source. Backs up & restores:
 *  - SQLite Brain (`memories`)
 *  - Per-Agent Adaptive Memory (`agent_memory`)
 *  - War Room Minutes (`agent_board`) & Task Reports (`agent_tasks`)
 *  - Knowledge Base Docs (`knowledge_chunks`)
 */
import { SecureKeys } from '../secure-keys';
import { recall, remember, type Memory } from '../memory/brain';
import { AGENT_IDS } from '../agents/registry';
import { listAgentMemories, putAgentMemory, type AgentMemoryRow } from '../agents/agentMemory';
import { listAgentBoard, listAgentTasks, postAgentBoard, putAgentTask, type AgentBoardEntry, type AgentTaskRow } from '../agents/workspaceStore';
import { listKnowledgeChunks, addKnowledgeDocument, type KnowledgeChunk } from '../knowledge/rag';

export const DRIVE_TOKEN_KEY = 'gdrive.accessToken';
const FOLDER_NAME = 'Jarvis-Brain';
const LAST_SYNC_KEY = 'jarvis.drive.lastSync';

export type DriveBackupSnapshot = {
  version: number;
  exportedAt: string;
  memories: Memory[];
  agentMemory: Record<string, AgentMemoryRow[]>;
  agentBoard: AgentBoardEntry[];
  agentTasks: AgentTaskRow[];
  knowledgeChunks: KnowledgeChunk[];
};

export async function getDriveAccessToken(): Promise<string> {
  try {
    const { value } = await SecureKeys.get({ key: DRIVE_TOKEN_KEY });
    return (value ?? '').trim();
  } catch {
    return '';
  }
}

export async function setDriveAccessToken(token: string): Promise<void> {
  const clean = token.trim();
  if (clean) await SecureKeys.set({ key: DRIVE_TOKEN_KEY, value: clean });
  else await SecureKeys.remove({ key: DRIVE_TOKEN_KEY });
}

export function getLastDriveSync(): string {
  try {
    return localStorage.getItem(LAST_SYNC_KEY) || '';
  } catch {
    return '';
  }
}

async function findOrCreateFolder(token: string): Promise<string> {
  const q = encodeURIComponent(`name='${FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
  const listRes = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!listRes.ok) throw new Error(`Drive API HTTP ${listRes.status}`);
  const listed = (await listRes.json()) as { files?: Array<{ id: string }> };
  if (listed.files?.[0]?.id) return listed.files[0].id;

  const createRes = await fetch('https://www.googleapis.com/drive/v3/files', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: FOLDER_NAME,
      mimeType: 'application/vnd.google-apps.folder',
    }),
  });
  if (!createRes.ok) throw new Error(`Drive folder create HTTP ${createRes.status}`);
  const created = (await createRes.json()) as { id: string };
  return created.id;
}

export async function buildBackupSnapshot(): Promise<DriveBackupSnapshot> {
  const [memories, agentBoard, agentTasks, knowledgeChunks] = await Promise.all([
    recall('', 200).catch(() => [] as Memory[]),
    listAgentBoard({ limit: 120 }).catch(() => [] as AgentBoardEntry[]),
    listAgentTasks({ limit: 100 }).catch(() => [] as AgentTaskRow[]),
    listKnowledgeChunks('', 150).catch(() => [] as KnowledgeChunk[]),
  ]);
  const agentMemory: Record<string, AgentMemoryRow[]> = {};
  for (const id of AGENT_IDS) {
    agentMemory[id] = await listAgentMemories(id, 40).catch(() => []);
  }
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    memories,
    agentMemory,
    agentBoard,
    agentTasks,
    knowledgeChunks,
  };
}

export async function syncBrainToDrive(tokenOverride?: string): Promise<{ fileId: string; name: string; syncedAt: string }> {
  const token = (tokenOverride ?? (await getDriveAccessToken())).trim();
  if (!token) throw new Error('Google Drive Access Token missing. Settings → Google Drive Sync me token add karo.');

  const folderId = await findOrCreateFolder(token);
  const snapshot = await buildBackupSnapshot();
  const fileName = `jarvis-brain-latest.json`;
  const boundary = '-------jarvis_brain_boundary';
  const metadata = { name: fileName, parents: [folderId], mimeType: 'application/json' };
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(snapshot)}\r\n--${boundary}--`;

  const uploadRes = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body,
  });
  if (!uploadRes.ok) throw new Error(`Drive upload HTTP ${uploadRes.status}`);
  const uploaded = (await uploadRes.json()) as { id: string; name: string };
  const syncedAt = new Date().toLocaleString();
  try {
    localStorage.setItem(LAST_SYNC_KEY, syncedAt);
  } catch {
    /* ignore */
  }
  return { fileId: uploaded.id, name: uploaded.name, syncedAt };
}

export async function restoreBrainFromDrive(tokenOverride?: string): Promise<{ restored: number }> {
  const token = (tokenOverride ?? (await getDriveAccessToken())).trim();
  if (!token) throw new Error('Google Drive Access Token missing.');

  const q = encodeURIComponent(`name contains 'jarvis-brain' and trashed=false`);
  const listRes = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=createdTime desc&pageSize=1&fields=files(id,name)`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!listRes.ok) throw new Error(`Drive list HTTP ${listRes.status}`);
  const listed = (await listRes.json()) as { files?: Array<{ id: string; name: string }> };
  const fileId = listed.files?.[0]?.id;
  if (!fileId) throw new Error('Drive par koi Jarvis-Brain backup nahi mila.');

  const dlRes = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!dlRes.ok) throw new Error(`Drive download HTTP ${dlRes.status}`);
  const snap = (await dlRes.json()) as Partial<DriveBackupSnapshot>;

  let restored = 0;
  for (const m of snap.memories ?? []) {
    await remember({ id: m.id, kind: m.kind, title: m.title, body: m.body, tags: m.tags ? m.tags.split(/\s+/) : [] }).catch(() => undefined);
    restored++;
  }
  if (snap.agentMemory) {
    for (const [aid, rows] of Object.entries(snap.agentMemory)) {
      for (const r of rows ?? []) {
        await putAgentMemory(aid as (typeof AGENT_IDS)[number], { id: r.id, kind: r.kind, title: r.title, body: r.body, tags: r.tags }).catch(() => undefined);
        restored++;
      }
    }
  }
  for (const b of snap.agentBoard ?? []) {
    await postAgentBoard({ id: b.id, sessionId: b.sessionId, agentId: b.agentId, kind: b.kind, message: b.message, round: b.round }).catch(() => undefined);
    restored++;
  }
  for (const t of snap.agentTasks ?? []) {
    await putAgentTask({ id: t.id, agentId: t.agentId, taskTitle: t.taskTitle, dueTime: t.dueTime, status: t.status, result: t.result, requiresApproval: t.requiresApproval, source: t.source }).catch(() => undefined);
    restored++;
  }
  for (const k of snap.knowledgeChunks ?? []) {
    await addKnowledgeDocument({ title: k.title, source: k.source, text: k.content, tags: k.tags, agentId: k.agentId as (typeof AGENT_IDS)[number] | 'all' }).catch(() => undefined);
    restored++;
  }
  return { restored };
}
