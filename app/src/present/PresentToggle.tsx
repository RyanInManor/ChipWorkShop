/**
 * 演示模式的开关控件。主会话把它放进设置弹层（SettingsPopover）；
 * 面板（Panel.tsx）里也有一份，同一个状态。照设置弹层现有控件的写法用 <button>
 * （不用 label.radio——冒烟剧本按「设置里第 2 个 label.radio」找主题项，不能占那个位置）。
 */
import { togglePresent, usePresentOn } from './present';
import './present.css';

export function PresentToggle() {
  const on = usePresentOn();
  return (
    <button
      type="button"
      className={`pop-item pm-toggle${on ? ' on' : ''}`}
      aria-pressed={on}
      title={on ? '关掉演示模式，字号和鼠标显示都恢复原样' : '开演示模式'}
      onClick={togglePresent}
    >
      <span className={`pm-toggle-state${on ? ' on' : ''}`} aria-hidden="true">
        {on ? '开' : '关'}
      </span>
      <span className="pm-toggle-text">
        <b>演示模式</b>
        <span>投屏上课用：字变大、鼠标和按键看得清。开着时右下角有「退出演示」按钮</span>
      </span>
    </button>
  );
}
