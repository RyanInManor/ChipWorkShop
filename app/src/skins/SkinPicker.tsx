/**
 * 设置弹层「外观」里的皮肤选择：四张小卡片，点一下当场换（ skins/index.ts 的 setSkin）。
 * 用 <button> 不用 <label>：冒烟剧本靠「设置里第 2 个 label.radio」找「浅色清爽」，这里别去占位。
 */
import { useState } from 'react';
import './skinPicker.css';
import { SKIN_LIST, currentSkin, setSkin } from './index';
import { play } from '../sfx';

export function SkinPicker() {
  const [cur, setCur] = useState(currentSkin);
  return (
    <div className="skin-picker">
      <div className="skin-picker-cap">界面皮肤（点一下当场换）</div>
      <div className="skin-opts" role="radiogroup" aria-label="界面皮肤">
        {SKIN_LIST.map((s) => (
          <button
            key={s.id || 'default'}
            type="button"
            role="radio"
            aria-checked={cur === s.id}
            className={`skin-opt ${cur === s.id ? 'on' : ''}`}
            title={s.hint}
            onClick={() => {
              if (s.id === cur) return; // 点的就是现在这套：不用换，也不响
              setSkin(s.id);
              setCur(s.id);
              play('skin');
            }}
          >
            <i className={`skin-swatch skin-swatch-${s.id || 'default'}`} aria-hidden="true" />
            <span>{s.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
