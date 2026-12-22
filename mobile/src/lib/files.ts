/**
 * Saving generated files (Excel sheets, invoices) on the phone.
 * Android: write to the app cache and hand it to the system share sheet.
 * Browser/dev: a normal download.
 */
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

const toBase64 = (bytes: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
};

export async function saveAndShare(fileName: string, bytes: Uint8Array, title = fileName): Promise<string> {
  if (!Capacitor.isNativePlatform()) {
    const blob = new Blob([bytes as unknown as BlobPart]);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return fileName;
  }
  const res = await Filesystem.writeFile({
    path: fileName,
    data: toBase64(bytes),
    directory: Directory.Cache,
    recursive: true,
  });
  await Share.share({ title, url: res.uri, dialogTitle: title });
  return res.uri;
}

export const textBytes = (text: string): Uint8Array => new TextEncoder().encode(text);

/** Share plain text (a WhatsApp / email draft) via the OS share sheet. */
export async function sharePlain(title: string, text: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    await Share.share({ title, text, dialogTitle: title });
    return;
  }
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    await navigator.share({ title, text });
    return;
  }
  await saveAndShare(`${title.replace(/[^\w.-]+/g, '-') || 'draft'}.txt`, textBytes(text), title);
}
