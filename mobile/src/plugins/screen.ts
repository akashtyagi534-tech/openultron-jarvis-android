import { registerPlugin } from '@capacitor/core';

export type ScreenShot = {
  /** ML Kit OCR text: everything readable on screen (empty when skipOcr=true). */
  text: string;
  /** data:image/jpeg;base64,... - forwarded to a vision model only when asked. */
  image: string;
  width: number;
  height: number;
  cached?: boolean;
  ocrError?: string;
};

export type ScreenCaptureOptions = {
  maxWidth?: number;
  quality?: number;
  skipOcr?: boolean;
};

/** Module 3: cached MediaProjection session (prompts consent only once per session). */
export interface UltronScreenPlugin {
  capture(options?: ScreenCaptureOptions): Promise<ScreenShot>;
  sessionStatus(): Promise<{ active: boolean; width: number; height: number }>;
  stopSession(): Promise<{ active: boolean }>;
}

export const UltronScreen = registerPlugin<UltronScreenPlugin>('UltronScreen');
