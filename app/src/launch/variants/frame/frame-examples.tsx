/**
 * frame 的例程横滑小卡：全部例程（自带的 + 老师导入的）一行小卡，横着滑，
 * 点一张 = onOpenExample(id) 直接带着电路和代码进工作台。
 */
import type { JSX } from 'react';
import { EXAMPLES } from '../../../examples';
import { useAllExamples } from '../../../home/shared';

export function FrameExamples({ onOpen }: { onOpen?: (id: string) => void }): JSX.Element {
  const examples = useAllExamples(EXAMPLES);
  return (
    <div className="fr-egs-wrap">
      <p className="fr-sec-label">例程速开 · {examples.length} 个</p>
      <div className="fr-egs" role="list" aria-label="全部例程">
        {examples.map((ex) => (
          <button
            key={ex.id}
            type="button"
            role="listitem"
            className="fr-eg"
            title={ex.desc}
            onClick={() => onOpen?.(ex.id)}
            disabled={!onOpen}
          >
            <span className="fr-eg-name">{ex.name}</span>
            <span className="fr-eg-desc">{ex.desc}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
