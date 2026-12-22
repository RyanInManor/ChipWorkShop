/**
 * 演示模式的设置面板（主界面「老师工具」卡片点进来的那个，md 大小）。
 * 真正的浮层 <PresentOverlay /> 由主会话挂在 App 最外层；这里放开关和用法说明。
 */
import type { HomePanelProps } from '../home/panels';
import { PresentToggle } from './PresentToggle';
import './present.css';

export default function PresentPanel({ onClose }: HomePanelProps) {
  return (
    <div className="pm-panel">
      <p className="pm-panel-lead">
        给老师投屏上课用的。开了以后：鼠标带着一个大圆环，点一下有波纹；按的键在屏幕下方用大字显示；
        代码字号调到最大的一档；画布上指到的元件描边加粗、选中框更醒目。关掉以后全部恢复原样。
      </p>
      <div className="pm-panel-switch">
        <PresentToggle />
      </div>
      <ul className="pm-panel-list">
        <li>开着以后屏幕右下角有一颗「退出演示」按钮，点它就全部恢复原样</li>
        <li>这个设置记在这台电脑上，下次打开芯工坊还认</li>
        <li>学生看到的圆环、按键和你操作的是同一件事，照着做就行</li>
      </ul>
      <div className="pm-panel-foot">
        <button type="button" className="btn primary sm" onClick={onClose}>
          完成
        </button>
      </div>
    </div>
  );
}
