/* Rule-based (no-LLM) natural-language time parser, ported from the original
 * Biandan plugin so "新建待办" can extract dates/times from the title text.
 * Pure functions; `now` is injectable for testing. */

const pad2 = value => String(value).padStart(2, '0');
const strOf = value => (value == null ? '' : String(value));
const todayStr = date => `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;

/** 中文数字 → 阿拉伯数字（支持 一~九十九）；非数字返回 NaN */
function cnNum(s) {
  const str = String(s == null ? '' : s).trim();
  if (!str) return NaN;
  if (/^\d{1,4}$/.test(str)) return Number(str);
  const map = {零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9};
  let total = 0, cur = 0, hit = false;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charAt(i);
    if (ch === '十') { cur = (cur || 1) * 10; total += cur; cur = 0; hit = true; }
    else if (map[ch] !== undefined) { cur = map[ch]; hit = true; }
    else return NaN;
  }
  total += cur;
  return hit ? total : NaN;
}

/* [词, 12小时制偏移(0=上午/12=下午), 默认开始小时, 默认结束小时] */
const PERIODS = [
  ['凌晨', 0, 2, 6], ['早上', 0, 9, 12], ['早晨', 0, 9, 12], ['上午', 0, 9, 12], ['今早', 0, 9, 12], ['明早', 0, 9, 12],
  ['中午', 12, 12, 13], ['下午', 12, 14, 18], ['傍晚', 12, 18, 20], ['晚上', 12, 19, 22], ['夜里', 12, 21, 23],
  ['今晚', 12, 19, 22], ['明晚', 12, 19, 22]
];
const PERIOD_WORDS = '凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|夜里|今晚|明晚|今早|明早';
/* 只有「自带时点」的词才允许单独成时（无需跟数字）。泛指的 上午/下午/晚上 单说不算时间，
 * 否则「整理上午的会议纪要」这种普通标题会被误判出时间。 */
const PERIOD_SELF = ['今早', '明早', '中午', '今晚', '明晚'];

function periodOf(word) {
  if (!word) return null;
  for (let i = 0; i < PERIODS.length; i++) if (PERIODS[i][0] === word) return PERIODS[i];
  return null;
}

/* 相对日偏移（长词必须排在前面，正则交替按顺序匹配） */
const REL_DAYS = {
  '大后天': 3, '后天': 2, '前天': -2, '昨天': -1, '昨日': -1,
  '今天': 0, '今日': 0, '今儿': 0, '当天': 0, '今晚': 0, '今早': 0, '今晨': 0,
  '明天': 1, '明日': 1, '明早': 1, '明晚': 1, '明晨': 1
};
const WEEK_OFF = {'上上': -2, '上': -1, '这': 0, '本': 0, '下下': 2, '下': 1};
const WEEK_DAY = {'一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '日': 0, '天': 0, '末': 6,
  '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 0};

const RE_REL_DAY = /(大后天|后天|前天|昨天|昨日|今天|今日|今儿|当天|今晚|今早|今晨|明天|明日|明早|明晚|明晨)/g;
const RE_WEEK = /((?:上上|上|这|本|下下|下)个?)?(?:周|星期|礼拜)([一二三四五六日天末1-7])/g;
/* 月日：分隔符"月"最稳；"/"允许；"-"必须有年份或"日/号"，否则"给3-5人发通知"会被当日期 */
const RE_MD = /(?:(\d{4})\s*[年\-/])?\s*(\d{1,2}|十一|十二|[一二三四五六七八九十]{1,3})\s*([月\-/])\s*(\d{1,2}|[一二三四五六七八九十]{1,3})\s*([日号])?/g;
const RE_AFTER = /(\d{1,3}|[一二三四五六七八九十]{1,3})\s*(天|日|周|个?星期)\s*(?:之)?后/g;
/* 时刻：可选时段词 + 时 + 可选分（:MM / N分 / 裸数字 / 半 / 一刻） */
const RE_TIME = new RegExp('(' + PERIOD_WORDS + ')?\\s*(\\d{1,2}|[一二两三四五六七八九十]{1,3})'
  + '\\s*(?:[:：]\\s*(\\d{1,2})|[点时點時]\\s*(?:(半|一刻)|(\\d{1,2}|[一二三四五六七八九十]{1,3})\\s*分'
  + '|(\\d{1,2})(?![\\d点分點時]))?)', 'g');
const RE_PERIOD_ONLY = new RegExp('(' + PERIOD_WORDS + ')', 'g');
const RE_RANGE_MID = /^(到|至|~|～|-|—|–)$/;

function shiftDay(date, n) {
  const d = new Date(date.getTime());
  d.setDate(d.getDate() + Number(n || 0));
  return d;
}
function startOfDay(date) { return new Date(date.getFullYear(), date.getMonth(), date.getDate()); }
function fmtHMS(h, mi) { return pad2(h) + ':' + pad2(mi) + ':00'; }

/** 全局正则扫描：把每次匹配交给 fn(m, startIdx, endIdx) */
function scanRe(re, src, fn) {
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(src)) !== null) {
    if (!m[0]) { re.lastIndex++; continue; }
    fn(m, m.index, m.index + m[0].length);
  }
}

function collectDates(src, base) {
  const list = [];
  scanRe(RE_REL_DAY, src, function (m, a, b) {
    const off = REL_DAYS[m[1]];
    if (off === undefined) return;
    list.push({a: a, b: b, d: shiftDay(base, off)});
  });
  scanRe(RE_WEEK, src, function (m, a, b) {
    const off = WEEK_OFF[String(m[1] || '').replace('个', '')] || 0;
    const target = WEEK_DAY[m[2]];
    if (target === undefined) return;
    const bw = shiftDay(base, off * 7);
    list.push({a: a, b: b, d: shiftDay(bw, (target - bw.getDay() + 7) % 7)});
  });
  scanRe(RE_MD, src, function (m, a, b) {
    const sep = m[3], hasYear = !!m[1], hasDay = !!m[5];
    if (!hasYear && sep !== '月' && sep !== '/' && !hasDay) return;
    const mo = cnNum(m[2]), dy = cnNum(m[4]);
    if (!(mo >= 1 && mo <= 12) || !(dy >= 1 && dy <= 31)) return;
    const y = hasYear ? Number(m[1]) : base.getFullYear();
    let d = new Date(y, mo - 1, dy);
    /* 没写年份且已过 → 顺延到明年（"3月1日"在 9 月说，指明年 3 月 1 日） */
    if (!hasYear && startOfDay(d).getTime() < startOfDay(base).getTime()) d = new Date(y + 1, mo - 1, dy);
    list.push({a: a, b: b, d: d});
  });
  scanRe(RE_AFTER, src, function (m, a, b) {
    const n = cnNum(m[1]);
    if (!(n > 0)) return;
    const unit = String(m[2] || '');
    list.push({a: a, b: b, d: shiftDay(base, (unit === '周' || unit.indexOf('星期') >= 0) ? n * 7 : n)});
  });
  list.sort(function (x, y) { return x.a - y.a; });
  return list;
}

function collectTimes(src) {
  const list = [];
  scanRe(RE_TIME, src, function (m, a, b) {
    const per = periodOf(m[1]);
    let h = cnNum(m[2]), mi = 0;
    if (m[3] !== undefined) mi = Number(m[3]);
    else if (m[4] === '半') mi = 30;
    else if (m[4] === '一刻') mi = 15;
    else if (m[5] !== undefined) mi = cnNum(m[5]);
    else if (m[6] !== undefined) mi = Number(m[6]);
    if (!(h >= 0 && h <= 23) || !(mi >= 0 && mi <= 59)) return;
    const add = per ? per[1] : null;
    if (add && h < 12) h += add;
    list.push({a: a, b: b, h: h, mi: mi, add: add, hadPeriod: !!per});
  });
  scanRe(RE_PERIOD_ONLY, src, function (m, a, b) {
    if (PERIOD_SELF.indexOf(m[1]) < 0) return;
    for (let i = 0; i < list.length; i++) {
      if (!(b <= list[i].a || a >= list[i].b)) return;   // 已被带数字的时段块覆盖
    }
    const per = periodOf(m[1]);
    list.push({a: a, b: b, h: per[2], mi: 0, add: per[1], hadPeriod: true, endH: per[3]});
  });
  list.sort(function (x, y) { return x.a - y.a; });
  return list;
}

/** 两个命中之间是否只隔着区间连接词 */
function isRangeMid(src, endA, startB) {
  if (startB < endA) return false;
  return RE_RANGE_MID.test(src.slice(endA, startB).trim());
}

function mergeSpans(spans) {
  const list = spans.filter(function (s) { return s && s[1] > s[0]; })
    .sort(function (x, y) { return x[0] - y[0]; });
  const out = [];
  list.forEach(function (s) {
    const last = out[out.length - 1];
    if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]);
    else out.push([s[0], s[1]]);
  });
  return out;
}

/** 按 spans 剔除原文，并收拾残留下来的空格与悬挂虚词 */
function stripSpans(src, spans) {
  const ms = mergeSpans(spans);
  if (!ms.length) return src;
  let s = '', cur = 0;
  ms.forEach(function (sp) {
    if (sp[0] > cur) s += src.slice(cur, sp[0]);
    cur = Math.max(cur, sp[1]);
  });
  if (cur < src.length) s += src.slice(cur);
  let t = s.replace(/\s+/g, ' ').trim();
  t = t.replace(/^[，,、。.；;：:\-\s]*(?:在|于|从)?\s*/, '');
  /* 时间词被摘掉后残留的悬挂词：「下周三之前交表」→「交表」 */
  t = t.replace(/^(?:之前|以前|前|起|开始|左右)\s*/, '');
  t = t.replace(/[，,、。.；;：:\-\s]+$/, '');
  return t.trim();
}

/** YYYY-MM-DD → 面向人的短标签 */
function labelDate(ymd, base) {
  const p = String(ymd || '').split('-').map(Number);
  if (p.length !== 3 || p.some(isNaN)) return String(ymd || '');
  const d = new Date(p[0], p[1] - 1, p[2]);
  const diff = Math.round((startOfDay(d).getTime() - startOfDay(base).getTime()) / 86400000);
  if (diff === 0) return '今天';
  if (diff === 1) return '明天';
  if (diff === 2) return '后天';
  if (diff === -1) return '昨天';
  if (diff === -2) return '前天';
  if (p[0] === base.getFullYear()) return p[1] + '月' + p[2] + '日';
  return p[0] + '年' + p[1] + '月' + p[2] + '日';
}

/** 区间用完整月日，不用"今天/明天"（"今天–9月25日"读着别扭） */
function mdLabel(ymd, base) {
  const p = String(ymd || '').split('-').map(Number);
  if (p.length !== 3 || p.some(isNaN)) return String(ymd || '');
  return (p[0] === base.getFullYear() ? '' : p[0] + '年') + p[1] + '月' + p[2] + '日';
}

function describeWhen(o, base) {
  if (!o.start && !o.stm) return '';
  const parts = [];
  if (o.start) {
    parts.push(o.start === o.end ? labelDate(o.start, base)
      : mdLabel(o.start, base) + '–' + mdLabel(o.end, base));
  }
  if (o.stm) {
    parts.push(o.stm.slice(0, 5) + (o.etm && o.etm !== o.stm ? '–' + o.etm.slice(0, 5) : ''));
  }
  return parts.join(' ');
}

/**
 * 从一段待办文字里抽出时间。
 * @param {string} text 待办原文（可含时间词）
 * @param {Date|number} [now] 基准时刻，便于单测
 * @returns {{title:string, cleanTitle:string, start:string, end:string,
 *            stm:string, etm:string, found:boolean, desc:string, onlyTime?:boolean, spans:number[][]}}
 */
export function parseTaskText(text, now) {
  const base = (now instanceof Date) ? now : (now ? new Date(now) : new Date());
  const src = String(text == null ? '' : text);
  const out = {title: src, cleanTitle: src, start: '', end: '', stm: '', etm: '',
    found: false, desc: '', spans: []};
  if (!src.trim()) return out;

  const dates = collectDates(src, base);
  const times = collectTimes(src);
  const spans = [];

  const d1 = dates[0] || null;
  let d2 = null;
  if (dates.length >= 2 && isRangeMid(src, d1.b, dates[1].a)) {
    d2 = dates[1];
    spans.push([d1.a, d1.b], [d1.b, d2.a], [d2.a, d2.b]);
  } else if (d1) {
    spans.push([d1.a, d1.b]);
  }

  const t1 = times[0] || null;
  let t2 = null;
  if (times.length >= 2 && isRangeMid(src, t1.b, times[1].a)) {
    t2 = times[1];
    /* "下午3点到5点"：后半段没写时段词，沿用前段的上午/下午，否则算成凌晨 5 点 */
    if (!t2.hadPeriod && t1.hadPeriod && t1.add && t2.h + t1.add <= 23) t2.h += t1.add;
    spans.push([t1.a, t1.b], [t1.b, t2.a], [t2.a, t2.b]);
  } else if (t1) {
    spans.push([t1.a, t1.b]);
  }

  if (d1) {
    out.start = todayStr(d1.d);
    out.end = todayStr(d2 ? d2.d : d1.d);
    if (out.start > out.end) { const tmp = out.start; out.start = out.end; out.end = tmp; }
  }
  if (t1) {
    out.stm = fmtHMS(t1.h, t1.mi);
    /* 纯时段词（如"上午"）自动填默认结束时间 */
    out.etm = fmtHMS(t2 ? t2.h : (t1.endH || t1.h), t2 ? t2.mi : t1.mi);
    if (!d1) {
      out.start = todayStr(base); out.end = out.start;
      out.onlyTime = true;   // 只说了几点、没说日期 → 保留调用方预设日期
    }
  }
  out.found = !!(out.start || out.stm);
  out.desc = describeWhen(out, base);
  out.spans = mergeSpans(spans);
  out.cleanTitle = stripSpans(src, out.spans) || src;
  return out;
}
