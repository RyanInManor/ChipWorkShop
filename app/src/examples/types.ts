import type { Project } from '../store';

/** 一个内置例程：名字 + 一段说明 + 现成的工程（代码 + 电路） */
export interface Example {
  id: string;
  name: string;
  desc: string;
  /** 这个例程的关键元件不在木西教学板的基础板上：烧进真板要自己外接（界面的例程下拉框 / 烧录用它提示学生） */
  offboard?: boolean;
  /** 这个例程用到木西「应用板」（MX-MCS51-YYB，叠在基础板上）的器件：界面的例程下拉框标「（要应用板）」。它不算 offboard——元件在应用板上，不用自己外接 */
  appBoard?: boolean;
  /** 烧进真板以前，板子上要先做的一件事（拨好拨码开关、插好跳线帽这类）；不需要准备的不写 */
  boardPrep?: string;
  project: Project;
}
