// ═══════════════════════════════════════════════════════════════════════════════
// WEATHER — Open-Meteo (free, no key). Daily high °F, rain inches, sky from the WMO code.
// Forecast endpoint covers about the last 3 months and the future; the archive covers older dates (a few days' delay).
// ═══════════════════════════════════════════════════════════════════════════════

const Weather = {
  skyOf(code) {
    if (code === null || code === undefined) return null;
    if (code <= 0) return 'Sunny';
    if (code <= 2) return 'Partly cloudy';
    if (code <= 48) return 'Overcast';            // 3 overcast, 45/48 fog
    if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'Snow';
    return 'Rain';                                 // drizzle, rain, showers, thunderstorms
  },
  _url(base, from, to) {
    const q = new URLSearchParams({ latitude: WEATHER_LOC.lat, longitude: WEATHER_LOC.lon, daily: 'temperature_2m_max,precipitation_sum,weather_code',
      temperature_unit: 'fahrenheit', precipitation_unit: 'inch', timezone: 'America/Los_Angeles', start_date: from, end_date: to });
    return base + '?' + q.toString();
  },
  // → { ds: { high, rain, sky } } for every day the service knows in [from, to]
  async fetchRange(from, to) {
    if (!Security.isValidDate(from) || !Security.isValidDate(to) || from > to) throw new Error('Bad date range');
    const cutoff = addDays(todayStr(), -80);
    const parts = [];
    if (from < cutoff) parts.push(this._url('https://archive-api.open-meteo.com/v1/archive', from, to < cutoff ? to : addDays(cutoff, -1)));
    if (to >= cutoff) parts.push(this._url('https://api.open-meteo.com/v1/forecast', from > cutoff ? from : cutoff, to));
    const out = {};
    for (const url of parts) {
      const res = await fetch(url);
      if (!res.ok) throw new Error('Weather service error ' + res.status);
      const d = await res.json();
      const t = d && d.daily && Array.isArray(d.daily.time) ? d.daily : null;
      if (!t) continue;
      t.time.forEach((ds, i) => {
        const high = t.temperature_2m_max[i], rain = t.precipitation_sum[i], code = t.weather_code[i];
        if (!Security.isValidDate(ds) || high === null || high === undefined) return;   // future or unknown day
        out[ds] = { high: Math.round(high), rain: rain === null || rain === undefined ? null : Math.round(rain * 100) / 100, sky: this.skyOf(code) };
      });
    }
    return out;
  }
};
