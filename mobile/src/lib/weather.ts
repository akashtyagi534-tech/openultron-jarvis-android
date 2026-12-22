/**
 * Lightweight live weather fetcher using Open-Meteo (free, no API key needed).
 * Falls back gracefully when offline or unavailable.
 */
export type WeatherInfo = {
  tempC: number;
  label: string;
  city: string;
  fetchedAt: number;
};

const CACHE_KEY = 'jarvis.weather.cache';

const WMO_LABELS: Record<number, string> = {
  0: 'Clear',
  1: 'Mainly clear',
  2: 'Partly cloudy',
  3: 'Overcast',
  45: 'Fog',
  48: 'Fog',
  51: 'Drizzle',
  53: 'Drizzle',
  55: 'Rain',
  61: 'Rain',
  63: 'Rain',
  65: 'Heavy rain',
  71: 'Snow',
  80: 'Showers',
  95: 'Thunderstorm',
};

export function readCachedWeather(): WeatherInfo | null {
  try {
    const raw = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null') as WeatherInfo | null;
    return raw && typeof raw.tempC === 'number' ? raw : null;
  } catch {
    return null;
  }
}

export async function fetchWeather(): Promise<WeatherInfo | null> {
  const cached = readCachedWeather();
  if (cached && Date.now() - cached.fetchedAt < 20 * 60 * 1000) return cached;
  try {
    // Use coarse IP-based location first (no invasive GPS permission needed on launch).
    let lat = 28.6139;
    let lon = 77.209;
    let city = 'India';
    try {
      const geo = await fetch('https://ipapi.co/json/', { signal: AbortSignal.timeout(4000) });
      if (geo.ok) {
        const g = (await geo.json()) as { latitude?: number; longitude?: number; city?: string };
        if (typeof g.latitude === 'number' && typeof g.longitude === 'number') {
          lat = g.latitude;
          lon = g.longitude;
          city = g.city || 'India';
        }
      }
    } catch {
      // Keep default coordinates.
    }
    const res = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code&timezone=auto`,
      { signal: AbortSignal.timeout(5000) },
    );
    if (!res.ok) return cached;
    const data = (await res.json()) as { current?: { temperature_2m?: number; weather_code?: number } };
    const temp = data.current?.temperature_2m;
    const code = data.current?.weather_code ?? 0;
    if (typeof temp !== 'number') return cached;
    const info: WeatherInfo = {
      tempC: Math.round(temp),
      label: WMO_LABELS[code] ?? 'Clear',
      city,
      fetchedAt: Date.now(),
    };
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(info));
    } catch {
      /* ignore */
    }
    return info;
  } catch {
    return cached;
  }
}
