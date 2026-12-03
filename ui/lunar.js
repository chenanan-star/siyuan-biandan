import lunar from 'lunar-javascript';

const cache = new Map();

function parseDateKey(dateKey) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey ?? ''));
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/**
 * Lunar (阴历) label for a solar date key (YYYY-MM-DD).
 * Returns the lunar festival name when the day is one, otherwise the lunar
 * month name on 初一 (e.g. 正月 / 闰二月) or the lunar day name (初二…三十).
 * @returns {{text: string, festival: boolean}}
 */
export function lunarLabel(dateKey) {
  const cached = cache.get(dateKey);
  if (cached) return cached;
  let info = {text: '', festival: false};
  const parts = parseDateKey(dateKey);
  if (parts) {
    try {
      const day = lunar.Solar.fromYmd(parts[0], parts[1], parts[2]).getLunar();
      const festivals = day.getFestivals();
      if (festivals && festivals.length) {
        info = {text: festivals[0], festival: true};
      } else {
        const dayName = day.getDayInChinese();
        info = dayName === '初一'
          ? {text: day.getMonthInChinese() + '月', festival: false}
          : {text: dayName, festival: false};
      }
    } catch {
      info = {text: '', festival: false};
    }
  }
  cache.set(dateKey, info);
  return info;
}
