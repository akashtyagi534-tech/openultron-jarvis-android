/**
 * The only code allowed to post. It re-checks the approval status itself, so
 * even a bug in the UI cannot publish an unapproved draft.
 */
import { auditSocial, getDraft, markFailed, markPublished, updateDraft } from './store';
import { publishReel } from './instagram';
import { updateVideo, uploadVideo, youtubeId } from './youtube';

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export async function publishDraft(id: string, onProgress?: (s: string) => void): Promise<string> {
  const d = getDraft(id);
  if (!d) throw new Error('Draft not found.');
  if (d.status !== 'approved') throw new Error('Pehle approve karo: bina approval kuch post nahi hota.');

  try {
    const done: string[] = [];
    for (const platform of d.platforms) {
      if (platform === 'youtube') {
        const vid = youtubeId(d.videoUrl);
        if (!vid) throw new Error('YouTube ke liye video URL/ID chahiye (ya private upload karo).');
        onProgress?.('YouTube metadata update…');
        done.push(await updateVideo(vid, { title: d.title, description: d.description, tags: d.tags }));
      } else {
        onProgress?.('Instagram reel…');
        const mediaId = await publishReel(d.videoUrl, d.caption || d.description, onProgress);
        done.push(`Instagram reel published (media ${mediaId})`);
      }
    }
    const result = done.join(' · ');
    markPublished(id, result);
    return result;
  } catch (e) {
    markFailed(id, msg(e));
    throw e;
  }
}

/** Upload a video file to YouTube as private. Still needs approval, and the result goes back for review. */
export async function uploadDraftVideo(id: string, file: File): Promise<string> {
  const d = getDraft(id);
  if (!d) throw new Error('Draft not found.');
  if (d.status !== 'approved') throw new Error('Pehle approve karo: bina approval upload nahi hota.');
  try {
    const videoId = await uploadVideo(file, { title: d.title, description: d.description, tags: d.tags });
    const url = `https://youtu.be/${videoId}`;
    updateDraft(id, { videoUrl: url, status: 'queued', result: `YouTube private upload: ${url}` });
    auditSocial(id, 'uploaded', `Private YouTube upload ${videoId}. Review the metadata, then approve again.`);
    return url;
  } catch (e) {
    markFailed(id, msg(e));
    throw e;
  }
}
