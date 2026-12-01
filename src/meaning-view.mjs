// 파일 위치: src/meaning-view.mjs
// 역할: "뜻으로 찾기"(⑤) 화면 글을 만드는 순수 함수 모음 (점검 스크립트가 node 로 바로 불러 써요)
//   ai = gallery:ai-state 값 { model, bytes, total, done, embedding, waiting, error, text: { model, bytes, got, error } }
//   m  = gallery:meaning-state 값 { ready, hits, unknown, error }

const mb = (n) => Math.round(Number(n || 0) / 1e6).toLocaleString('ko-KR');
const count = (n) => Number(n || 0).toLocaleString('ko-KR');

// 아직 받아야 하는 모델 크기 (이미지 모델 + 글 모델 중 없는 것만)
export function meaningNeedBytes(ai) {
  if (!ai) return 0;
  const text = ai.text || {};
  return (ai.model === 'ready' ? 0 : Number(ai.bytes || 0)) + (text.model === 'ready' ? 0 : Number(text.bytes || 0));
}

export function meaningModelsReady(ai) {
  return !!(ai && ai.model === 'ready' && ai.text && ai.text.model === 'ready');
}

// 뜻으로 찾기 안내 줄 → { text, sub, button } (button 이 있으면 누르면 확인 창). 보여 줄 게 없으면 text ''
export function meaningLine(ai, m) {
  if (!ai) return { text: '', sub: '', button: '' };
  const text = ai.text || {};
  if (ai.model === 'downloading' || text.model === 'downloading') {
    const got = ai.model === 'downloading' ? `이미지 모델 ${mb(ai.got)} / ${mb(ai.bytes)}MB` : `글 모델 ${mb(text.got)} / ${mb(text.bytes)}MB`;
    return { text: `뜻으로 찾기 모델 받는 중: ${got}`, sub: '', button: '' };
  }
  if (!meaningModelsReady(ai)) {
    const need = mb(meaningNeedBytes(ai));
    const err = text.error || ai.error;
    const head = '뜻으로 찾으려면 AI 모델을 한 번 받아야 해요.';
    return {
      text: err ? `${err} ${head}` : head,
      sub: '"바닷가 노을", "생일 케이크"처럼 낱말로 사진 내용을 찾아요. 사진과 검색어는 보내지 않아요.',
      button: `AI 모델 ${need}MB 받기`,
    };
  }
  if (m && m.error) return { text: m.error, sub: '', button: '' };
  if (text.error) return { text: text.error, sub: '', button: '' };
  const parts = [];
  if (m && m.ready) parts.push(`비슷한 뜻의 사진 ${count(m.hits)}장`);
  if (m && m.unknown && m.unknown.length) parts.push(`모르는 낱말 "${m.unknown.join('", "')}"은 빼고 찾았어요`);
  let sub = '';
  if (ai.total && ai.done < ai.total) {
    sub = ai.waiting
      ? `분석된 사진 ${count(ai.done)} / ${count(ai.total)}장에서만 찾아요. 가져오기가 끝나면 이어서 분석해요.`
      : `분석된 사진 ${count(ai.done)} / ${count(ai.total)}장에서만 찾아요. 분석이 끝나면 결과가 늘어날 수 있어요.`;
  }
  if (!parts.length && !sub) return { text: '', sub: '', button: '' };
  return { text: parts.join('. ') || '뜻으로 찾는 중', sub, button: '' };
}

// 모델 받기 확인 창 글 (어디서 · 얼마나 · 무엇을 보내지 않는지)
export function meaningConfirmLines(ai) {
  const lines = [];
  const text = (ai && ai.text) || {};
  if (ai && ai.model !== 'ready') lines.push(`huggingface.co 에서 CLIP 이미지 모델 파일(${mb(ai.bytes)}MB, MIT 라이선스)을 받아요. "비슷한 사진"도 이 모델을 같이 써요.`);
  if (text.model !== 'ready') lines.push(`huggingface.co 에서 다국어 CLIP 글 모델 파일 3개(${mb(text.bytes)}MB, Apache-2.0 라이선스)를 받아요.`);
  lines.push('받은 파일은 이 PC 의 설정 폴더(models)에 두고, 원래 파일과 같은지 확인한 뒤에 써요.');
  lines.push('사진, 검색어, 파일 이름, 폴더 경로는 보내지 않아요. 받은 뒤에는 인터넷 없이 이 PC 안에서만 찾아요.');
  if (ai && ai.model !== 'ready') lines.push('사진 분석은 처음 한 번 뒤에서 해요 (5.5만 장이면 약 1시간, 가져오기 중에는 쉬어요). 분석된 사진부터 찾을 수 있어요.');
  return lines;
}

export function meaningConfirmLabel(ai) {
  return `${mb(meaningNeedBytes(ai))}MB 받기`;
}

// 뜻으로 찾기 결과가 없을 때 빈 화면 글
export function meaningEmptyText(ai, m) {
  if (!meaningModelsReady(ai)) return '뜻으로 찾으려면 위 안내 줄에서 AI 모델을 받아 주세요.';
  if (m && m.error) return m.error;
  if (m && m.unknown && m.unknown.length && !m.hits) return `"${m.unknown.join('", "')}"은 모르는 낱말이에요. 다른 낱말로 찾아 보세요 (예: 노을, 바닷가, 음식).`;
  if (ai && ai.total && !ai.done) return '사진을 아직 분석하는 중이에요. 분석된 사진부터 찾을 수 있어요.';
  return '비슷한 뜻의 사진이 없어요. 다른 낱말로 찾아 보세요.';
}
