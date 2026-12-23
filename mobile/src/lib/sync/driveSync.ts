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
import { listPermanentMemories, savePermanentMemory, type PermanentMemoryRow } from '../memory/permanentMemory';
import type { NativeProjectStatusLog } from '../../plugins/brain-memory';

export const DRIVE_TOKEN_KEY = 'gdrive.accessToken';
const FOLDER_NAME = 'Jarvis-Brain';
const CONTENT_FOLDER_NAME = 'Content';
const LAST_SYNC_KEY = 'jarvis.drive.lastSync';

export type DriveBackupSnapshot = {
  version: number;
  exportedAt: string;
  memories: Memory[];
  permanentMemories?: PermanentMemoryRow[];
  projectStatusLogs?: NativeProjectStatusLog[];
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

async function findOrCreateFolder(token: string, name = FOLDER_NAME, parentId?: string): Promise<string> {
  const parentClause = parentId ? ` and '${parentId}' in parents` : '';
  const q = encodeURIComponent(
    `name='${name}' and mimeType='application/vnd.google-apps.folder'${parentClause} and trashed=false`,
  );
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
      name,
      mimeType: 'application/vnd.google-apps.folder',
      ...(parentId ? { parents: [parentId] } : {}),
    }),
  });
  if (!createRes.ok) throw new Error(`Drive folder create HTTP ${createRes.status}`);
  const created = (await createRes.json()) as { id: string };
  return created.id;
}

async function uploadJsonToFolder(
  token: string,
  folderId: string,
  fileName: string,
  payload: unknown,
): Promise<{ fileId: string; name: string }> {
  const boundary = '-------jarvis_brain_boundary';
  const metadata = { name: fileName, parents: [folderId], mimeType: 'application/json' };
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(payload)}\r\n--${boundary}--`;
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
  return { fileId: uploaded.id, name: uploaded.name };
}

/** Upload dedicated `/Jarvis-Brain/permanent_memory.json` snapshot. */
export async function syncPermanentMemoryFile(tokenOverride?: string): Promise<{ fileId: string; name: string }> {
  const token = (tokenOverride ?? (await getDriveAccessToken())).trim();
  if (!token) throw new Error('Google Drive Access Token missing.');
  const folderId = await findOrCreateFolder(token, FOLDER_NAME);
  const entries = await listPermanentMemories(200).catch(() => [] as PermanentMemoryRow[]);
  return uploadJsonToFolder(token, folderId, 'permanent_memory.json', {
    exportedAt: new Date().toISOString(),
    count: entries.length,
    entries,
  });
}

/** Upload a packaged Content-to-Instagram draft asset to `/Jarvis-Brain/Content/`. */
export async function uploadContentAssetToDrive(
  asset: {
    id: string;
    title: string;
    topic: string;
    caption: string;
    hashtags: string;
    videoPrompt: string;
    videoPath?: string;
    publicVideoUrl?: string;
    createdAt: string;
  },
  tokenOverride?: string,
): Promise<{ fileId: string; name: string }> {
  const token = (tokenOverride ?? (await getDriveAccessToken())).trim();
  if (!token) throw new Error('Google Drive Access Token missing.');
  const rootId = await findOrCreateFolder(token, FOLDER_NAME);
  const contentId = await findOrCreateFolder(token, CONTENT_FOLDER_NAME, rootId);
  const slug = asset.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'reel';
  return uploadJsonToFolder(token, contentId, `${slug}-${asset.id.slice(-6)}.json`, asset);
}

/** Upload a binary `.mp4` clip to `/Jarvis-Brain/Content/` using `multipart/related` (`drive.file` scope). */
export async function uploadMp4ToDriveContent(
  data: string | Uint8Array,
  fileName: string,
  tokenOverride?: string,
): Promise<{ fileId: string; name: string }> {
  const token = (tokenOverride ?? (await getDriveAccessToken())).trim();
  if (!token) throw new Error('Google Drive Access Token missing.');
  const bytes =
    data instanceof Uint8Array
      ? data
      : (() => {
          const clean = (data.startsWith('data:') && data.includes(',') ? data.slice(data.indexOf(',') + 1) : data).replace(/\s+/g, '');
          const bin = atob(clean);
          const out = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
          return out;
        })();
  const rootId = await findOrCreateFolder(token, FOLDER_NAME);
  const contentId = await findOrCreateFolder(token, CONTENT_FOLDER_NAME, rootId);
  const safeName = fileName.toLowerCase().endsWith('.mp4') ? fileName : `${fileName}.mp4`;
  const boundary = '-------jarvis_mp4_boundary';
  const metadata = { name: safeName, parents: [contentId], mimeType: 'video/mp4' };
  const body = new Blob(
    [
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
      `--${boundary}\r\nContent-Type: video/mp4\r\n\r\n`,
      bytes as Uint8Array<ArrayBuffer>,
      `\r\n--${boundary}--`,
    ],
    { type: `multipart/related; boundary=${boundary}` },
  );
  const uploadRes = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body,
  });
  if (!uploadRes.ok) throw new Error(`Drive MP4 upload HTTP ${uploadRes.status}`);
  const uploaded = (await uploadRes.json()) as { id: string; name: string };
  return { fileId: uploaded.id, name: uploaded.name };
}

export async function buildBackupSnapshot(): Promise<DriveBackupSnapshot> {
  const [memories, permanentMemories, agentBoard, agentTasks, knowledgeChunks] = await Promise.all([
    recall('', 200).catch(() => [] as Memory[]),
    listPermanentMemories(200).catch(() => [] as PermanentMemoryRow[]),
    listAgentBoard({ limit: 120 }).catch(() => [] as AgentBoardEntry[]),
    listAgentTasks({ limit: 100 }).catch(() => [] as AgentTaskRow[]),
    listKnowledgeChunks('', 150).catch(() => [] as KnowledgeChunk[]),
  ]);
  const agentMemory: Record<string, AgentMemoryRow[]> = {};
  for (const id of AGENT_IDS) {
    agentMemory[id] = await listAgentMemories(id, 40).catch(() => []);
  }
  return {
    version: 2,
    exportedAt: new Date().toISOString(),
    memories,
    permanentMemories,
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
  for (const pm of snap.permanentMemories ?? []) {
    await savePermanentMemory({
      id: pm.id,
      content: pm.content,
      category: pm.category,
      agentId: pm.agentId,
      sourceTurn: pm.sourceTurn,
      tags: pm.tags,
    }).catch(() => undefined);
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
