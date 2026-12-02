// 파일 위치: scripts/check-meaning.js
// 역할: 75번 점검 — 뜻으로 찾기 (⑤, 다국어 CLIP 글 모델, docs/decisions/2026-12-01-multilingual-clip.md)
//   ① 글 자르기(WordPiece) · 모르는 낱말 빼기 · 마지막 층 파일 읽기 · 점수 자르기
//   ② 글 모델 받기 (가짜 인터넷, 작은 가짜 파일): 정해진 주소 3개 · SHA-256 · 이미 있는 파일 건너뛰기 · 파일 확인
//   ③ 글 → 특징값 (가짜 세션): 처음 찾을 때만 열기, 아는 낱말이 없으면 돌리지 않기, 닫기
//   ④ DB: 사진 번호로 거르기(ids) · 특징값 줄(embedRows)
//   ⑤ 화면 글 · main 연결
//   PVM_TEXT_MODEL_BASE 에 진짜 모델이 든 설정 폴더(그 안의 models)를 주면 75i 에서 진짜로도 돌려 봐요 (이 PC 확인용, CI 는 건너뜀)
//
// ⚠️ 진짜 모델(138MB)은 받지 않고, 실제 사진은 쓰지 않아요

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { row, withDb } = require('./check-gallery');

const sub = (label, ok, detail = '') => ({ label, status: ok ? 'ok' : 'fail', detail });
const errOf = async (fn) => { try { await fn(); return null; } catch (e) { return e.message; } };

// 작은 safetensors 파일 (F32, rows x cols)
function safetensors(rows, cols, fill, dtype = 'F32') {
  const data = Buffer.alloc(rows * cols * 4);
  for (let i = 0; i < rows * cols; i++) data.writeFloatLE(fill(i), i * 4);
  const head = Buffer.from(JSON.stringify({ __metadata__: { format: 'pt' }, linear: { dtype, shape: [rows, cols], data_offsets: [0, data.length] } }), 'utf8');
  const n = Buffer.alloc(8);
  n.writeBigUInt64LE(BigInt(head.length));
  return Buffer.concat([n, head, data]);
}

const VOCAB = ['[PAD]', '[UNK]', '[CLS]', '[SEP]', '바다', '##가', '노을', '개', 'dog', '生', '日', ','].join('\n');

