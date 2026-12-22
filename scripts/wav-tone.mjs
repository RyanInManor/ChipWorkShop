/**
 * 造一段很轻的正弦波，存成 wav（PCM 16 位单声道，不用编码器）。
 * 界面冒烟给自己造测试曲库用（2026-12-20）：包里不带曲子以后，有一批剧本要「软件里有曲子」才跑得动，
 * 另一批要往 music-local\ 里放一首「自己的歌」。返回整份文件的字节，调用方自己写盘。
 */
export function wavTone({ secs = 2, hz = 440, rate = 8000, amp = 1500 } = {}) {
  const samples = Math.round(rate * secs);
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * hz * i) / rate) * amp), i * 2);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write('WAVE', 8);
  head.write('fmt ', 12);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}
