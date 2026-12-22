/**
 * 例程条目的搜索关键词：拼音首字母、英文名、俗称（「流水灯」→ lsd / led / 跑马灯）。
 * 纯数据，不依赖界面，node 测试里也跑（app/tests/global-search.test.ts）。
 * 老师导入的例程不在这份名单里：从名字里提取英文字母段（比如「LED 心形灯」→ led）当关键词，
 * 名字和说明本身在搜索时本来就参与匹配，中文照搜。
 */
import type { Example } from '../examples/types';

/** 内置例程的补充关键词（键 = 例程 id；名字和说明不用重复写，它们本来就参与匹配） */
export const EXAMPLE_KEYWORDS: Record<string, string[]> = {
  'flow-led': ['lsd', 'led', 'paomadeng', '跑马灯', '流水'],
  'key-led': ['anjian', 'aj', 'key', '按键', '开关'],
  'timer-blink': ['dsq', 'timer', 't0', 'dingshi', '定时', '中断', '闪灯', 'shandeng'],
  'ext-int': ['int0', 'zd', 'wbzd', 'zhongduan', '中断', '外部', '翻转'],
  uart: ['ck', 'chuan', 'uart', 'serial', '串口', '对话', '9600', 'txd', 'rxd'],
  buzzer: ['fmz', 'fengming', 'beep', '蜂鸣', '响', '声音', '滴'],
  servo: ['duoji', 'sj', 'servo', 'pwm', '舵机'],
  stepper: ['bjdj', 'bujin', 'stepper', 'motor', '步进', '电机'],
  'seg4-count': ['smg', 'shuma', 'seg', 'saomiao', '数码管', '扫描', '动态'],
  lcd1602: ['lcd', 'yejing', '液晶', '1602'],
  matrix595: ['dz', 'dianzhen', '595', '74hc595', '点阵', 'led'],
  keypad: ['jzjp', 'jianpan', 'keypad', 'matrix', '矩阵', '键盘'],
  dotmatrix: ['dz', 'dianzhen', 'banzai', 'dotmatrix', '板载', '直驱'],
  dcmotor: ['zldj', 'dianji', 'motor', 'pwm', '直流', '电机', '调速'],
  'dip-flow': ['bm', 'boma', 'dip', '拨码', '开关', '花样'],
  'seg1-static': ['smg', 'shuma', 'seg', '数码管', '静态', '一位', 'jingtai', 'static'],
  'timer-poll': ['dsq', 'timer', 't0', 'dingshi', '定时', '查询', '闪灯', 'chaxun', 'poll'],
  'key-debounce': ['anjian', 'key', '按键', '消抖', '去抖', 'xiaodou', 'debounce', '翻转'],
  'synth-delay-blink': ['yanshi', 'delay', '延时', '闪烁', '闪灯', '不用定时器'],
  'synth-pulse-count': ['maichong', 'pulse', '脉冲', '计数', 'jishu', '外中断', 'int0', '二进制'],
  'synth-timer2-flow': ['dsq', 'timer', 't1', 'dingshi', '定时器', '方式2', '自动重装', '流水', 'lsd', 'led'],
  'synth-stopwatch': ['miaobiao', 'stopwatch', '秒表', '计时', 'jishi', '数码管', 'smg', '定时器'],
  'synth-clock': ['dianzizhong', 'clock', '时钟', '电子钟', '走时', '数码管', 'smg', '定时器'],
  'synth-dot-scroll': ['dianzhen', '点阵', '滚动', 'gundong', 'scroll', '跑马', '箭头'],
  'watchdog': ['wdt', 'kanmen', '看门狗', '喂狗', 'weigou', '溢出', '复位'],
  'key-state-toggle': ['anjian', 'key', '按键', '状态', '翻转', 'zhuangtai', 'toggle'],
  'key-two-flow': ['anjian', 'key', '按键', '流水', 'lsd', 'led', '调速', '启停', '快慢'],
  'keypad-calc': ['jsq', 'jisuanqi', 'calculator', '计算器', '矩阵', '键盘', 'jzjp', '数码管'],
  'buzzer-song': ['fmz', 'fengming', 'beep', '蜂鸣', '音乐', 'yinyue', '小星星', '唱歌', '歌曲'],
  'synth-piano': ['dzq', 'dianziqin', 'piano', '电子琴', '蜂鸣', '按键', '音调', '音阶'],
  'ds1302-clock-read': ['ds1302', 'rtc', 'dianzi', '时钟', '电子钟', '走时', 'lcd', '1602', '液晶'],
  'ds1302-clock-adjust': ['ds1302', 'rtc', '时钟', '电子钟', '调时', '可调', '按键', 'lcd', '1602', '液晶'],
  'ds18b20-temp': ['ds18b20', 'wendu', 'temp', '温度', '测温', '采集', '单总线', '1wire', 'onewire', 'lcd', '1602', '液晶'],
  'ds18b20-alarm': ['ds18b20', 'wendu', 'temp', '温度', '报警', 'baojing', '声光', '蜂鸣', '单总线', '1wire', 'lcd', '1602'],
  'at24c02-rw': ['at24c02', '24c02', 'eeprom', 'i2c', 'iic', '存储', '读写', '计数', '开机', '掉电', '保存'],
  'at24c02-limit': ['at24c02', '24c02', 'eeprom', 'i2c', 'iic', '存储', '设定', '阈值', '报警', '掉电', '保存'],
  'pcf8591-ad': ['pcf8591', '8591', 'ad', 'adc', '模数', '采集', 'i2c', 'iic', '电位器', '热敏', '光敏', '模拟'],
  'pcf8591-da': ['pcf8591', '8591', 'da', 'dac', '数模', 'i2c', 'iic', '呼吸灯', 'huxideng', 'led', '模拟'],
  'ir-decode': ['hongwai', 'ir', 'infrared', '红外', '遥控', 'yaokong', '解码', 'nec', 'hs0038', '接收'],
  // 0.4.5 新加的例程（2026-12-20）
  'p0-respack-led': ['pz', 'paizu', 'respack', '排阻', '上拉', 'p0', '开漏', '点灯', '拉高', '电阻排'],
  'crystal-minsys': ['jz', 'jingzhen', 'crystal', 'xtal', '晶振', '最小系统', '时钟', '石英', '流水灯', '11.0592'],
  'cap-decouple-leds': ['dr', 'dianrong', 'cap', 'capacitor', '电容', '去耦', '滤波', '104', '电解', '瓷片', '耦合', '流水灯'],
  'rgb-led-cycle': ['rgb', 'rgbled', 'led', 'qc', '七彩', '变色', '混色', '全彩', '三色灯', '红绿蓝', '共阳', '共阴', '低电平点亮', '调色'],
  'relay-button': ['jdq', 'jidianqi', 'relay', '继电器', '线圈', '常开', '常闭', '吸合', 'no', 'nc', 'com', '三极管', 'npn', 's8050', '驱动'],
  'hc138-chase': ['74hc138', 'hc138', '138', 'ymq', '译码', '译码器', '3-8', '38', '流水灯', 'weixuan', '位选', '使能', '灯'],
  'uln2003-driver': ['uln2003', 'uln', '2003', 'dl', '达林顿', 'darlington', '驱动', '驱动阵列', '驱动芯片', '电流放大', '集电极开路', '开集电极', '电机', '灯', '低电平亮'],
  'hcsr04-lcd': ['hcsr04', 'hc-sr04', 'sr04', 'csb', 'jc', '超声波', '测距', '距离', 'sonar', 'echo', 'trig', '回声', '1602', 'lcd', '液晶', '定时器'],
  'adc0832-pot': ['adc0832', '0832', 'adc', 'ad', 'a/d', '模数', '模数转换', 'ad转换', 'mn', '转换', '串行', '电位器', '采集', '读电压', '1602', 'lcd', '液晶'],
};

/** 例程条目用的关键词：名单里的照抄；不在名单的（老师导入的）从名字里取英文字母段 */
export function exampleKeywords(ex: Pick<Example, 'id' | 'name'>): string[] {
  const listed = EXAMPLE_KEYWORDS[ex.id];
  if (listed) return listed;
  const fromName = ex.name.toLowerCase().match(/[a-z][a-z0-9-]{1,}/g) ?? [];
  return [...new Set(fromName)];
}
