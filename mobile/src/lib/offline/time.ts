/**
 * Offline clock and date replies. Pure functions around a Date, so they work
 * without network or AI keys and are easy to test.
 */

const DAYS_HI = ['रविवार', 'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार'];
const MONTHS_HI = ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'];
const DAYS_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export type TimeWhat = 'time' | 'date' | 'both';

function clock12(d: Date): { h: number; m: string; ampm: 'AM' | 'PM' } {
  const h24 = d.getHours();
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  const h = h24 % 12 || 12;
  return { h, m: String(d.getMinutes()).padStart(2, '0'), ampm };
}

/** Spoken reply for "time kya hai" / "aaj ki date" in Hindi or English. */
export function timeReply(now: Date, what: TimeWhat = 'both', lang: 'hi' | 'en' = 'hi'): string {
  const { h, m, ampm } = clock12(now);
  const dayHi = DAYS_HI[now.getDay()];
  const dayEn = DAYS_EN[now.getDay()];
  const monthHi = MONTHS_HI[now.getMonth()];
  const monthEn = MONTHS_EN[now.getMonth()];
  const date = now.getDate();
  const year = now.getFullYear();
  if (lang === 'en') {
    const time = `${h}:${m} ${ampm}`;
    if (what === 'time') return `It's ${time}.`;
    if (what === 'date') return `Today is ${dayEn}, ${date} ${monthEn} ${year}.`;
    return `It's ${time}. Today is ${dayEn}, ${date} ${monthEn} ${year}.`;
  }
  const time = `${h} बजकर ${m} मिनट ${ampm === 'AM' ? 'सुबह' : 'शाम'}`;
  if (what === 'time') return `अभी ${h}:${m} ${ampm} बजे हैं।`;
  if (what === 'date') return `आज ${dayHi}, ${date} ${monthHi} ${year} है।`;
  return `अभी ${h}:${m} ${ampm} बजे हैं। आज ${dayHi}, ${date} ${monthHi} ${year} है।`;
}

/** Short digital clock for the Offline Tools panel. */
export function clockLabel(now: Date): string {
  const { h, m, ampm } = clock12(now);
  return `${h}:${m} ${ampm}`;
}
