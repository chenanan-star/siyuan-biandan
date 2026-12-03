import lunar from 'lunar-javascript';

const cache = new Map();

function parseDateKey(dateKey) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey ?? ''));
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/**
 * Lunar (阴历) / solar-term (节气) label for a solar date key (YYYY-MM-DD).
 * Priority: lunar festival name, then the 24 solar term on that day, then the
 * lunar month name on 初一 (e.g. 正月 / 闰二月), otherwise the lunar day name.
 * @returns {{text: string, festival: boolean, term: boolean}}
 */
export function lunarLabel(dateKey) {
  const cached = cache.get(dateKey);
  if (cached) return cached;
  let info = {text: '', festival: false, term: false};
  const parts = parseDateKey(dateKey);
  if (parts) {
    try {
      const day = lunar.Solar.fromYmd(parts[0], parts[1], parts[2]).getLunar();
      const festivals = day.getFestivals();
      const solarTerm = day.getJieQi();
      if (festivals && festivals.length) {
        info = {text: festivals[0], festival: true, term: false};
      } else if (solarTerm) {
        info = {text: solarTerm, festival: false, term: true};
      } else {
        const dayName = day.getDayInChinese();
        info = dayName === '初一'
          ? {text: day.getMonthInChinese() + '月', festival: false, term: false}
          : {text: dayName, festival: false, term: false};
      }
    } catch {
      info = {text: '', festival: false, term: false};
    }
  }
  cache.set(dateKey, info);
  return info;
}

const fullDateCache = new Map();

/** 完整农历日期，如「农历十月廿一」「农历闰二月初一」（无则返回空串）。 */
export function lunarDateLabel(dateKey) {
  const cached = fullDateCache.get(dateKey);
  if (cached !== undefined) return cached;
  let label = '';
  const parts = parseDateKey(dateKey);
  if (parts) {
    try {
      const day = lunar.Solar.fromYmd(parts[0], parts[1], parts[2]).getLunar();
      label = '农历' + day.getMonthInChinese() + '月' + day.getDayInChinese();
    } catch {
      label = '';
    }
  }
  fullDateCache.set(dateKey, label);
  return label;
}
