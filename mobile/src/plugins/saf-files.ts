import { registerPlugin } from '@capacitor/core';

export type SafFolder = {
  uri: string;
  rootDocUri: string;
  name: string;
};

export type SafEntry = {
  uri: string;
  docId: string;
  name: string;
  mime: string;
  isDir: boolean;
  size: number;
  mtime: number;
  relPath?: string;
};

export interface SafFilesPlugin {
  pickFolder(): Promise<{ cancelled: boolean; uri?: string; rootDocUri?: string; name?: string }>;
  listSavedFolders(): Promise<{ folders: SafFolder[] }>;
  removeSavedFolder(options: { uri: string }): Promise<void>;
  listFiles(options: { treeUri: string; parentUri?: string }): Promise<{ files: SafEntry[]; parentDocUri: string }>;
  searchFiles(options: { treeUri: string; query: string; maxDepth?: number; maxResults?: number }): Promise<{ files: SafEntry[]; capped: boolean }>;
  readFileBase64(options: { uri: string; maxBytes?: number }): Promise<{ name: string; mime: string; size: number; base64: string }>;
  writeFileBase64(options: { treeUri: string; parentUri?: string; name: string; mime: string; base64: string }): Promise<{ uri: string; name: string; size: number }>;
  createFolder(options: { treeUri: string; parentUri?: string; name: string }): Promise<{ uri: string; name: string }>;
  renameFile(options: { uri: string; newName: string }): Promise<{ uri: string; name: string }>;
  deleteFile(options: { uri: string }): Promise<{ ok: boolean }>;
  copyFile(options: { sourceUri: string; destTreeUri: string; destParentUri?: string; newName?: string }): Promise<{ uri: string; name: string; size: number; moved: boolean }>;
  moveFile(options: { sourceUri: string; destTreeUri: string; destParentUri?: string; newName?: string }): Promise<{ uri: string; name: string; size: number; moved: boolean }>;
  sha256(options: { uri: string }): Promise<{ sha256: string; size: number }>;
  openWithSystem(options: { uri: string; mime?: string }): Promise<void>;
}

export const SafFiles = registerPlugin<SafFilesPlugin>('SafFiles');
