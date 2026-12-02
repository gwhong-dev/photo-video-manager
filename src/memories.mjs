// 파일 위치: src/memories.mjs
// 역할: 갤러리 위 "몇 년 전 오늘" 띠의 계산 (화면 없이 점검 74 에서도 써요)
//   "오늘"은 늘 밖에서 'YYYY-MM-DD' 글자로 넘겨받아요

const DAY = /^(\d{4})-(\d{2}-\d{2})$/;
const HIDE_KEY = 'pvm.memoriesHiddenOn'; // "오늘은 그만 보기"를 누른 날짜 하나만 적어요 (DB 는 안 써요)

// PC 시각 기준 오늘 (toISOString 은 UTC 라서 한국에서는 아침까지 어제가 돼요)
export function todayString(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// days = [{ day: 'YYYY-MM-DD' | null, count }] → 오늘과 월·일이 같은 지난 해들 [{ day, count, yearsAgo }], 가까운 해부터
//   2월 29일은 2월 29일끼리만 맞아요
export function pickMemories(days, today) {
  const now = DAY.exec(today || '');
  if (!now || !Array.isArray(days)) return [];
  const out = [];
  for (const { day, count } of days) {
    const m = DAY.exec(day || '');
    if (!m || m[2] !== now[2] || !(count > 0)) continue;
    const yearsAgo = Number(now[1]) - Number(m[1]);
    if (yearsAgo > 0) out.push({ day, count, yearsAgo });
  }
  return out.sort((a, b) => a.yearsAgo - b.yearsAgo);
}

// "1년 전 오늘 (2025년 11월 30일) 12개"
export function memoryLabel({ day, yearsAgo, count }) {
  const [y, m, d] = day.split('-').map(Number);
  return `${yearsAgo}년 전 오늘 (${y}년 ${m}월 ${d}일) ${Number(count).toLocaleString('en-US')}개`;
}

// 아무것도 거르지 않은 갤러리인지 (정렬은 상관없어요). 검색어는 적용되기 전(입력 중)에도 거르는 중으로 봐요
export function isPlainGallery(filter, searchText) {
  return !!filter && filter.tab === 'all' && !filter.query && !filter.tag && !filter.area && !filter.info && !searchText;
}

// "오늘은 그만 보기". 저장소를 못 써도 오류 없이 넘어가요
export function isHiddenToday(storage, today) {
  try {
    return storage.getItem(HIDE_KEY) === today;
  } catch (e) {
    return false;
  }
}

export function hideToday(storage, today) {
  try {
    storage.setItem(HIDE_KEY, today);
  } catch (e) { /* 저장 못 해도 이번 화면에서는 숨겨요 */ }
}
