/**
 * 电路整理（一键「帮我整理」）：体检 + 整理 + 界面流程。
 * 纯函数在 tidyReport / tidyCircuit；界面流程在 ui。
 */
export { tidyReport, scoreOf, findAlignClusters, onGrid, PART_GRID, ALIGN_TOL, SCORE_WEIGHTS, type TidyReport, type AlignCluster } from './tidyReport';
export { tidyCircuit, sameElectrics, describeChanges, type TidyResult, type TidyChanges } from './tidyCircuit';
export { runTidy, applyTidyDoc, type TidyMoveMap } from './ui';
