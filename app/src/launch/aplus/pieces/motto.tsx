/**
 * A+ 的一块：motto——「每日一句」压在 hero 风景中间的大字。
 * 摆法两种，网址 ?motto=left（靠左，和标题区同一条左轴线）/ ?motto=center（插槽正中）切换；
 * 不写或不是这两个值就用 left。句子来自 dailyPhilosophy()（app/src/philosophy，按日期每天换一句）。
 * 风景就位（.launch-bg.is-ready 出现）后淡入上浮一次；reduced-motion 不动；窗口高 <760px 不画。
 */
import { useEffect, useState, type JSX } from 'react';
import type { LaunchPageProps } from '../../LaunchPage';
import { dailyPhilosophy } from '../../../philosophy';
import type { APlusPiece } from '../index';
import './motto.css';

/** 窗口高度够不够放（1100×700 这种小窗口不画） */
function useTallEnough(): boolean {
  const [tall, setTall] = useState(() => window.matchMedia('(min-height: 760px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(min-height: 760px)');
    const onChange = (e: MediaQueryListEvent): void => setTall(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return tall;
}

/** 风景就位了吗（.launch-bg.is-ready）。轮询 100ms 一次；风景 8 秒还没就位（加载失败）就直接显示，
    免得文字一直隐形压在深色底上不出现 */
function useSceneryReady(): boolean {
  const [ready, setReady] = useState(() => !!document.querySelector('.launch-bg.is-ready'));
  useEffect(() => {
    if (ready) return undefined;
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      if (document.querySelector('.launch-bg.is-ready') || tries >= 80) {
        clearInterval(timer);
        setReady(true);
      }
    }, 100);
    return () => clearInterval(timer);
  }, [ready]);
  return ready;
}

function Motto({ scenery }: LaunchPageProps): JSX.Element | null {
  const tall = useTallEnough();
  const sceneryReady = useSceneryReady();
  // 还没取到风景就先别画（整页这时是深色底 + 中央品牌字）
  if (!scenery || !tall) return null;

  const line = dailyPhilosophy();
  const center = new URLSearchParams(location.search).get('motto') === 'center';

  return (
    <div className={`ap-motto-root${center ? ' ap-motto-center' : ''}${sceneryReady ? ' is-in' : ''}`}>
      <div className="ap-motto-kicker">
        <i className="ap-motto-rule" aria-hidden="true" />
        <span className="ap-motto-label">今日一句</span>
      </div>
      <p className="ap-motto-text">{line.text}</p>
    </div>
  );
}

const piece: APlusPiece = { id: 'motto', slot: 'hero', order: 10, Component: Motto };

export default piece;
