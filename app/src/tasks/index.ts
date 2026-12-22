/**
 * 作业（界面上叫「作业」，代码里还叫课堂任务卡 / 任务卡）对外的出口。主会话要用的是这几样：
 *  - <TaskBar />：学生打开老师发的作业后挂进工作台（没打开作业时它返回 null，一直挂着也没关系）
 *  - isTaskFile(name)：文件名以 .sncctask.json 结尾就是老师发的作业——「拖文件进窗口」先问它，
 *    是就交给 openTaskFile(file)，别再当工程文件导入（.sncc.json 结尾的实验文件不受影响）
 *  - openTaskFile(file)：校验并打开作业，**换了新作业就直接开工**（载入基础实验进工作台、收起面板）；
 *    成功回 null，失败回一句能直接给学生看的人话
 *  - openClassTask(tab?)：弹出本面板并切页签（'do' 做作业 / 'make' 发作业）
 *  - getTask() / useTask()：现在做着的作业（没打开是 null）
 */
export { TaskBar } from './TaskBar';
export { openClassTask, openTaskFile, startTaskWork } from './actions';
export { getTask, useTask } from './store';
export { isTaskFile, parseTaskCard, dueStatus, dueText, type TaskFile } from './types';
