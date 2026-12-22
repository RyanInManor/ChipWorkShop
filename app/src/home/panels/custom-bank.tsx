/**
 * 老师工具三：老师自己的题库和例程（编号 custom-bank）。
 *
 * 这个登记文件开机就加载（panels.ts 的 import.meta.glob eager），所以插座也接在这里：
 * - setExtraQuestionsProvider：老师的题「每次现问」（读本机存储），导入新题库后每日一题立刻跟上；
 * - setExtraExamples：开机把老师导入的例程交给主界面；之后老师导入 / 改 / 删，面板里会再 set 一次。
 * 这样每日一题、主界面的例程卡片、全局搜索不用改一行就有老师的内容。
 *
 * 注意：这里只 import teacherkit/store（轻）；openCustomExample 在 teacherkit/index 里，
 * 它会拖进 actions（确认对话框、换工程那一套），只让懒加载的面板和打开例程的地方带上它。
 */
import { setExtraExamples, setExtraQuestionsProvider } from '../shared';
import { loadBank, loadCustomExamples } from '../../teacherkit/store';
import type { QuizQuestion } from '../../daily/quiz';
import type { HomePanelDef } from '../panels';

// 老师的题：tags 放宽成任意文字（见 teacherkit/store.ts 开头的说明），交给插座时按 QuizQuestion 用是安全的
setExtraQuestionsProvider(() => loadBank().questions as QuizQuestion[]);

// 老师的例程：开机读一次本机存储；之后面板每次改动都会重新 set
setExtraExamples(loadCustomExamples());

/** 卡片图标：一沓卡片/一本书，里面带几行「题」 */
function Icon() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3.5 4.5h5a1.5 1.5 0 0 1 1.5 1.5v9.5a1.5 1.5 0 0 0-1.5-1.5h-5z" />
      <path d="M16.5 4.5h-5A1.5 1.5 0 0 0 10 6v9.5a1.5 1.5 0 0 1 1.5-1.5h5z" />
      <path d="M5.8 7.3h2.7M5.8 9.6h2.7M11.5 7.3h2.7M11.5 9.6h2.7" />
    </svg>
  );
}

const def: HomePanelDef = {
  id: 'custom-bank',
  title: '题库例程',
  desc: '导入老师出的题目和例程，全班一套。老师也能在这里做一套发下去',
  group: 'teacher',
  order: 30,
  size: 'lg',
  icon: Icon,
  load: () => import('../../teacherkit/CustomBankPanel'),
};

export default def;
