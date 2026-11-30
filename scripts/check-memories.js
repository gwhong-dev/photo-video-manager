// 파일 위치: scripts/check-memories.js
// 역할: 갤러리 위 "몇 년 전 오늘" 띠 점검 (74). scripts/check.js 의 ITEMS 끝에 붙어요
//   2026-11-30 필수 기능 Top 5 ④ (docs/필수기능-순위-조사.md), 화면 위치는 사용자 결정 "갤러리 위 띠"
//   계산(src/memories.mjs)은 "오늘"을 넘겨받아서, 날짜를 바꿔 가며 시험할 수 있어요
//   진짜 앱 확인은 임시 폴더에 "오늘과 월·일이 같은 지난 해" 사진을 만들어 띠를 눌러 봐요 (실제 사진은 안 써요)
//
// 항목 모양은 check-gallery.js 와 같아요: { no, name, run(env) } → [{ label, status, detail }]

const fs = require('fs');
const path = require('path');
const { sub } = require('./check-gallery');

const items = [
  {
    no: 74,
    name: '이날의 추억 띠 (몇 년 전 오늘)',
    async run(env) {
      const out = [];
      const M = await import('../src/memories.mjs');
      const days = ['2027-11-30', '2026-11-30', '2026-11-29', '2025-11-30', '2025-11-29', '2025-12-30', '2023-11-30', '2024-02-29', '2023-02-28', null]
        .map((day, i) => ({ day, count: i + 1 }));
      const pick = (today) => M.pickMemories(days, today);
      const brief = (list) => list.map((m) => `${m.day}/${m.yearsAgo}/${m.count}`).join(',');

      // 74a 고르기: 월·일이 같은 지난 해만, 가까운 해부터. 올해 · 앞으로의 날짜 · 다른 날 · 날짜 없음은 빠져요
      {
        const a = brief(pick('2026-11-30'));
        out.push(sub('74a 오늘 2026-11-30: 2025 · 2023 만 가까운 해부터 (올해 · 앞날 · 다른 날 · 날짜 없음 제외)',
          a === '2025-11-30/1/4,2023-11-30/3/7', a));
        const shuffled = brief(M.pickMemories([...days].reverse(), '2026-11-30')); // 오래된 순 정렬이어도 같은 차례
        out.push(sub('74a 날짜 목록이 거꾸로(오래된 순)여도 같은 차례', shuffled === a, shuffled));
        const b = brief(pick('2027-11-29'));
        const c = brief(pick('2028-02-29'));
        const d = brief(pick('2027-02-28'));
        out.push(sub('74a "오늘"을 바꾸면 따라 바뀜, 2월 29일은 2월 29일끼리만',
          b === '2026-11-29/1/3,2025-11-29/2/5' && c === '2024-02-29/4/8' && d === '2023-02-28/4/9', `${b} / ${c} / ${d}`));
        const none = pick('2026-01-01');
        out.push(sub('74a 해당하는 날이 없거나 목록 · 오늘 값이 이상하면 빈 목록',
          none.length === 0 && M.pickMemories(null, '2026-11-30').length === 0 && M.pickMemories(days, '').length === 0
            && M.pickMemories([{ day: '2025-11-30', count: 0 }], '2026-11-30').length === 0));
      }

      // 74b 글자: "1년 전 오늘 (2025년 11월 30일) 12개" (가운뎃점 · 화살표 없음)
      {
        const one = M.memoryLabel({ day: '2025-11-30', yearsAgo: 1, count: 12 });
        const many = M.memoryLabel({ day: '2023-03-05', yearsAgo: 3, count: 1234 });
        out.push(sub('74b 띠 글자: "1년 전 오늘 (2025년 11월 30일) 12개", 월 · 일 앞의 0 없음, 천 단위 쉼표',
          one === '1년 전 오늘 (2025년 11월 30일) 12개' && many === '3년 전 오늘 (2023년 3월 5일) 1,234개' && !/[→·]/.test(one + many), `${one} / ${many}`));
      }

      // 74c 오늘 글자는 PC 시각 기준, 거르기가 켜지면 안 보이고, "오늘은 그만 보기"는 그날만
      {
        const t = M.todayString(new Date(2026, 0, 5, 0, 10)); // 자정 직후도 PC 날짜 (UTC 로 바꾸면 하루 전이 돼요)
        const base = { tab: 'all', sort: 'newest', query: '', tag: null, area: null };
        const on = [base, { ...base, sort: 'oldest' }].every((f) => M.isPlainGallery(f, ''));
        const off = [{ ...base, tab: 'video' }, { ...base, query: '바다' }, { ...base, tag: '가족' }, { ...base, area: { rects: [] } }, { ...base, info: 'noDate' }]
          .every((f) => !M.isPlainGallery(f, ''));
        out.push(sub('74c 오늘은 PC 시각 기준 YYYY-MM-DD', t === '2026-01-05', t));
        out.push(sub('74c 검색 · 태그 · 종류 탭 · 지도 거르기 중에는 안 보임, 정렬만 바꾼 것은 보임 (검색어 입력 직후도 안 보임)',
          on && off && !M.isPlainGallery(base, '바') && !M.isPlainGallery(null, '')));
        const store = {};
        const storage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
        const before = M.isHiddenToday(storage, '2026-11-30');
        M.hideToday(storage, '2026-11-30');
        const broken = { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); } };
        let threw = false;
        try { M.hideToday(broken, '2026-11-30'); M.isHiddenToday(broken, '2026-11-30'); } catch (e) { threw = true; }
        out.push(sub('74c "오늘은 그만 보기": 그날만 숨기고 다음 날은 다시 보임, 저장소를 못 써도 오류 없음',
          before === false && M.isHiddenToday(storage, '2026-11-30') === true && M.isHiddenToday(storage, '2026-12-01') === false && !threw
            && M.isHiddenToday(broken, '2026-11-30') === false));
      }

      // 74d 모양: 띠 CSS 에 노랑 · 빨강 없음, 둥근 카드 아님. 화면 통로는 있는 것(listFiles)만
      {
        const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
        const rules = read('src/styles.css').match(/\.memor[^{}]*\{[^}]*\}/g) || [];
        const css = rules.join('\n');
        const band = read('src/components/MemoriesBand.jsx');
        const calls = [...new Set(band.match(/api\.\w+(?=\()/g) || [])].join(','); // 부르는 것만 (import 경로의 api.js 는 빼요)
        out.push(sub('74d 띠 CSS: 노랑 · 빨강 · 영어 대문자 없음, 화면 통로는 listFiles 만',
          rules.length > 0 && !/--warn|--pencil|#E3B341|#E0412F|uppercase/i.test(css) && calls === 'api.listFiles', `규칙 ${rules.length}개, ${calls}`));

        // 목록이 옆으로 스크롤되는 칸이라 바깥 초점 테두리는 잘려요 → 덩어리는 안쪽에 그려야 해요
        out.push(sub('74d 키보드 초점 테두리를 덩어리 안쪽에 그림 (잘리지 않게)', /\.memory:focus-visible\s*\{[^}]*outline-offset:\s*-\d/.test(css)));
      }

      // 74e 진짜 앱: 임시 폴더에 지난 해 오늘 사진을 만들고 띠 → 누르면 그 날짜로 이동 → 거르기 중 숨김 → 오늘은 그만 보기
      {
        const { launchCheck } = require('./launch-check');
        const { makeImage } = require('./check-similar');
        const now = new Date();
        const pad = (n) => String(n).padStart(2, '0');
        const leap = now.getMonth() === 1 && now.getDate() === 29; // 2월 29일에 돌면 지난 윤년을 써요
        const years = (leap ? [4, 8] : [1, 3]).map((n) => now.getFullYear() - n);
        const md = `${pad(now.getMonth() + 1)}:${pad(now.getDate())}`;
        const root = path.join(env.tmp, 'launch-memories-root');
        let seed = 2;
        const add = async (name, taken) => {
          const file = path.join(root, name);
          await makeImage(file, { seed: seed++ });
          await env.et.run(['-overwrite_original', `-DateTimeOriginal=${taken}`, file]);
        };
        for (let i = 0; i < 8; i++) await add(`near-${i}.jpg`, `${years[0]}:${md} 10:0${i}:00`); // 가까운 해 8장 (썸네일은 6장까지)
        for (let i = 0; i < 2; i++) await add(`far-${i}.jpg`, `${years[1]}:${md} 11:0${i}:00`);
        // 올해 오늘(띠에서 빠짐)과, 두 지난 날 사이의 다른 날들 (스크롤이 생기게)
        await add('this-year.jpg', `${now.getFullYear()}:${md} 09:00:00`);
        const mid = years[1] + 1;
        for (let i = 1; i <= 12; i++) await add(`mid-${i}.jpg`, `${mid}:06:${pad(i)} 12:00:00`);
        for (let i = 1; i <= 8; i++) await add(`old-${i}.jpg`, `${years[1] - 1}:06:${pad(i)} 12:00:00`);
        const ud = path.join(env.tmp, 'launch-memories-ud');
        fs.mkdirSync(ud, { recursive: true });
        fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ backupRoot: root }), 'utf8');
        const r = await launchCheck(path.join(__dirname, '..'), {
          env: { PVM_USER_DATA: ud },
          until: '오늘은 그만 보기',
          untilMs: 60000,
          probe: `(${memoriesProbe.toString()})()`,
        });
        const q = r.probed || {};
        const seen = JSON.stringify(q).slice(0, 700);
        const want = years.map((y, i) => M.memoryLabel({ day: `${y}-${md.replace(':', '-')}`, yearsAgo: now.getFullYear() - y, count: i === 0 ? 8 : 2 }));
        out.push(sub('74e 진짜 앱: 갤러리 위에 지난 해 오늘이 가까운 해부터 두 덩어리 (올해 제외), 썸네일 6장 · 2장이 그려짐',
          JSON.stringify(q.labels) === JSON.stringify(want) && JSON.stringify(q.thumbs) === '[6,2]' && q.above === true, seen));
        out.push(sub('74e 덩어리를 누르면 갤러리가 그 날짜로 스크롤 (같은 것을 다시 눌러도)',
          q.jumped === true && q.jumpedAgain === true, seen));
        out.push(sub('74e 다른 화면에 다녀와도 옛 날짜 이동을 되풀이하지 않음', q.noReplay === true, seen));
        out.push(sub('74e 영상 탭 · 검색 중에는 띠가 없고, 돌아오면 다시 보임', q.hiddenOnTab === true && q.backOnAll === true && q.hiddenOnSearch === true, seen));
        out.push(sub('74e "오늘은 그만 보기"를 누르면 사라지고 오늘 날짜만 기억, 화면 오류 없음',
          q.dismissed === true && q.staysClosed === true && q.saved === M.todayString(now) && !(r.errors || []).some((e) => !/Failed to load resource/.test(e)),
          `${seen} / 오류 ${(r.errors || []).length}개`));
      }
      return out;
    },
  },
];

