// 파일 위치: lib/clip-text.js
// 역할: "뜻으로 찾기" — 한국어(등 50여 개 말) 검색어를 사진 특징값과 같은 자리의 값으로 바꿔 비슷한 사진 찾기 (2026-12-01 사용자 승인, ⑤)
//   - 모델: sentence-transformers/clip-ViT-B-32-multilingual-v1 (Apache-2.0) — 글을 CLIP ViT-B/32 사진 특징값과 같은 공간으로 바꿔요
//     그래서 "비슷한 사진"이 이미 만든 사진 특징값(photo_embeds, lib/similar-ai.js)을 그대로 써요 (사진을 다시 분석하지 않음)
//   - 실행: onnxruntime-node (PC 안, CPU). 검색어도 사진도 인터넷으로 보내지 않아요
//   - 파일 3개(약 138MB)는 앱에 넣지 않고, 사용자가 확인을 누르면 고정 주소(받는 곳의 특정 판 번호)에서 한 번 받아요
//     각 파일은 크기 · SHA-256 이 맞을 때만 설정 폴더 models\ 에 둬요 (받기 · 확인은 similar-ai 의 downloadFile · verifyFile)
//   - 시험 결과 (2026-12-01, 사진 2000장): 바닷가 · 강아지 · 케이크 · 야경 같은 물건 · 장소는 잘 찾고, 노을 · 석양 같은 말은 약해요
//     docs/decisions/2026-12-01-multilingual-clip.md
//   - Electron 은 쓰지 않아요 (lib/ 규칙)
//
// 모양
//   TEXT_MODEL: { id, imageModel, label, bytes, files: [{ key, file, url, sha256, bytes }] }
//   textModelReady(base) → 파일 3개가 다 있고 크기가 맞는지
//   downloadTextModel({ fetchImpl, base, onProgress(got, total), timeoutMs, signal }) → Promise (이미 맞는 파일은 건너뜀)
//   verifyTextModel(base) → Promise<boolean> (다른 파일은 옆 이름으로 치워요)
//   createTokenizer(vocab 글) → tokenize(글) → { ids: [CLS] … [SEP] 최대 128개, known: 아는 조각 수, unknown: 모르는 낱말 }
//   parseDense(safetensors 버퍼) → { rows, cols, w }
//   createTextEncoder({ base, loadSession, threads, idleMs }) → { embed(글) → Promise<{ vec: Buffer 512 (int8) | null, unknown }>, release() }
//     아는 낱말이 하나도 없으면 vec 은 null (모델을 돌리지 않음)
//   rankByText(qvec, rows[{ id, vec }], { min, gap, max }) → 점수 높은 순 id 배열 (min 이상 · 1등 점수에서 gap 안쪽만, 최대 max 장)

const fs = require('fs');
const path = require('path');
const { modelDir, downloadFile, verifyFile, toInt8, cosine } = require('./similar-ai');

// 받는 곳의 판 번호를 박아 둬요 (main 이 바뀌어도 같은 파일)
const REV = '58edf8cada9e398793dca955574a48cbb7f18be2';
const HF = `https://huggingface.co/sentence-transformers/clip-ViT-B-32-multilingual-v1/resolve/${REV}`;
const FILES = [
  { key: 'onnx', file: 'mclip-text-quint8.onnx', url: `${HF}/onnx/model_quint8_avx2.onnx`, sha256: 'fbc8fbeaa5237d96bd1bf430057c70d34de8334a463e933a5faa305f6caeed9c', bytes: 135377779 },
  { key: 'vocab', file: 'mclip-vocab.txt', url: `${HF}/vocab.txt`, sha256: 'fe0fda7c425b48c516fc8f160d594c8022a0808447475c1a7c6d6479763f310c', bytes: 995526 },
  { key: 'dense', file: 'mclip-dense.safetensors', url: `${HF}/2_Dense/model.safetensors`, sha256: 'd12568dc7300970a4d3dbb49068ad16cd89b99840b74b026f8e48071e9414f74', bytes: 1572984 },
];
const TEXT_MODEL = {
  id: 'mclip-b32-q8',
  imageModel: 'clip-vit-b32-q8', // 이 글 모델과 짝이 맞는 사진 특징값 (similar-ai MODEL.id)
  label: '다국어 CLIP 글 모델 (Apache-2.0)',
  bytes: FILES.reduce((s, f) => s + f.bytes, 0),
  files: FILES,
};
const MAX_TOKENS = 128; // 검색어는 짧아요 (128개 넘으면 잘라요)
const THREADS = 2;
const IDLE_MS = 5 * 60 * 1000; // 5분 동안 안 쓰면 모델을 닫아 메모리(약 260MB)를 돌려줘요
// 얼마나 비슷해야 보여 줄지 (2026-12-01 사진 2000장 시험: 맞는 사진은 약 0.258 위, 보통 사진은 약 0.21~0.23)
const DEFAULT_MIN = 0.258;
const DEFAULT_GAP = 0.035; // 1등 점수에서 이만큼 안쪽까지만
const DEFAULT_MAX = 400;

