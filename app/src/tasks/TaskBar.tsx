/**
 * 工作台里的「作业条」（代码里还叫任务条）：学生打开老师发的作业后，主会话把这根细条挂进工作台（app/src/tasks/index.ts 导出）。
 * 一根细条：作业名 + 截止时间 + 要求清单的勾选（点一下勾上，存 sncc.tasks.v1）+「看要求」「交作业」。
 * 没打开作业时它什么都不显示（return null），所以一直挂着也没关系。
 * 顺手帮 collectDrop 装「拖文件夹到窗口别处」的全局提示监听（watchFolderDrops）：
 * 这根条子在工作台里常驻，是装一次全局监听最稳的地方；装过就不会重复装。
 */
import { useEffect } from 'react';
import { watchFolderDrops } from '../report/collectDrop';
import { openClassTask } from './actions';
import { useChecks, useTask } from './store';
import { dueStatus, dueText } from './types';
import './tasks.css';

function CheckIcon({ on }: { on: boolean }) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {on ? <path d="M2.5 6.5l2.4 2.4 4.6-5.3" /> : null}
    </svg>
  );
}

export function TaskBar() {
  const task = useTask();
  const [checks, toggle] = useChecks(task?.id ?? '', task?.requirements.length ?? 0);
  useEffect(() => watchFolderDrops(), []);
  if (!task) return null;
  const due = dueStatus(task.dueAt, Date.now());
  const doneCount = checks.filter(Boolean).length;
  return (
    <div className="tk-bar" role="region" aria-label="作业">
      <span className="tk-bar-name">作业</span>
      <span className="tk-bar-title" title={task.title}>
        {task.title}
      </span>
      {due !== 'none' && (
        <span className={`tk-due tk-due-${due}`} title={task.dueAt !== null ? dueText(task.dueAt, Date.now()) : undefined}>
          {dueText(task.dueAt as number, Date.now())}
        </span>
      )}
      {task.requirements.length > 0 && (
        <span className="tk-bar-reqs">
          {task.requirements.map((r, i) => (
            <button
              key={i}
              type="button"
              className={`tk-req${checks[i] ? ' tk-req-done' : ''}`}
              onClick={() => toggle(i)}
              title={r.doneHint ? `算完成的提示：${r.doneHint}` : `点一下勾选：${r.text}`}
            >
              <span className="tk-req-box" aria-hidden="true">
                <CheckIcon on={checks[i]} />
              </span>
              {r.text}
            </button>
          ))}
          <span className="tk-bar-count">
            {doneCount}/{task.requirements.length}
          </span>
        </span>
      )}
      <span className="tk-bar-space" />
      <button type="button" className="btn sm tk-bar-btn" onClick={() => openClassTask('do')}>
        看要求
      </button>
      <button type="button" className="btn sm tk-bar-btn tk-bar-primary" onClick={() => openClassTask('do', true)}>
        交作业
      </button>
    </div>
  );
}
