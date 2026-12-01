// 파일 위치: src/components/MeaningBar.jsx
// 역할: "뜻으로 찾기"(⑤) 상태와 안내 줄
//   useMeaning: AI 상태(모델 받기 · 분석 진행)와 지금 검색어의 결과 수 · 모르는 낱말을 받아 둬요
//     분석이 끝나거나 모델을 받은 뒤에는 onRefresh 로 목록을 다시 받게 해요 (main 이 분석된 장수로 결과를 다시 계산)
//   MeaningBar: 화면 맨 위 안내 줄 + 모델 받기 확인 창 (모델은 이 확인 창에서 누를 때만 받아요)

import React, { useEffect, useRef, useState } from 'react';
import { api, errorText } from '../api.js';
import { meaningConfirmLabel, meaningConfirmLines, meaningLine } from '../meaning-view.mjs';

export function useMeaning(active, query, gen, onRefresh) {
  const [ai, setAi] = useState(null);
  const [m, setM] = useState(null);
  const refreshRef = useRef(onRefresh);
  refreshRef.current = onRefresh;
  const was = useRef({ embedding: false, ready: false });
  useEffect(() => {
    if (!active) return undefined;
    let alive = true;
    const take = (s) => {
      if (!alive || !s) return;
      setAi(s);
      const ready = s.model === 'ready' && !!s.text && s.text.model === 'ready';
      // 분석이 끝났거나 모델이 막 준비됐으면 결과가 바뀌어서 목록을 다시 받아요
      if ((was.current.embedding && !s.embedding) || (!was.current.ready && ready && was.current.seen)) refreshRef.current();
      was.current = { embedding: !!s.embedding, ready, seen: true };
    };
    api.aiState().then(take).catch(() => {});
    let off = () => {};
    try { off = api.onAiProgress(take); } catch (e) { /* electron 밖 */ }
    return () => { alive = false; off(); };
  }, [active]);
  useEffect(() => {
    if (!active || !query.trim()) { setM(null); return undefined; }
    let alive = true;
    api.meaningState(query).then((r) => { if (alive) setM(r); }).catch(() => { if (alive) setM(null); });
    return () => { alive = false; };
  }, [active, query, gen]);
  return { ai, m: active ? m : null, setAi };
}

export default function MeaningBar({ ai, m, setAi, onNotice }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const line = meaningLine(ai, m);
  if (!line.text) return null;
  const download = async () => {
    setBusy(true);
    try {
      setAi(await api.aiSearchDownload());
      setAsking(false);
    } catch (e) {
      setAsking(false);
      onNotice(errorText(e));
      try { setAi(await api.aiState()); } catch (e2) { /* 그대로 */ }
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="banners meaning-bar"><div className="banner">
        <span className="banner-text">
          <strong>{line.text}</strong>
          {line.sub && <> <span className="banner-sub">{line.sub}</span></>}
        </span>
        {line.button && <button type="button" disabled={busy} onClick={() => setAsking(true)}>{line.button}</button>}
      </div></div>
      {asking && (
        <div className="dialog-backdrop">
          <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="meaning-confirm-title">
            <h2 id="meaning-confirm-title" className="dialog-title">뜻으로 찾기 모델 받기</h2>
            <div className="dialog-pick similar-confirm">
              {meaningConfirmLines(ai).map((l) => <p key={l}>{l}</p>)}
            </div>
            <div className="dialog-foot">
              <button type="button" disabled={busy} onClick={() => setAsking(false)}>그만두기</button>
              <button type="button" className="primary" disabled={busy} onClick={download}>{busy ? '받는 중' : meaningConfirmLabel(ai)}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