const items = [
  {
    no: 75,
    name: '뜻으로 찾기 (다국어 CLIP 글 모델 · 받기 · 사진 번호 거르기)',
    async run(env) {
      const out = [];
      const T = require('../lib/clip-text');
      const A = require('../lib/similar-ai');
      const V = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'meaning-view.mjs')).href);
      const S = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'selection.mjs')).href);
      const base = path.join(env.tmp, 'clip-text');
      fs.mkdirSync(base, { recursive: true });

      // 75a 글 자르기: 아는 조각만, 모르는 낱말은 빼고 알려 줌, 한자는 한 글자씩, 128개에서 자름
      {
        const tok = T.createTokenizer(VOCAB);
        const a = tok('바다가 노을');
        const b = tok('해질녘 개');
        const c = tok('해질녘');
        const d = tok('生日,dog');
        const e = tok('개 '.repeat(300));
        out.push(sub('75a "바다가 노을" → [CLS] 바다 ##가 노을 [SEP], 모르는 낱말은 빼고 unknown 에, 한자 · 문장부호 나눔, 길면 128개',
          JSON.stringify(a.ids) === '[2,4,5,6,3]' && a.known === 3 && a.unknown.length === 0
            && JSON.stringify(b.ids) === '[2,7,3]' && JSON.stringify(b.unknown) === '["해질녘"]'
            && c.known === 0 && JSON.stringify(c.ids) === '[2,3]'
            && JSON.stringify(d.ids) === '[2,9,10,11,8,3]'
            && e.ids.length === 128 && e.ids[127] === 3,
          JSON.stringify({ a, b, c, d: d.ids, e: e.ids.length })));
        out.push(sub('75a 낱말 목록에 [CLS] · [SEP] · [UNK] 가 없으면 거절', !!(await errOf(() => T.createTokenizer('a\nb')))));
      }

      // 75b 마지막 층 파일: F32 · 2차원 · 크기가 맞을 때만
      {
        const d = T.parseDense(safetensors(2, 3, (i) => i + 0.5));
        out.push(sub('75b safetensors 읽기 (2 x 3, 값 그대로), F16 이면 거절',
          d.rows === 2 && d.cols === 3 && d.w.length === 6 && d.w[5] === 5.5 && !!(await errOf(() => T.parseDense(safetensors(2, 3, () => 0, 'F16')))),
          JSON.stringify({ rows: d.rows, cols: d.cols, w: Array.from(d.w) })));
      }

      // 75c 점수 자르기: 최소 점수 이상 · 1등에서 gap 안쪽 · 최대 장수, 맞는 게 없으면 빈 목록
      {
        const unit = (k, a = 1) => { const v = new Float32Array(512); v[0] = 1; v[k] = a; return A.toInt8(v); };
        const q = unit(1, 0);
        const rows = [
          { id: 1, vec: unit(1, 0.1) }, // 매우 가까움
          { id: 2, vec: unit(1, 0.3) },
          { id: 3, vec: unit(1, 2) }, // 멂
          { id: 4, vec: null },
          { id: 5, vec: Buffer.alloc(10) }, // 길이 다름 → 빼요
        ];
        const all = T.rankByText(q, rows, { min: 0, gap: 1, max: 10 });
        const gap = T.rankByText(q, rows, { min: 0, gap: 0.1, max: 10 });
        const min = T.rankByText(q, rows, { min: 0.99, gap: 1, max: 10 });
        const max = T.rankByText(q, rows, { min: 0, gap: 1, max: 1 });
        const none = T.rankByText(q, rows, { min: 0.9999, gap: 1, max: 10 });
        out.push(sub('75c 점수 순 · gap 안쪽만 · 최소 점수 · 최대 장수, 특징값 없는 사진은 빠짐, 맞는 게 없으면 빈 목록',
          JSON.stringify(all) === '[1,2,3]' && JSON.stringify(gap) === '[1,2]' && JSON.stringify(min) === '[1]' && JSON.stringify(max) === '[1]' && none.length === 0,
          JSON.stringify({ all, gap, min, max, none })));
        out.push(sub('75c 기본값: 최소 0.258, gap 0.035, 최대 400장 (사진 2000장 시험으로 정함)',
          JSON.stringify(T.rankByText(q, [{ id: 9, vec: unit(1, 0.1) }])) === '[9]'));
      }

      // 75d 글 모델 받기 (가짜 인터넷, 작은 가짜 파일 3개)
      {
        const saved = T.TEXT_MODEL.files.map((f) => ({ bytes: f.bytes, sha256: f.sha256 }));
        const savedTotal = T.TEXT_MODEL.bytes;
        const contents = T.TEXT_MODEL.files.map((f, i) => Buffer.from(`가짜 글 모델 ${f.key} `.repeat(800 + i * 300)));
        T.TEXT_MODEL.files.forEach((f, i) => { f.bytes = contents[i].length; f.sha256 = crypto.createHash('sha256').update(contents[i]).digest('hex'); });
        T.TEXT_MODEL.bytes = contents.reduce((s, c) => s + c.length, 0);
        const body = (buf) => new ReadableStream({ start(c) { for (let i = 0; i < buf.length; i += 5000) c.enqueue(new Uint8Array(buf.subarray(i, i + 5000))); c.close(); } });
        const calls = [];
        const fetchOk = async (url, init) => {
          calls.push({ url, init });
          const i = T.TEXT_MODEL.files.findIndex((f) => f.url === url);
          return { ok: true, status: 200, body: body(contents[i]) };
        };
        try {
          const b1 = path.join(base, 'dl-bad');
          const e1 = await errOf(() => T.downloadTextModel({ fetchImpl: async (url) => ({ ok: true, status: 200, body: body(Buffer.from('다른 내용'.repeat(900))) }), base: b1 }));
          const left1 = fs.existsSync(path.join(b1, 'models')) ? fs.readdirSync(path.join(b1, 'models')) : [];
          out.push(sub('75d 내용이 다르면 저장하지 않고 실패 (임시 파일도 없음)', !!e1 && left1.length === 0 && !T.textModelReady(b1), `${e1} ${JSON.stringify(left1)}`));

          const b2 = path.join(base, 'dl-ok');
          const progress = [];
          await T.downloadTextModel({ fetchImpl: fetchOk, base: b2, onProgress: (got, total) => progress.push([got, total]) });
          const files = fs.readdirSync(path.join(b2, 'models')).sort();
          out.push(sub('75d 맞으면 models 에 파일 3개, 진행은 전체 크기 기준으로 끝까지',
            T.textModelReady(b2) && files.length === 3 && progress.length > 0 && progress.at(-1)[0] === T.TEXT_MODEL.bytes && progress.at(-1)[1] === T.TEXT_MODEL.bytes,
            JSON.stringify({ files, last: progress.at(-1) })));
          out.push(sub('75d 나가는 요청은 정해진 주소 3개 (huggingface.co, 판 번호 고정), 보내는 내용(body · 머리글) 없음',
            calls.length === 3 && calls.every((c) => /^https:\/\/huggingface\.co\/sentence-transformers\/clip-ViT-B-32-multilingual-v1\/resolve\/[0-9a-f]{40}\//.test(c.url) && !c.init.body && !c.init.headers && !c.init.method),
            JSON.stringify(calls.map((c) => [c.url, Object.keys(c.init)]))));
          calls.length = 0;
          await T.downloadTextModel({ fetchImpl: fetchOk, base: b2 });
          out.push(sub('75d 이미 맞는 파일은 다시 받지 않음', calls.length === 0, `${calls.length}번 요청`));

          const good = await T.verifyTextModel(b2);
          const vocabFile = path.join(b2, 'models', T.TEXT_MODEL.files[1].file);
          const broken = Buffer.from(contents[1]);
          broken[3] ^= 1; // 크기는 같고 한 글자만 다름
          fs.writeFileSync(vocabFile, broken);
          const readyBefore = T.textModelReady(b2);
          const bad = await T.verifyTextModel(b2);
          const moved = fs.readdirSync(path.join(b2, 'models')).filter((n) => n.includes('.broken-'));
          out.push(sub('75d 파일 확인: 맞으면 참, 크기만 같고 내용이 다르면 거짓 + 옆 이름(.broken-)으로 치워 다시 받게',
            good === true && readyBefore === true && bad === false && moved.length === 1 && !T.textModelReady(b2), JSON.stringify({ good, bad, moved })));
          calls.length = 0;
          await T.downloadTextModel({ fetchImpl: fetchOk, base: b2 });
          out.push(sub('75d 치운 파일 하나만 다시 받음', calls.length === 1 && calls[0].url === T.TEXT_MODEL.files[1].url && T.textModelReady(b2), JSON.stringify(calls.map((c) => c.url))));

          const ac = new AbortController();
          ac.abort();
          // 진짜 fetch 처럼 신호가 꺼져 있으면 바로 실패하는 가짜 (신호를 fetch 까지 넘기는지 봐요)
          const fetchSig = async (url, init) => { if (init.signal && init.signal.aborted) throw new Error('멈춤'); return fetchOk(url, init); };
          const e5 = await errOf(() => T.downloadTextModel({ fetchImpl: fetchSig, base: path.join(base, 'dl-abort'), signal: ac.signal }));
          out.push(sub('75d 끌 때(signal) 받기를 멈춤', !!e5 && !T.textModelReady(path.join(base, 'dl-abort')), String(e5)));
        } finally {
          T.TEXT_MODEL.files.forEach((f, i) => { f.bytes = saved[i].bytes; f.sha256 = saved[i].sha256; });
          T.TEXT_MODEL.bytes = savedTotal;
        }
        out.push(sub('75d 진짜 글 모델 정보: 파일 3개 합계 137,946,289 바이트, Apache-2.0 표기, 짝 사진 모델은 비슷한 사진과 같은 것',
          T.TEXT_MODEL.bytes === 137946289 && T.TEXT_MODEL.label.includes('Apache-2.0') && T.TEXT_MODEL.imageModel === A.MODEL.id
            && T.TEXT_MODEL.files.every((f) => /^[0-9a-f]{64}$/.test(f.sha256)),
          `${T.TEXT_MODEL.bytes} ${T.TEXT_MODEL.imageModel}`));
      }

      // 75e 글 → 특징값 (가짜 세션): 처음 찾을 때만 열고, 아는 낱말이 없으면 돌리지 않고, 쉬면 닫아요
      {
        const b3 = path.join(base, 'enc');
        const dir = path.join(b3, 'models');
        fs.mkdirSync(dir, { recursive: true });
        const dense = safetensors(512, 4, (i) => ((i % 4) === (Math.floor(i / 4) % 4) ? 1 : 0)); // 512 x 4
        const parts = { onnx: Buffer.from('가짜 onnx'), vocab: Buffer.from(VOCAB), dense };
        const saved = T.TEXT_MODEL.files.map((f) => f.bytes);
        T.TEXT_MODEL.files.forEach((f) => { fs.writeFileSync(path.join(dir, f.file), parts[f.key]); f.bytes = parts[f.key].length; });
        let loads = 0;
        let runs = 0;
        let releases = 0;
        let slowMs = 0; // 0 이 아니면 run 이 그만큼 걸려요 (쉬는 시간 닫기와 겹치는지 보려고)
        let runningNow = 0;
        let closedWhileRunning = 0;
        const seen = [];
        const loadSession = async () => {
          loads++;
          return {
            async run(ids) {
              runs++;
              runningNow++;
              if (slowMs) await new Promise((r) => setTimeout(r, slowMs));
              runningNow--;
              seen.push(ids);
              const H = 4;
              const data = new Float32Array(ids.length * H);
              ids.forEach((id, t) => { data[t * H + (id % H)] = 1; });
              return { data, dims: [1, ids.length, H] };
            },
            async release() { releases++; if (runningNow) closedWhileRunning++; },
          };
        };
        try {
          const enc = T.createTextEncoder({ base: b3, loadSession, idleMs: 60 * 1000 });
          const loadsBefore = loads;
          const r1 = await enc.embed('바다가 노을');
          const r2 = await enc.embed('해질녘');
          const [r3, r4] = await Promise.all([enc.embed('개'), enc.embed('dog')]);
          out.push(sub('75e 처음 찾을 때 한 번만 열고, 특징값은 512바이트, 아는 낱말이 없으면 돌리지 않고 null + 모르는 낱말',
            loadsBefore === 0 && loads === 1 && r1.vec && r1.vec.length === 512 && r2.vec === null && JSON.stringify(r2.unknown) === '["해질녘"]' && runs === 3 && r3.vec && r4.vec,
            JSON.stringify({ loads, runs, r2, seen })));
          await enc.release();
          const r5 = await enc.embed('개');
          await enc.release();
          out.push(sub('75e 닫은(release) 뒤 다시 찾으면 다시 열고, 닫을 때 세션도 닫음', loads === 2 && releases === 2 && !!r5.vec && A.cosine(r3.vec, r5.vec) > 0.999,
            JSON.stringify({ loads, releases })));
          const idle = T.createTextEncoder({ base: b3, loadSession, idleMs: 30 });
          await idle.embed('개');
          await new Promise((r) => setTimeout(r, 120));
          out.push(sub('75e 정해진 시간 동안 안 쓰면 스스로 닫음 (메모리 돌려주기)', releases === 3, `닫힘 ${releases}번`));
          // 닫히기 직전에 다시 찾아 실행이 쉬는 시간보다 길어도, 도는 중에는 닫지 않고 끝난 뒤부터 다시 셈
          const busy = T.createTextEncoder({ base: b3, loadSession, idleMs: 40 });
          await busy.embed('개');
          await new Promise((r) => setTimeout(r, 25));
          slowMs = 120;
          const rSlow = await busy.embed('dog');
          slowMs = 0;
          const relAfterRun = releases;
          await new Promise((r) => setTimeout(r, 120));
          out.push(sub('75e 실행하는 동안에는 쉬는 시간 닫기가 세션을 닫지 않고, 끝난 뒤 쉬면 닫음',
            !!rSlow.vec && closedWhileRunning === 0 && relAfterRun === 3 && releases === 4, JSON.stringify({ closedWhileRunning, relAfterRun, releases })));
          const noModel = T.createTextEncoder({ base: path.join(base, 'none'), loadSession });
          const e6 = await errOf(() => noModel.embed('개'));
          out.push(sub('75e 모델 파일이 없으면 열지 않고 실패', !!e6 && loads === 4, `${e6} 열기 ${loads}번`));
        } finally {
          T.TEXT_MODEL.files.forEach((f, i) => { f.bytes = saved[i]; });
        }
      }

      // 75f DB: 사진 번호로 거르기(ids) · 특징값 줄(embedRows)
      await withDb(env, 'meaning-db', async (db) => {
        db.upsertFiles([
          row({ root: 'R1', path: 'R1/a.jpg', name: 'a.jpg' }),
          row({ root: 'R1', path: 'R1/b.jpg', name: 'b.jpg', takenAt: '2026-10-26T10:00:00', takenDay: '2026-10-26' }),
          row({ root: 'R1', path: 'R1/c.jpg', name: 'c.jpg' }),
          row({ root: 'R1', path: 'R1/v.mp4', name: 'v.mp4', mediaType: 'video' }),
          row({ root: 'R2', path: 'R2/d.jpg', name: 'd.jpg' }),
        ]);
        const all = db.listIds('R1', { tab: 'all', sort: 'newest' });
        const byName = Object.fromEntries(['a.jpg', 'b.jpg', 'c.jpg', 'v.mp4'].map((n) => [n, db.listIds('R1', { query: n }).find(Boolean)]));
        const v = A.toInt8(new Float32Array(512).fill(1));
        db.setEmbed('R1/a.jpg', 100, 1000, 'm1', v);
        db.setEmbed('R1/b.jpg', 100, 1000, 'm1', null); // 실패
        db.setEmbed('R1/c.jpg', 100, 1000, 'm2', v); // 다른 모델
        db.setEmbed('R2/d.jpg', 100, 1000, 'm1', v); // 다른 폴더
        const rows = db.embedRows('R1', 'm1');
        const pick = db.listIds('R1', { ids: [byName['b.jpg'], byName['a.jpg']] });
        const pickDays = db.listDays('R1', { ids: [byName['b.jpg']] });
        const none = db.listIds('R1', { ids: [] });
        const junk = db.listIds('R1', { ids: ['1 OR 1=1', 2.5, byName['c.jpg']] });
        const withTab = db.listIds('R1', { tab: 'video', ids: [byName['a.jpg']] });
        db.setMissing(['R1/a.jpg'], true);
        const rowsGone = db.embedRows('R1', 'm1');
        out.push(sub('75f embedRows: 이 폴더 · 이 모델 · 보이는 사진 중 특징값이 있는 것만 (실패 · 다른 모델 · 다른 폴더 · 사라진 파일 빠짐)',
          rows.length === 1 && rows[0].id === byName['a.jpg'] && rows[0].vec.length === 512 && rowsGone.length === 0,
          JSON.stringify({ rows: rows.map((r) => r.id), gone: rowsGone.length })));
        out.push(sub('75f ids 거르기: 고른 번호만 (정렬은 날짜 순), 빈 목록이면 0장, 정수 아닌 값은 버림, 탭 조건과 같이 걸림',
          all.length === 4 && JSON.stringify(pick) === JSON.stringify([byName['b.jpg'], byName['a.jpg']]) && pickDays.length === 1 && pickDays[0].day === '2026-10-26'
            && none.length === 0 && JSON.stringify(junk) === JSON.stringify([byName['c.jpg']]) && withTab.length === 0,
          JSON.stringify({ pick, pickDays, none, junk, withTab })));
      });

      // 75g 화면 글
      {
        const img = 89117001;
        const txt = 137946289;
        const none = { model: 'none', bytes: img, got: 0, error: '', total: 0, done: 0, text: { model: 'none', bytes: txt, got: 0, error: '' } };
        const imgReady = { ...none, model: 'ready', total: 100, done: 40, embedding: true };
        const both = { ...imgReady, text: { ...none.text, model: 'ready' } };
        const l1 = V.meaningLine(none, null);
        const l2 = V.meaningLine(imgReady, null);
        const l3 = V.meaningLine({ ...none, text: { ...none.text, model: 'downloading', got: 50e6 } }, null);
        const l4 = V.meaningLine(both, { ready: true, hits: 12, unknown: ['해질녘'], error: '' });
        const l5 = V.meaningLine({ ...both, done: 100, embedding: false }, { ready: true, hits: 3, unknown: [], error: '' });
        const c1 = V.meaningConfirmLines(none);
        const c2 = V.meaningConfirmLines(imgReady);
        out.push(sub('75g 안내 줄: 받기 전 버튼은 없는 모델 합계(227MB · 글만 없으면 138MB), 받는 중 50 / 138MB, 결과 수 · 모르는 낱말 · 분석된 장수',
          l1.button === 'AI 모델 227MB 받기' && l2.button === 'AI 모델 138MB 받기' && l3.text.includes('50 / 138MB') && !l3.button
            && l4.text.includes('12장') && l4.text.includes('"해질녘"') && l4.sub.includes('40 / 100장') && l5.text.includes('3장') && !l5.sub,
          JSON.stringify({ l1, l2, l3, l4, l5 })));
        out.push(sub('75g 확인 창: 받는 곳(huggingface.co) · 크기 · 라이선스 · 보내지 않는 것(검색어 포함), 이미지 모델이 있으면 글 모델만, 버튼 "227MB 받기"',
          c1.length === 5 && c1[0].includes('89MB') && c1[1].includes('138MB') && c1[1].includes('Apache-2.0') && c1.some((l) => l.includes('검색어'))
            && c2.length === 3 && c2[0].includes('138MB') && V.meaningConfirmLabel(none) === '227MB 받기' && V.meaningConfirmLabel(imgReady) === '138MB 받기',
          JSON.stringify({ c1, c2 })));
        out.push(sub('75g 빈 화면 글: 모델 없음 · 모르는 낱말만 · 아직 분석 전 · 결과 없음',
          V.meaningEmptyText(none, null).includes('모델을 받아')
            && V.meaningEmptyText(both, { ready: true, hits: 0, unknown: ['스크린샷'], error: '' }).includes('"스크린샷"은 모르는 낱말')
            && V.meaningEmptyText({ ...both, done: 0 }, { ready: true, hits: 0, unknown: [], error: '' }).includes('분석하는 중')
            && V.meaningEmptyText(both, { ready: true, hits: 0, unknown: [], error: '' }).includes('다른 낱말')));
      }

      // 75g 선택 범위: 같은 검색어라도 뜻으로 찾기를 켜고 끄면 다른 사진들이라 선택을 비워요
      {
        const F = { tab: 'all', query: 'IMG', sort: 'new' };
        out.push(sub('75g 뜻으로 찾기를 켜고 끄면 선택 범위가 달라짐 (켜기 전 전체 선택이 남지 않게), 같은 상태면 같음',
          S.filterScope(F) !== S.filterScope({ ...F, meaning: true }) && S.filterScope({ ...F, meaning: true }) === S.filterScope({ ...F, meaning: true, sort: 'old' })
            && S.filterScope(F) === S.filterScope({ ...F, meaning: false }) && !S.viewMatches({ filter: F }, { ...F, meaning: true })));
      }

      // 75h main 연결: 목록 3곳 모두 뜻으로 찾기를 거치고, 화면이 보낸 ids 는 받지 않음, 화면 연결 2개
      {
        // CI(GitHub Windows PC)는 파일을 CRLF 로 받아요. 줄바꿈을 LF 로 맞춘 뒤 찾아요
        const gm = fs.readFileSync(path.join(__dirname, '..', 'gallery-main.js'), 'utf8').replace(/\r\n/g, '\n');
        const pre = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');
        const clean = (gm.match(/function cleanFilter[\s\S]*?\n}\n/) || [''])[0];
        out.push(sub('75h 목록 · 날짜별 파일 · 전체 선택이 모두 withMeaning 을 거침, cleanFilter 는 meaning 만 받고 ids 는 받지 않음, preload 에 받기 · 상태 2개',
          (gm.match(/await withMeaning\(root, cleanFilter\(filter\)\)/g) || []).length === 3 && clean.includes('meaning: x.meaning === true') && !/\bids\s*:/.test(clean)
            && pre.includes("'gallery:ai-search-download'") && pre.includes("'gallery:meaning-state'")));
        const mr = gm.slice(gm.indexOf('function meaningResult('), gm.indexOf('async function withMeaning('));
        const se = gm.indexOf('function startEmbedding(');
        const fin = gm.slice(gm.indexOf('.finally(() => {', se), gm.indexOf('.finally(() => {', se) + 300);
        out.push(sub('75h 뜻으로 찾기 결과는 분석이 도는 동안 같게 (캐시 열쇠에 분석된 장수가 없음), 분석 회차가 끝나면 비움',
          mr.length > 0 && mr.includes('const key = `${root}\\n${q}`;') && !mr.includes('embedProgress') && fin.includes('meaningCache.clear()'), JSON.stringify({ mr: mr.length, fin: fin.length })));
      }

      // 75i (선택) 진짜 글 모델로: "강아지" 는 "a dog" 와 "자동차" 보다 더 가까워요
      const realBase = process.env.PVM_TEXT_MODEL_BASE;
      if (realBase && T.textModelReady(realBase)) {
        const enc = T.createTextEncoder({ base: realBase });
        try {
          const [dog, dogEn, car] = [await enc.embed('강아지'), await enc.embed('a dog'), await enc.embed('자동차')];
          const same = A.cosine(dog.vec, dogEn.vec);
          const diff = A.cosine(dog.vec, car.vec);
          out.push(sub('75i 진짜 글 모델: "강아지"는 "a dog" 와 더 가깝고 "자동차"와는 덜 가까움', same > diff && same > 0.8, `강아지·dog ${same.toFixed(3)}, 강아지·자동차 ${diff.toFixed(3)}`));
        } finally {
          await enc.release();
        }
      }
      return out;
    },
  },
];