const filePath = (base, key) => path.join(modelDir(base), FILES.find((f) => f.key === key).file);

function textModelReady(base) {
  return FILES.every((f) => {
    try {
      return fs.statSync(path.join(modelDir(base), f.file)).size === f.bytes;
    } catch (e) {
      return false;
    }
  });
}

async function downloadTextModel({ fetchImpl, base, onProgress, timeoutMs, signal }) {
  let done = 0;
  const note = (got) => {
    if (!onProgress) return;
    try { onProgress(done + got, TEXT_MODEL.bytes); } catch (e) { /* 무시 */ }
  };
  for (const f of FILES) {
    let have = false;
    try { have = fs.statSync(path.join(modelDir(base), f.file)).size === f.bytes; } catch (e) { have = false; }
    if (!have) await downloadFile(f, { fetchImpl, base, onProgress: note, timeoutMs, signal });
    done += f.bytes;
    note(0);
  }
  return true;
}

async function verifyTextModel(base) {
  let ok = true;
  for (const f of FILES) if (!(await verifyFile(f, base))) ok = false; // 다 확인해서 틀린 것은 모두 치워요
  return ok;
}

// ---------- 글 자르기 (BERT WordPiece, 대소문자 그대로, 한자는 한 글자씩) ----------
const isPunct = (ch) => {
  const c = ch.codePointAt(0);
  if ((c >= 33 && c <= 47) || (c >= 58 && c <= 64) || (c >= 91 && c <= 96) || (c >= 123 && c <= 126)) return true;
  return /\p{P}/u.test(ch);
};
const isCjk = (c) => (c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3400 && c <= 0x4dbf) || (c >= 0x20000 && c <= 0x2a6df)
  || (c >= 0x2a700 && c <= 0x2b73f) || (c >= 0x2b740 && c <= 0x2b81f) || (c >= 0x2b820 && c <= 0x2ceaf)
  || (c >= 0xf900 && c <= 0xfaff) || (c >= 0x2f800 && c <= 0x2fa1f);

// 띄어쓰기 · 문장부호로 낱말 나누기
function basicSplit(text) {
  let s = '';
  for (const ch of text) {
    const c = ch.codePointAt(0);
    if (c === 0 || c === 0xfffd || (/\p{Cc}|\p{Cf}/u.test(ch) && !/[\t\n\r]/.test(ch))) continue;
    if (/\s/.test(ch)) s += ' ';
    else if (isCjk(c)) s += ` ${ch} `;
    else s += ch;
  }
  const out = [];
  for (const w of s.trim().split(/\s+/)) {
    if (!w) continue;
    let cur = '';
    for (const ch of w) {
      if (isPunct(ch)) {
        if (cur) out.push(cur);
        out.push(ch);
        cur = '';
      } else cur += ch;
    }
    if (cur) out.push(cur);
  }
  return out;
}

function createTokenizer(vocabText) {
  const vocab = new Map();
  vocabText.split('\n').forEach((w, i) => {
    const t = w.replace(/\r$/, '');
    if (t && !vocab.has(t)) vocab.set(t, i);
  });
  for (const t of ['[CLS]', '[SEP]', '[UNK]']) if (!vocab.has(t)) throw new Error('낱말 목록이 이상해요');
  // 낱말 하나를 목록에 있는 가장 긴 조각부터 잘라요 (뒷조각은 ## 붙음)
  function wordpiece(word) {
    const chars = Array.from(word);
    if (chars.length > 100) return ['[UNK]'];
    const out = [];
    let start = 0;
    while (start < chars.length) {
      let end = chars.length;
      let hit = null;
      while (start < end) {
        let sub = chars.slice(start, end).join('');
        if (start > 0) sub = `##${sub}`;
        if (vocab.has(sub)) {
          hit = sub;
          break;
        }
        end--;
      }
      if (!hit) return ['[UNK]'];
      out.push(hit);
      start = end;
    }
    return out;
  }
  // 목록에 없는 낱말([UNK])은 빼고 찾아요 (넣으면 엉뚱한 사진이 나와요: "해질녘" · "스크린샷" 시험)
  return function tokenize(text) {
    const pieces = [];
    const unknown = [];
    for (const w of basicSplit(String(text || '').normalize('NFC'))) {
      const p = wordpiece(w);
      if (p[0] === '[UNK]') unknown.push(w);
      else pieces.push(...p);
    }
    return { ids: ['[CLS]', ...pieces.slice(0, MAX_TOKENS - 2), '[SEP]'].map((t) => vocab.get(t)), known: pieces.length, unknown };
  };
}

