/**
 * 设置弹层里的一行：待机风景等多久进来（1 / 3 / 5 / 10 分钟 / 永不）。
 * 主会话把它放进设置弹层（TopBar 的 settings-pop）即可；长相照弹层里现有的控件，
 * 类名用 idle-setting 自己的前缀，不占 .radio / .switch 这些冒烟剧本在数的位置。
 */
import { useState, type JSX } from 'react';
import { idleMinutes, setIdleMinutes } from './idleLogic';
import './idle.css';

export function IdleSettingRow(): JSX.Element {
  const [minutes, setMinutes] = useState(idleMinutes);
  const change = (n: number): void => {
    setMinutes(n);
    setIdleMinutes(n);
  };
  return (
    <label className="pop-item idle-setting">
      <span className="idle-setting-text">
        <b>发呆时进全屏风景</b>
        <span>长时间不动就换成今天的风景；动一下就回来</span>
      </span>
      <select
        className="input idle-setting-select"
        value={String(minutes)}
        aria-label="等多久进待机风景"
        onChange={(e) => change(Number(e.target.value))}
      >
        <option value="1">1 分钟</option>
        <option value="3">3 分钟</option>
        <option value="5">5 分钟</option>
        <option value="10">10 分钟</option>
        <option value="0">永不</option>
      </select>
    </label>
  );
}
