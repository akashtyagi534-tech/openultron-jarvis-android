/**
 * Helpers for the unified 3-in-1 attach picker (Images / Videos / Audio).
 * Kept dependency-free so they run both in the WebView and in unit tests.
 */

export function fileToDataUrl(file: Blob): Promise<string> {
  if (typeof FileReader !== 'undefined') {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Could not read file'));
      reader.readAsDataURL(file);
    });
  }
  return file.arrayBuffer().then((buf) => {
    const bytes = new Uint8Array(buf);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    const type = file.type || 'application/octet-stream';
    return `data:${type};base64,${typeof btoa === 'function' ? btoa(binary) : ''}`;
  });
}

export type VideoFrameSheet = {
  /** JPEG/PNG data URL contact sheet with the sampled frames side by side. */
  contactSheet: string;
  /** Individual sampled frames (data URLs). */
  frames: string[];
  durationSeconds: number;
  width: number;
  height: number;
};

function waitForEvent(el: HTMLVideoElement, event: string, timeoutMs: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timer = globalThis.setTimeout(() => {
      cleanup();
      reject(new Error(`Video ${event} timed out`));
    }, timeoutMs);
    const onOk = () => {
      cleanup();
      resolve();
    };
    const onErr = () => {
      cleanup();
      reject(new Error('Could not decode video'));
    };
    const cleanup = () => {
      globalThis.clearTimeout(timer);
      el.removeEventListener(event, onOk);
      el.removeEventListener('error', onErr);
    };
    el.addEventListener(event, onOk, { once: true });
    el.addEventListener('error', onErr, { once: true });
  });
}

/**
 * Extract up to `count` evenly spaced frames from a video File and stitch them
 * into one contact-sheet data URL for the vision model. Uses an off-screen
 * <video> + <canvas>; never uploads anything by itself.
 */
export async function extractVideoFrames(file: File, count = 3): Promise<VideoFrameSheet> {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    throw new Error('Video frame extraction is not available here');
  }
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.crossOrigin = 'anonymous';
  const url = URL.createObjectURL(file);
  try {
    video.src = url;
    await waitForEvent(video, 'loadedmetadata', 8000);
    const durationSeconds = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    if (!video.videoWidth || !video.videoHeight) {
      throw new Error('Video has no readable picture track');
    }
    const wanted = Math.max(1, Math.min(6, count));
    // Load first frame; some WebViews need an explicit seek even for t=0.
    const times: number[] = [];
    if (durationSeconds > 0.4) {
      for (let i = 0; i < wanted; i++) {
        const t = durationSeconds * ((i + 0.5) / wanted);
        times.push(Math.max(0.05, Math.min(durationSeconds - 0.05, t)));
      }
    } else {
      times.push(0);
    }
    const thumbW = 384;
    const thumbH = Math.max(96, Math.round((thumbW * video.videoHeight) / Math.max(1, video.videoWidth)));
    const frames: string[] = [];
    for (const t of times) {
      if (t > 0) {
        video.currentTime = t;
        await waitForEvent(video, 'seeked', 6000).catch(() => undefined);
      }
      const canvas = document.createElement('canvas');
      canvas.width = thumbW;
      canvas.height = thumbH;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas is not available for video frames');
      ctx.drawImage(video, 0, 0, thumbW, thumbH);
      frames.push(canvas.toDataURL('image/jpeg', 0.78));
    }
    if (!frames.length) throw new Error('No frames could be extracted');
    // Contact sheet: frames side by side with separators so one vision call sees all.
    const gap = 6;
    const sheet = document.createElement('canvas');
    sheet.width = frames.length * thumbW + (frames.length - 1) * gap;
    sheet.height = thumbH;
    const sctx = sheet.getContext('2d');
    if (!sctx) throw new Error('Canvas is not available for the contact sheet');
    sctx.fillStyle = '#000';
    sctx.fillRect(0, 0, sheet.width, sheet.height);
    await Promise.all(
      frames.map(
        (src, i) =>
          new Promise<void>((resolve) => {
            const img = new Image();
            img.onload = () => {
              sctx.drawImage(img, i * (thumbW + gap), 0, thumbW, thumbH);
              resolve();
            };
            img.onerror = () => resolve();
            img.src = src;
          }),
      ),
    );
    return {
      contactSheet: sheet.toDataURL('image/jpeg', 0.82),
      frames,
      durationSeconds,
      width: video.videoWidth,
      height: video.videoHeight,
    };
  } finally {
    try {
      video.pause();
      video.removeAttribute('src');
      video.load();
    } catch {
      /* ignore */
    }
    try {
      URL.revokeObjectURL(url);
    } catch {
      /* ignore */
    }
  }
}

/** Build the vision prompt for an attached video contact sheet + optional transcript. */
export function buildVideoPrompt(args: {
  fileName: string;
  durationSeconds: number;
  frameCount: number;
  transcript?: string;
}): string {
  const dur = args.durationSeconds > 0 ? ` (~${Math.round(args.durationSeconds)}s)` : '';
  const transcript = (args.transcript || '').trim();
  const audioLine = transcript
    ? `Audio transcript: "${transcript.slice(0, 1200)}".`
    : 'No audio transcript was available.';
  return [
    `Ye "${args.fileName.slice(0, 80)}" video${dur} ke ${args.frameCount} sampled frames ka contact sheet hai (left to right time order).`,
    audioLine,
    'Video me kya ho raha hai — actions, objects, on-screen text, people — short Hindi/Hinglish ya English me batao. Jo dikhe wahi bolo.',
  ].join(' ');
}
