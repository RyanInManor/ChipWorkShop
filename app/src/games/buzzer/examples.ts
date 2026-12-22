/**
 * 例曲 8 首：全部是传统民歌 / 公有领域的旋律（HOME.md 第 8 节的版权红线），摘前两句、16 格以内。
 * 音高核对：每首都对着注释里写明的出处（网页文字谱 / 简谱图 / 公有领域 MIDI）逐音抄成 MIDI，
 * 范围都在 C4~C6 之内；出不了处的句子不收。
 */
import { newId, type Song, type SongNote } from './core';

interface ExampleSpec {
  name: string;
  bpm: number;
  notes: SongNote[];
}

const SPECS: ExampleSpec[] = [
  {
    // 一闪一闪亮晶晶：1 1 5 5 6 6 5- | 4 4 3 3 2 2 1-
    name: '小星星',
    bpm: 108,
    notes: [
      { step: 0, midi: 60, len: 1 },
      { step: 1, midi: 60, len: 1 },
      { step: 2, midi: 67, len: 1 },
      { step: 3, midi: 67, len: 1 },
      { step: 4, midi: 69, len: 1 },
      { step: 5, midi: 69, len: 1 },
      { step: 6, midi: 67, len: 2 },
      { step: 8, midi: 65, len: 1 },
      { step: 9, midi: 65, len: 1 },
      { step: 10, midi: 64, len: 1 },
      { step: 11, midi: 64, len: 1 },
      { step: 12, midi: 62, len: 1 },
      { step: 13, midi: 62, len: 1 },
      { step: 14, midi: 60, len: 2 },
    ],
  },
  {
    // 欢乐颂（贝多芬第九交响曲主题，1824 年，公有领域）：3 3 4 5 | 5 4 3 2 | 1 1 2 3 | 3- 2-
    name: '欢乐颂',
    bpm: 120,
    notes: [
      { step: 0, midi: 64, len: 1 },
      { step: 1, midi: 64, len: 1 },
      { step: 2, midi: 65, len: 1 },
      { step: 3, midi: 67, len: 1 },
      { step: 4, midi: 67, len: 1 },
      { step: 5, midi: 65, len: 1 },
      { step: 6, midi: 64, len: 1 },
      { step: 7, midi: 62, len: 1 },
      { step: 8, midi: 60, len: 1 },
      { step: 9, midi: 60, len: 1 },
      { step: 10, midi: 62, len: 1 },
      { step: 11, midi: 64, len: 1 },
      { step: 12, midi: 64, len: 2 },
      { step: 14, midi: 62, len: 2 },
    ],
  },
  {
    // 两只老虎（法兰西传统儿歌《雅克兄弟》）：1 2 3 1 | 1 2 3 1 | 3 4 5- | 3 4 5-
    // 唱名按 G 大调抄（1=G）：这样收尾的低音 5 落在 D4，还在 C4~C6 音域里
    name: '两只老虎',
    bpm: 126,
    notes: [
      { step: 0, midi: 67, len: 1 },
      { step: 1, midi: 69, len: 1 },
      { step: 2, midi: 71, len: 1 },
      { step: 3, midi: 67, len: 1 },
      { step: 4, midi: 67, len: 1 },
      { step: 5, midi: 69, len: 1 },
      { step: 6, midi: 71, len: 1 },
      { step: 7, midi: 67, len: 1 },
      { step: 8, midi: 71, len: 1 },
      { step: 9, midi: 72, len: 1 },
      { step: 10, midi: 74, len: 2 },
      { step: 12, midi: 71, len: 1 },
      { step: 13, midi: 72, len: 1 },
      { step: 14, midi: 74, len: 2 },
    ],
  },
  // ── 0.4.5 新增 5 首（Q61）。全部是传统民歌 / 公有领域旋律，摘前两句、16 格以内。
  // 每首的谱子出处写在注释里（核过的写网址；音高都对着出处逐音核过）。
  {
    // 茉莉花（江苏民歌，公有领域）：3 3 5 6 1̇ 1̇ 6 | 5 5 6 5-
    // 出处：https://www.cnblogs.com/baiyebusan/p/8619631.html（51 单片机课设，文字简谱
    //   "33_5_6_`1_`1_6_|55_6_5-|5553_5_|665-|…"，`1 = 高音 1）。逐音对着它抄的前两小节。
    // 1=C：3=Mi(E4)、5=Sol(G4)、6=La(A4)、1̇=高音 Do(C5)，都在音域里。
    name: '茉莉花',
    bpm: 96,
    notes: [
      { step: 0, midi: 64, len: 1 },
      { step: 1, midi: 64, len: 1 },
      { step: 2, midi: 67, len: 1 },
      { step: 3, midi: 69, len: 1 },
      { step: 4, midi: 72, len: 1 },
      { step: 5, midi: 72, len: 1 },
      { step: 6, midi: 69, len: 1 },
      { step: 7, midi: 67, len: 1 },
      { step: 8, midi: 67, len: 1 },
      { step: 9, midi: 69, len: 1 },
      { step: 10, midi: 67, len: 3 },
    ],
  },
  {
    // 送别（李叔同 1915 填词，曲调出自 Ordway《梦见家和母亲》，公有领域）：5 3 5 1̇ | 6 1̇ 5- | 5 1 2 3 2 1 2-
    // 出处（三份互核，前两句一致）：
    //   ① https://blog.csdn.net/caogos/article/details/74911029（简谱图：1=C，「5 (35) 1̇ - | 6 1̇ 5 -」）；
    //   ② https://blog.csdn.net/laoli0007/article/details/45256795（M451 蜂鸣器编码表，逐音对照）；
    //   ③ https://blog.csdn.net/weixin_65558334/article/details/134677931（八音盒编码表，同前两句）。
    // 1=C：5=Sol(G4)、3=Mi(E4)、1̇=高音 Do(C5)、6=La(A4)、1=Do(C4)、2=Re(D4)。
    name: '送别',
    bpm: 88,
    notes: [
      { step: 0, midi: 67, len: 1 },
      { step: 1, midi: 64, len: 1 },
      { step: 2, midi: 67, len: 1 },
      { step: 3, midi: 72, len: 2 },
      { step: 5, midi: 69, len: 1 },
      { step: 6, midi: 72, len: 1 },
      { step: 7, midi: 67, len: 2 },
      { step: 9, midi: 67, len: 1 },
      { step: 10, midi: 60, len: 1 },
      { step: 11, midi: 62, len: 1 },
      { step: 12, midi: 64, len: 1 },
      { step: 13, midi: 62, len: 1 },
      { step: 14, midi: 60, len: 1 },
      { step: 15, midi: 62, len: 1 },
    ],
  },
  {
    // 铃儿响叮当（James Lord Pierpont 1857 年作，初名《One Horse Open Sleigh》，公有领域）：
    // 副歌第一句「Jingle bells, jingle bells, jingle all the way」：3 3 3 3 3 3 3 | 5 1 2 3-
    // 出处：https://blog.csdn.net/2401_85011796/article/details/138915699 里的搜谱网简谱图（1=F，
    //   「3 3 | 3 3 3 3 | 3 5 1̣ 2 | 3.」）。1=F 的 3(A4) 整体移高纯五度抄成 1=C（3=E5、5=G5、1=C5、2=D5），
    //   原谱的低音 1(F3) 在软件音域外，移调后才落进 C4~C6。
    name: '铃儿响叮当',
    bpm: 120,
    notes: [
      { step: 0, midi: 76, len: 1 },
      { step: 1, midi: 76, len: 1 },
      { step: 2, midi: 76, len: 1 },
      { step: 3, midi: 76, len: 1 },
      { step: 4, midi: 76, len: 1 },
      { step: 5, midi: 76, len: 1 },
      { step: 6, midi: 76, len: 1 },
      { step: 7, midi: 79, len: 1 },
      { step: 8, midi: 72, len: 1 },
      { step: 9, midi: 74, len: 1 },
      { step: 10, midi: 76, len: 4 },
    ],
  },
  {
    // 新年好（传统儿歌，公有领域）：1 1 1 5̣ | 3 3 3 1 | 1 3 5 5 | 4 3 2-
    // 出处：https://blog.csdn.net/2303_77177310/article/details/144826961（STM32 蜂鸣器例程的
    //   music_tone/music_timer 数据表，逐音解出来正好是这句；该表 1=中音 Do(C5)，低音 5 = Sol(G4)）。
    // 1=C：1=Do(C5)、3=Mi(E5)、5=Sol(G5)、4=Fa(F5)、2=Re(D5)、5̣=低音 Sol(G4)。
    name: '新年好',
    bpm: 132,
    notes: [
      { step: 0, midi: 72, len: 1 },
      { step: 1, midi: 72, len: 1 },
      { step: 2, midi: 72, len: 1 },
      { step: 3, midi: 67, len: 1 },
      { step: 4, midi: 76, len: 1 },
      { step: 5, midi: 76, len: 1 },
      { step: 6, midi: 76, len: 1 },
      { step: 7, midi: 72, len: 1 },
      { step: 8, midi: 72, len: 1 },
      { step: 9, midi: 76, len: 1 },
      { step: 10, midi: 79, len: 1 },
      { step: 11, midi: 79, len: 1 },
      { step: 12, midi: 77, len: 1 },
      { step: 13, midi: 76, len: 1 },
      { step: 14, midi: 74, len: 2 },
    ],
  },
  {
    // 友谊地久天长（苏格兰民歌 Auld Lang Syne，公有领域）：5̣ | 1 1 1 3 | 2 1 2 3 | 1 1 3 5 | 6-
    // 出处：https://bitmidi.com/auld-lang-syne-2-mid（公有领域 MIDI，主旋律轨），
    //   用解析脚本把音符逐个抽出来照抄的前四小节（F 调：C4 起唱，F4/A4/G4/C5/D5）。
    // 1=F：5̣=低音 Sol(C4)、1=Do(F4)、3=La(A4)、2=Sol(G4)、5=Do(C5)、6=Re(D5)。
    name: '友谊地久天长',
    bpm: 110,
    notes: [
      { step: 0, midi: 60, len: 1 },
      { step: 1, midi: 65, len: 1 },
      { step: 2, midi: 65, len: 1 },
      { step: 3, midi: 65, len: 1 },
      { step: 4, midi: 69, len: 1 },
      { step: 5, midi: 67, len: 1 },
      { step: 6, midi: 65, len: 1 },
      { step: 7, midi: 67, len: 1 },
      { step: 8, midi: 69, len: 1 },
      { step: 9, midi: 65, len: 1 },
      { step: 10, midi: 65, len: 1 },
      { step: 11, midi: 69, len: 1 },
      { step: 12, midi: 72, len: 1 },
      { step: 13, midi: 74, len: 3 },
    ],
  },
];

/** 例曲的模板（没有 id；放进曲库时用 songFromExample 复制一份） */
export const EXAMPLE_SONGS: Array<{ name: string; make: () => Song }> = SPECS.map((spec) => ({
  name: spec.name,
  make: (): Song => ({ id: newId(), name: spec.name, bpm: spec.bpm, len: 16, notes: spec.notes.map((n) => ({ ...n })) }),
}));
