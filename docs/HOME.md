# 主界面插座（所有做「主界面功能」的人先读这篇）

> 2026-12-17 起。主界面要跟着今天的风景走、功能以趣味为主（再加老师会喜欢的）、长时间不动自动进全屏风景。
> 功能很多、同时开工，所以定好插座：**每个功能只写自己那个文件夹，往插座上「插」一下就出现在主界面上**，谁也不用改共享文件、不用等别人。

## 1. 一个功能 = 一张主界面卡片 + 一个面板

- 面板本体放你自己的目录 `app/src/<你的目录>/…`，默认导出一个 React 组件，收 `{ onClose }`（类型 `HomePanelProps`，来自 `app/src/home/panels.ts`）。
- 登记：新建 `app/src/home/panels/<编号>.tsx`（**一个功能一个文件，文件名 = 编号**），默认导出一个 `HomePanelDef`。模板：`app/src/home/panels/_example.tsx.txt`。字段：

| 字段 | 说明 |
| --- | --- |
| `id` | 小写字母数字横线，全软件唯一（= 文件名），也是记学习事件、存档用的名字 |
| `title` / `desc` | 卡片上的名字（2~6 个字）和一句话说明 |
| `group` | `fun` 趣味区 / `study` 学习区 / `teacher` 老师工具 / `tool` 小工具 |
| `order` | 同组里排第几，小的在前 |
| `size` | `md` 约 720×520 / `lg` 约 1040×680（默认）/ `xl` 近全屏 |
| `icon` | 16~24px 线性图标组件（描边 1.6、圆头，不用 emoji） |
| `badge?` | `() => string | null`，卡片右上角的小角标（「3 级」「连对 5 天」） |
| `dockHidden?` | 设 `true`：入口在别处（比如启动页左上角的版本链接），主界面功能条就不摆它的卡片；全局搜索照收 |
| ~~`hotkey?`~~ | **已停用，别再加**（2026-12-17 定：界面不设全局快捷键，电路图的快捷除外）；写了也不会生效，`app/tests/no-global-shortcuts.test.ts` 会拦 |
| `load` | **必须** `() => import('../<你的目录>/<面板>')` 懒加载 |

- 面板外面那层（玻璃大窗、标题栏、关闭 ×、Esc 关、点窗外不关、懒加载、出错只坏自己那一格）全由 `app/src/home/HomePanelHost.tsx` 管，你只管面板里面的内容。
- 你的面板要有「返回 / 完成」就调 `onClose()`。

## 2. 学习事件（`app/src/home/learnEvents.ts`）

学生做过的「算数的事」都记到这一份里；芯片养成、成就、学情报告都只读它。**你的功能里发生了这些事就记一笔**：

```ts
import { recordLearn } from '../home/learnEvents';
recordLearn({ t: 'game', id: 'draw-guess', result: 'win', score: 120 }); // 小游戏玩完一局：win / lose / done(不分输赢)
recordLearn({ t: 'task', id: '<任务卡编号>', name: '<任务名>', phase: 'submit' }); // 任务卡：open 打开了 / submit 交了作业
```

别的类型（`quiz` / `build` / `run` / `flash` / `example-open` / `app-open`）由维护者在原有流程里记，你不用管。
`learnStats()` 给各项数字（答对几题、连对几天、跑过哪些例程、烧过几次、每个小游戏玩了几局…）；`subscribeLearn(cb)` 每记一笔叫你一次。
记录在本机存储 `sncc.learnlog.v1`，最多 3000 条。

## 3. 跟着风景走（`app/src/home/palette.ts`）

今天的风景照片取 5 个主色，写在 `<html>` 上：`--scene-1` … `--scene-5`（按面积从大到小）、`--scene-bright`（0 暗 ~ 1 亮）、`--scene-accent`（校正过亮度的强调色）、`--scene-vivid`（图里最显眼的那个艳色——雪原里的绿皮火车；图里没有就空着，用的时候写 `var(--scene-vivid, var(--accent))`）。
组件里要现成对象：`const p = useScenePalette()`（没算出来是 null；`p.colors` / `p.brightness` / `p.accent` / `p.vivid`）；要把色加透明度：`withAlpha(p.colors[0], 0.25)`。
**样式里用到 `--scene-*` 的地方都要给兜底色**：`var(--scene-1, #2f6b5a)`。