module.exports = { items };

// 이 파일만 바로 돌릴 때: 임시 폴더를 만들고, 다 통과하면 지워요
if (require.main === module) {
  (async () => {
    const { stamp } = require('../lib/logger');
    const tmp = path.join(os.tmpdir(), `pvm-check-meaning-${stamp()}`);
    fs.mkdirSync(tmp, { recursive: true });
    let failed = 0;
    for (const item of items) {
      let subs;
      try {
        subs = await item.run({ tmp });
      } catch (e) {
        subs = [sub('실행 중 오류', false, e.stack)];
      }
      const bad = subs.filter((s) => s.status === 'fail');
      if (bad.length) failed++;
      console.log(`${bad.length ? '❌' : '✅'} ${item.no}. ${item.name} (${subs.length}개)`);
      for (const s of subs) if (s.status !== 'ok') console.log(`      ❌ ${s.label}${s.detail ? ' — ' + s.detail : ''}`);
    }
    if (failed) {
      console.log(`\n결과: ❌ ${failed}개 항목 실패 (원인 확인용 폴더: ${tmp})`);
      process.exit(1);
    }
    fs.rmSync(tmp, { recursive: true, force: true });
    console.log('\n결과: ✅ 모두 통과');
  })().catch((e) => {
    console.error('❌ 점검 실행 오류: ' + e.stack);
    process.exit(1);
  });
}