// 진짜 앱 창 안에서 도는 확인 (launch-check 의 probe). 보기 · 스크롤 · 숨기기만 해요
async function memoriesProbe() {
  const wait = async (fn, ms = 15000) => {
    const end = Date.now() + ms;
    for (;;) {
      const v = fn();
      if (v) return v;
      if (Date.now() > end) return null;
      await new Promise((res) => setTimeout(res, 100));
    }
  };
  const band = () => document.querySelector('.memories');
  const items = () => [...document.querySelectorAll('.memory')];
  const q = {};
  const ready = await wait(() => items().length === 2 && items()[0].querySelectorAll('img').length === 6 && items()[1].querySelectorAll('img').length === 2, 60000);
  if (!band()) return { stop: '띠가 없어요' };
  q.labels = items().map((b) => b.querySelector('.memory-label').innerText.trim());
  q.ready = !!ready;
  await wait(() => [...band().querySelectorAll('img')].every((i) => i.complete && i.naturalWidth > 0), 60000);
  q.thumbs = items().map((b) => [...b.querySelectorAll('img')].filter((i) => i.naturalWidth > 0).length);
  const grid = () => document.querySelector('.grid-scroll');
  q.above = !!grid() && band().getBoundingClientRect().bottom <= grid().getBoundingClientRect().top + 1;
  // 오래된 해 덩어리를 눌러요 → 그 해의 날짜 칸이 격자 맨 위 근처에 와야 해요
  const year = (q.labels[1].match(/\((\d{4})년/) || [])[1];
  const atTop = () => {
    const g = grid();
    if (!g || g.scrollTop <= 0) return false;
    const top = g.getBoundingClientRect().top;
    return [...g.querySelectorAll('.day-row')].some((row) => {
      const y = row.querySelector('.day-year');
      const dy = row.getBoundingClientRect().top - top;
      return y && y.innerText.trim() === `${year}년` && dy > -2 && dy < 40;
    });
  };
  items()[1].click();
  q.jumped = !!(await wait(atTop, 5000));
  grid().scrollTop = 0;
  await new Promise((res) => setTimeout(res, 400));
  items()[1].click();
  q.jumpedAgain = !!(await wait(atTop, 5000));
  // 다른 화면(태그)에 다녀오면 격자를 새로 그려요 → 옛 이동을 되풀이하면 안 돼요
  const menu = (name) => [...document.querySelectorAll('button')].find((b) => b.innerText.replace(/[\d,\s]+$/, '').trim() === name);
  const away = async () => {
    menu('태그').click();
    const left = !!(await wait(() => !grid(), 5000));
    menu('갤러리').click();
    await wait(() => grid() && grid().querySelector('.day-row'), 15000);
    await new Promise((res) => setTimeout(res, 800));
    return left;
  };
  q.noReplay = (await away()) && !!grid() && grid().scrollTop === 0;
  const tab = (name) => [...document.querySelectorAll('.tabs [role="tab"]')].find((b) => b.innerText.trim().startsWith(name));
  tab('영상').click();
  q.hiddenOnTab = !!(await wait(() => !band(), 5000));
  tab('전체').click();
  q.backOnAll = !!(await wait(() => band(), 5000));
  const input = document.querySelector('.toolbar input');
  const type = (text) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  if (input) {
    type('near');
    q.hiddenOnSearch = !!(await wait(() => !band(), 5000));
    type('');
    await wait(() => band(), 5000);
  }
  const close = [...(band() || document).querySelectorAll('button')].find((b) => b.innerText.trim() === '오늘은 그만 보기');
  if (!close) return { ...q, stop: '"오늘은 그만 보기" 버튼이 없어요' };
  close.click();
  q.dismissed = !!(await wait(() => !band(), 5000));
  q.saved = window.localStorage.getItem('pvm.memoriesHiddenOn');
  q.staysClosed = (await away()) && !band();
  return q;
}

module.exports = { items };
