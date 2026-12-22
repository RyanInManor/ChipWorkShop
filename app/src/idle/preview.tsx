/**
 * 只给开发用的预览入口：主会话把 <IdleScenery /> 挂进 App 之前就能在这里截图验证。
 * 平时（地址上没有这些参数）什么都不发生、零开销。这个模块要被 import 才生效：
 * 建议主会话在入口（main.tsx 或 App.tsx）加一行 `import './idle/preview';`——不加也不影响正式功能。
 *
 *   ?idlepreview=1        把 <IdleScenery /> 挂到 body 上一个新建的 div 里（配 ?idleSec=<秒> 缩短等待）
 *   ?idleRowDemo=1        在左下角摆一个和设置弹层同款的小面板，里面放 <IdleSettingRow />（看那行设置控件的长相）
 */
import { createRoot } from 'react-dom/client';
import { IdleScenery } from './IdleScenery';
import { IdleSettingRow } from './IdleSettingRow';

export function mountIdlePreview(): void {
  if (document.getElementById('idle-preview-root')) return;
  const host = document.createElement('div');
  host.id = 'idle-preview-root';
  document.body.appendChild(host);
  createRoot(host).render(<IdleScenery />);
}

/** 设置弹层里的那行长什么样（假弹层用的是全局 .popover / .settings-pop 本来的样式） */
export function mountSettingRowPreview(): void {
  if (document.getElementById('idle-setting-demo')) return;
  const host = document.createElement('div');
  host.id = 'idle-setting-demo';
  host.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:500;width:340px;';
  const pop = document.createElement('div');
  pop.className = 'popover settings-pop';
  pop.style.cssText = 'position:static;width:100%;';
  host.appendChild(pop);
  document.body.appendChild(host);
  createRoot(pop).render(<IdleSettingRow />);
}

// 模块加载到末尾问一次地址：带了对应参数才挂
if (typeof location !== 'undefined') {
  try {
    const params = new URLSearchParams(location.search);
    if (params.get('idlepreview') === '1') mountIdlePreview();
    if (params.get('idleRowDemo') === '1') mountSettingRowPreview();
  } catch {
    // 地址解析不了就当没有这些参数
  }
}