// ---------- 마지막 층 768 → 512 (safetensors 파일 한 개, 무게만 있고 더하는 값 없음) ----------
function parseDense(buf) {
  const n = Number(buf.readBigUInt64LE(0));
  const head = JSON.parse(buf.subarray(8, 8 + n).toString('utf8'));
  const key = Object.keys(head).find((k) => k !== '__metadata__');
  const { dtype, shape, data_offsets: [a, b] } = head[key] || {};
  if (dtype !== 'F32' || !Array.isArray(shape) || shape.length !== 2 || b - a !== shape[0] * shape[1] * 4) throw new Error('마지막 층 파일이 이상해요');
  const raw = buf.subarray(8 + n + a, 8 + n + b);
  const w = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  return { rows: shape[0], cols: shape[1], w };
}

// onnxruntime-node 로 글 모델 열기 → run(번호 배열) → { data, dims:[1, 길이, 768] }
async function ortTextSession(file, threads) {
  const ort = require('onnxruntime-node');
  const sess = await ort.InferenceSession.create(file, { graphOptimizationLevel: 'all', intraOpNumThreads: threads, interOpNumThreads: 1, executionProviders: ['cpu'] });
  return {
    async run(ids) {
      const big = (arr) => new ort.Tensor('int64', BigInt64Array.from(arr.map(BigInt)), [1, arr.length]);
      const feeds = { input_ids: big(ids), attention_mask: big(ids.map(() => 1)) };
      const out = await sess.run(feeds);
      const hid = out[sess.outputNames[0]];
      return { data: hid.data, dims: hid.dims };
    },
    async release() {
      try { await sess.release(); } catch (e) { /* 이미 닫힘 */ }
    },
  };
}

// 글 → 특징값: 낱말 조각 값 평균 → 768→512 → -127~127 정수 (사진 특징값과 같은 모양)
function createTextEncoder({ base, loadSession = ortTextSession, threads = THREADS, idleMs = IDLE_MS }) {
  let state = null; // { session, tokenize, dense }
  let opening = null;
  let timer = null;
  let queue = Promise.resolve();

  async function open() {
    if (state) return state;
    if (!opening) {
      opening = (async () => {
        if (!textModelReady(base)) throw new Error('글 모델이 없어요');
        const tokenize = createTokenizer(fs.readFileSync(filePath(base, 'vocab'), 'utf8'));
        const dense = parseDense(fs.readFileSync(filePath(base, 'dense')));
        const session = await loadSession(filePath(base, 'onnx'), threads);
        state = { session, tokenize, dense };
        return state;
      })();
      opening.catch(() => {}).then(() => { opening = null; });
    }
    return opening;
  }

  async function release() {
    if (timer) clearTimeout(timer);
    timer = null;
    const s = state;
    state = null;
    if (s) await s.session.release();
  }

  function touch() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { release().catch(() => {}); }, idleMs);
    if (timer.unref) timer.unref();
  }

  async function embedNow(text) {
    // 실행하는 동안에는 쉬는 시간 닫기를 멈춰요 (돌고 있는 세션을 닫으면 오류가 나거나 앱이 꺼질 수 있어요). 끝나면 다시 셈
    if (timer) clearTimeout(timer);
    timer = null;
    try {
      return await embedOnce(text);
    } finally {
      touch();
    }
  }

  async function embedOnce(text) {
    const s = await open();
    const { ids, known, unknown } = s.tokenize(text);
    if (!known) {
      return { vec: null, unknown };
    }
    const { data, dims } = await s.session.run(ids);
    const T = dims[1];
    const H = dims[2];
    if (H !== s.dense.cols) throw new Error('글 모델 모양이 달라요');
    const mean = new Float32Array(H);
    for (let t = 0; t < T; t++) for (let h = 0; h < H; h++) mean[h] += data[t * H + h] / T;
    const v = new Float32Array(s.dense.rows);
    for (let o = 0; o < s.dense.rows; o++) {
      let sum = 0;
      const row = o * H;
      for (let i = 0; i < H; i++) sum += s.dense.w[row + i] * mean[i];
      v[o] = sum;
    }
    return { vec: toInt8(v), unknown };
  }

  // 한 번에 하나씩 (빠르게 여러 번 쳐도 차례로)
  function embed(text) {
    const p = queue.then(() => embedNow(text));
    queue = p.catch(() => {});
    return p;
  }

  return { embed, release };
}

// 검색어 특징값과 사진 특징값을 비교해, min 이상이면서 1등 점수에서 gap 안쪽인 사진만 점수 순으로 (최대 max 장)
// 맞는 사진이 없으면 빈 배열 (억지로 채우지 않아요)
function rankByText(qvec, rows, { min = DEFAULT_MIN, gap = DEFAULT_GAP, max = DEFAULT_MAX } = {}) {
  const scored = [];
  for (const r of rows) {
    const s = cosine(qvec, r.vec);
    if (s != null) scored.push({ id: r.id, s });
  }
  if (!scored.length) return [];
  scored.sort((a, b) => b.s - a.s);
  const cut = Math.max(min, scored[0].s - gap);
  const out = [];
  for (const x of scored) {
    if (x.s < cut || out.length >= max) break;
    out.push(x.id);
  }
  return out;
}

module.exports = { TEXT_MODEL, textModelReady, downloadTextModel, verifyTextModel, createTokenizer, parseDense, createTextEncoder, rankByText };