## 4. 几家共用的登记处（`app/src/home/shared.ts`）

| 你要做的 | 调哪个 |
| --- | --- |
| 一局游戏 / 一次烧录进行中，**待机风景先别进来** | 开局 `holdIdle('<你的编号>')`，结束（含关闭面板）`releaseIdle('<你的编号>')` |
| 你的东西要能被全局搜索搜到 | 往 `app/src/home/searchSources/` 放 `<编号>.ts`，默认导出 `() => SearchEntry[] \| Promise<SearchEntry[]>`（见 `app/src/home/search.ts`） |
| 老师导入的例程 | 你导入成功后 `setExtraExamples(list)`；主界面用 `useAllExamples(EXAMPLES)` 读 |
| 老师导入的题库 | 在你的面板登记文件里（它是一开机就加载的）调 `setExtraQuestionsProvider(() => 你的题目)`；每日一题从 `allQuestions(QUIZ)` 取 |

## 5. 主界面的几套样子（`app/src/launch/variants/`）

`Launch<名字>.tsx` 一个文件一套，都收 `LaunchPageProps`（见 `app/src/launch/LaunchPage.tsx`：`scenery / color / onEnter / projectName / lastEditedAt / onResume / onOpenExample / daily / windowButtons`）。
预览某一套：网址 `?launch=<小写名字>`。没指定就是原来的启动页（`LaunchPage.tsx`，定稿前别改它）。
音乐播放器 `<PlayerDock variant="launch" />`（`app/src/player`）是固定在右下角的，每套主界面都要自己渲染它、并给它留出右下角。

### A+：原来的启动页「继续优化」

骨架 `LaunchAPlus.tsx` + `LaunchAPlus.css`：和原来的 A 一模一样，只多了五个插槽。一块优化一个文件，放进去就生效：

- `app/src/launch/aplus/pieces/<编号>.tsx`，默认导出 `{ id, slot, order?, Component }`（`Component` 收 `LaunchPageProps`）；样式写同目录的 `<编号>.css`，自己 `import`。模板：`pieces/_example.tsx.txt`。
- 插槽：`layer`（整屏一层，压在风景和暗纱上、所有文字和面板下）/ `hero`（顶栏下、标题区上的那块空风景）/ `brand`（左上角顶栏里、品牌字下面的一小块：版本链接）/ `right`（右侧竖条：顶栏下、播放器上）/ `foot`（底部今日速览和播放器之间，窄于 2100px 时自动不摆）。位置和层级只在 `LaunchAPlus.css` 里改。
- 插槽盒子不接鼠标；块里要接鼠标的元素自己写 `pointer-events: auto`。一块出错只少这一块。
- 预览：`?launch=aplus&aplus=<编号>,<编号>`（不写 = 全开；`none` = 只有原来的 A）。

## 6. 自己怎么验（无头，不开窗口）

服务起来以后，用无头浏览器打开 `http://127.0.0.1:<服务口>/?fspreview` 截图核对。

- **打开你的面板**：网址带 `?panel=<编号>`，页面一打开就把它弹出来（不用等主界面的卡片接好）：`http://127.0.0.1:<服务口>/?fspreview&panel=draw-guess`。面板里的选择器你自己起名、带上面板编号的前缀（比如 `.dg-…`），检查脚本就按它们找。
- 主尺寸是 **2560×1440**，按它设计；1920×1080 和 1100×700（小窗口）也不能坏。

## 7. 文件格式（几家要互通的，定死）

### 老师发的作业 `.sncctask.json`（文件里的 kind 还叫 sncc-task）

