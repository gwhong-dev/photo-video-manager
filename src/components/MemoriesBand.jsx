// 파일 위치: src/components/MemoriesBand.jsx
// 역할: 갤러리 맨 위 "몇 년 전 오늘" 띠. 해마다 한 덩어리(글자 + 썸네일 몇 장)이고, 누르면 갤러리가 그 날짜로 가요
//   - 어느 날을 보여 줄지는 memories.mjs 가 정해요. 해당하는 날이 없으면 아무것도 안 그려요
//   - 거르지 않은 갤러리에서만 App 이 그려요 (그래서 view.days 가 전체 사진의 날짜 목록이에요)
//   - "오늘은 그만 보기"는 그날만 숨겨요 (localStorage)

import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { hideToday, isHiddenToday, memoryLabel, pickMemories, todayString } from '../memories.mjs';

const THUMBS = 6; // 한 해에 보여 줄 썸네일 수
const CLOCK_MS = 60 * 1000; // 켜 둔 채 날짜가 넘어가면 따라가요

function storage() {
  try {
    return window.localStorage;
  } catch (e) {
    return null;
  }
}

function useToday() {
  const [today, setToday] = useState(() => todayString(new Date()));
  useEffect(() => {
    const check = () => setToday(todayString(new Date()));
    const timer = setInterval(check, CLOCK_MS);
    window.addEventListener('focus', check);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', check);
    };
  }, []);
  return today;
}

// view = { key, filter, days, gen } (DayGrid 와 같은 것), onPick(day): 덩어리를 눌렀을 때
export default function MemoriesBand({ view, onPick }) {
  const today = useToday();
  const [closedOn, setClosedOn] = useState(''); // 저장소를 못 써도 이번 화면에서는 닫히게
  const hidden = closedOn === today || isHiddenToday(storage(), today);
  const memories = hidden ? [] : pickMemories(view.days, today);
  const wanted = memories.map((m) => m.day).join(',');

  // 날마다 앞의 몇 장. 새로 받는 동안에는 옛 썸네일을 그대로 보여 줘요
  const [thumbs, setThumbs] = useState({});
  const applied = useRef({}); // day → 화면에 넣은 응답의 요청 번호 (늦게 온 옛 응답은 버려요)
  const seq = useRef(0);
  useEffect(() => {
    if (!wanted) return;
    const mine = ++seq.current;
    for (const day of wanted.split(',')) {
      api.listFiles(day, view.filter).then(
        (files) => {
          if (!Array.isArray(files) || (applied.current[day] || 0) > mine) return;
          applied.current[day] = mine;
          setThumbs((prev) => ({ ...prev, [day]: files.filter((f) => f.thumbState !== 'failed').slice(0, THUMBS) }));
        },
        () => {}, // 실패하면 글자만 보여요. 목록이 갱신되면 다시 받아요
      );
    }
  }, [wanted, view.key, view.gen]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!memories.length) return null;
  return (
    <section className="memories" aria-label="지난 해 오늘">
      <div className="memories-list">
        {memories.map((m) => (
          <button key={m.day} type="button" className="memory" title="갤러리에서 이 날짜 보기" onClick={() => onPick(m.day)}>
            <span className="memory-label">{memoryLabel(m)}</span>
            <span className="memory-thumbs">
              {(thumbs[m.day] || []).map((f) => (
                <img
                  key={`${f.id}-${f.thumbState}-${f.mtimeMs || 0}`}
                  src={`pvm://thumb/${f.id}?v=${f.mtimeMs || 0}`}
                  alt=""
                  draggable="false"
                  onError={(e) => { e.currentTarget.style.display = 'none'; }}
                />
              ))}
            </span>
          </button>
        ))}
      </div>
      <button
        type="button"
        className="memories-hide"
        onClick={() => {
          hideToday(storage(), today);
          setClosedOn(today);
        }}
      >
        오늘은 그만 보기
      </button>
    </section>
  );
}
