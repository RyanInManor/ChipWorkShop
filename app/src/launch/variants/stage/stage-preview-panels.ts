/**
 * 预览用的假功能名单（只有网址带 ?panels=preview 时才用）：看「卡片多的时候」功能架长什么样。
 * 只活在 stage 这个目录里，别往 app/src/home/panels/ 放假文件——那份是真功能的登记处。
 * 假卡片点下去走的也是真路径（openHomePanel）：名单里没登记的面板打不开，
 * 功能架会给出「还没登记」的一句提示——正好用来验「卡片点得到」这一步。
 */
import type { ComponentType } from 'react';
import type { HomePanelDef, HomePanelProps } from '../../../home/panels';
import { IconDice, IconSeedling, IconTrophy, IconCards, IconPuzzle, IconBook, IconNotebook, IconTasks, IconReport, IconImport, IconPack, IconCalc, IconPin } from './stage-icons';

/** 假面板不做真加载：真打开走的是 openHomePanel（查真名单），假卡片点下去只会得到一句提示 */
const neverLoad = (): Promise<{ default: ComponentType<HomePanelProps> }> => Promise.resolve({ default: () => null });

export const STAGE_PREVIEW_PANELS: HomePanelDef[] = [
  { id: 'guess-part', title: '你画我猜', desc: '看电路图猜元件名，猜完讲一句元件背后的道理。', group: 'fun', order: 1, icon: IconDice, badge: () => '连对 5 张', load: neverLoad },
  { id: 'chip-grow', title: '芯片养成', desc: '答对题、跑例程都在喂同一颗芯片，它跟着你一起长大。', group: 'fun', order: 2, icon: IconSeedling, badge: () => '3 级', load: neverLoad },
  { id: 'achieve', title: '成就', desc: '第一次点亮 LED、第一次烧板子……都值得记一笔。', group: 'fun', order: 3, icon: IconTrophy, badge: () => null, load: neverLoad },
  { id: 'card-flip', title: '知识翻牌', desc: '把知识点做成一排牌，翻过来对一对记没记得住。', group: 'fun', order: 4, icon: IconCards, badge: () => null, load: neverLoad },
  { id: 'circuit-puzzle', title: '电路拼图', desc: '给一个目标现象，把元件和线摆对位置让它真的发生。', group: 'fun', order: 5, icon: IconPuzzle, badge: () => null, load: neverLoad },
  { id: 'dataview', title: '资料速查', desc: '寄存器、段码表、常用公式，不用翻书当场查。', group: 'study', order: 1, icon: IconBook, badge: () => null, load: neverLoad },
  { id: 'wrong-book', title: '错题本', desc: '答错的题自动收进来，隔几天再问你一遍。', group: 'study', order: 2, icon: IconNotebook, badge: () => '2 题', load: neverLoad },
  { id: 'task-cards', title: '任务卡', desc: '老师发的任务卡：目标、步骤、验收都在一张卡上。', group: 'study', order: 3, icon: IconTasks, badge: () => '1 张新', load: neverLoad },
  { id: 'learn-report', title: '学情报告', desc: '这段时间做了哪些题、跑了哪些例程，一页看完。', group: 'study', order: 4, icon: IconReport, badge: () => null, load: neverLoad },
  { id: 'bank-import', title: '题库导入', desc: '导入 .snccbank.json 题库文件，每日一题从里面出。', group: 'teacher', order: 1, icon: IconImport, badge: () => null, load: neverLoad },
  { id: 'example-import', title: '例程导入', desc: '把例程文件发给全班，导入后出现在主界面的例程架里。', group: 'teacher', order: 2, icon: IconImport, badge: () => null, load: neverLoad },
  { id: 'homework-pack', title: '作业打包', desc: '把学生的实验和答题记录打成一份 .sncchomework.json。', group: 'teacher', order: 3, icon: IconPack, badge: () => null, load: neverLoad },
  { id: 'calc-tool', title: '计算器', desc: '定时器初值、波特率、段码这些数，算给你看过程。', group: 'tool', order: 1, icon: IconCalc, badge: () => null, load: neverLoad },
  { id: 'pin-look', title: '引脚速查', desc: 'STC89C52RC 每个脚是干什么的，点一下就标出来。', group: 'tool', order: 2, icon: IconPin, badge: () => null, load: neverLoad },
];
