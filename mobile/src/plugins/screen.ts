import { registerPlugin } from '@capacitor/core';

export type ScreenShot = {
  /** ML Kit OCR text: everything readable on screen. */
  text: string;
  /** data:image/jpeg;base64,... - forwarded to a vision model only when asked. */
  image: string;
  width: number;
  height: number;
  ocrError?: string;
};

/** Module 3: one screenshot per call, after Android's own consent dialog. */
export interface UltronScreenPlugin {
  capture(): Promise<ScreenShot>;
}

export const UltronScreen = registerPlugin<UltronScreenPlugin>('UltronScreen');