```json
{ "kind": "sncc-task", "version": 1, "id": "t-20261217-01", "title": "把流水灯改成呼吸灯", "teacher": "王老师",
  "createdAt": 1766000000000, "dueAt": 1766400000000,
  "goal": "一句话：要做成什么样（可以是空串）", "steps": ["步骤一", "步骤二"], "tips": "提示（可空）",
  "base": { "type": "example", "id": "led-blink" },          // 或 { "type": "project", "project": { …和 .sncc.json 里的 project 一样… } }
  "requirements": [{ "text": "必须用定时器", "doneHint": "代码里有 TMOD / TH0" }] }
```

12-18 起「一键发作业」只填两样：`title`（默认 = 当时工作台里的实验名）和 `goal`（一句话，可不填）；`steps` / `requirements` 是空数组、`base` 是 `{ type: "project" }`。
读的一方要把 `goal` 是空串当成「没有目标」（界面上不显示目标那一行），别报错。

### 学生交的作业 `.sncchomework.json`

```json
{ "kind": "sncc-homework", "version": 1, "sid": "3f9c…（24 位十六进制，12-18 起带上，可省略）",
  "taskId": "t-20261217-01", "taskTitle": "…", "student": "张三", "className": "单片机 1 班",
  "submittedAt": 1766100000000, "project": { …和 .sncc.json 里的 project 一样（name / source / circuit / model…）… },
  "note": "学生想说的话（可空）", "summary": { "quizOk": 3, "quizDone": 5, "flashCount": 1, "runCount": 7, "examplesRun": ["led-blink"] },
  "quizDetail": [{ "id": "q12", "ok": true, "at": 1766000000000 }] }
```

`sid` 是提交编号：学生第一次交这份作业时生成、记在他自己电脑上（`sncc.submission.v1`），重交时带着同一个。
它只是个随机串，不含个人信息；老师收作业的一侧不用管它。

### 两种文件存在哪里（12-18 起）

默认由本机服务直接写进 **U 盘或桌面上的「芯工坊作业」文件夹**（接口 `/api/handout/targets|save|list|reveal`，实现在 `service/src/handout.ts`），
不再掉进浏览器的「下载」；本机服务连不上（只开了网页 / 旧版服务）时界面自动退回浏览器下载。

- 界面只说「存到 U 盘还是桌面」，**不传路径**；文件夹、文件名都由服务拼（文件名清洗、非法字符换 `_`）。
- 老师的作业：`作业名.sncctask.json`；重名但内容不同不覆盖，另存成 `作业名 (2).sncctask.json`。
- 学生的作业：`班级_姓名_作业名.sncchomework.json`（班级没填就是 `姓名_作业名`）；同一个学生重交（`sid` 相同）替换旧的一份，
  同名但不是同一个人（`sid` 不同 / 没带 `sid`）另存成「… (2)」，谁也不覆盖谁。
- U 盘只认 Windows 报的「可移动磁盘」（U 盘模式下就是软件自己所在的那个盘），固定硬盘一律不碰。
- 「桌面」可以用环境变量 `SNCC_HANDOUT_DESKTOP` 换到别的文件夹——只给开发实例和界面冒烟用，自动化测试永远别真往桌面写、也别去点「打开文件夹」（那会真的弹一个资源管理器窗口）。

### 题库 `.snccbank.json`

`{ "kind": "sncc-bank", "version": 1, "title": "王老师的题库", "questions": [ …和 app/src/daily/quiz.ts 里 QUIZ 的每一项格式一样：id / stem / options[4] / answer / explain / difficulty / tags … ] }`

所有文件都是 UTF-8 的 JSON，导入时要校验（缺字段、格式不对要说人话）。

## 8. 文案和内容红线

- 简体中文、对中职学生说话、语气平实；不出现 OP / 管理员 / 权限；不用 emoji 当图标。
- **断网必须完整可用**：不引用任何网络资源（图、字体、接口），不调用收费服务。
- **版权**：曲子只用传统民歌 / 已进入公有领域的（小星星、欢乐颂、两只老虎、茉莉花…），不用流行歌；图全自己用 SVG / CSS 画；哲理写原创大白话，不署名人名言。
- **内容要对**：引脚图、寄存器、接线、计算公式必须和本工程引擎（packages/circuit、packages/mcs51）对得上，报告里写清你拿什么核对的；查不到就写「没查到」。
