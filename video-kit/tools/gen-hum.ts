// 机器低鸣 ambience 合成：55/110/165Hz 正弦叠 + 一次 IIR 低通噪声（机房空气感）+ 0.1Hz 慢 LFO 呼吸。
// 20s 无缝循环：三个频率的周期数与 LFO 周期均整除时长，首尾相位对齐；16-bit PCM mono 48kHz WAV。
// 运行：node video-kit/tools/gen-hum.ts（无依赖，Node ≥24 直跑）
import { writeFileSync, mkdirSync } from 'node:fs';

const SR = 48000;
const DUR = 20;
const LFO_CYCLES = 2;
const n = SR * DUR;
const pcm = Buffer.alloc(44 + n * 2);

pcm.write('RIFF', 0, 'ascii');
pcm.writeUInt32LE(36 + n * 2, 4);
pcm.write('WAVE', 8, 'ascii');
pcm.write('fmt ', 12, 'ascii');
pcm.writeUInt32LE(16, 16);
pcm.writeUInt16LE(1, 20); // PCM
pcm.writeUInt16LE(1, 22); // mono
pcm.writeUInt32LE(SR, 24);
pcm.writeUInt32LE(SR * 2, 28);
pcm.writeUInt16LE(2, 32);
pcm.writeUInt16LE(16, 34);
pcm.write('data', 36, 'ascii');
pcm.writeUInt32LE(n * 2, 40);

let noise = 0;
for (let i = 0; i < n; i++) {
  const t = i / SR;
  const lfo = 0.5 + 0.5 * Math.sin((2 * Math.PI * LFO_CYCLES * t) / DUR - Math.PI / 2);
  const drone =
    0.6 * Math.sin(2 * Math.PI * 55 * t) +
    0.25 * Math.sin(2 * Math.PI * 110 * t + 1.3) +
    0.12 * Math.sin(2 * Math.PI * 165 * t + 2.1);
  noise += 0.02 * (Math.random() * 2 - 1 - noise);
  const v = (drone * 0.5 + noise * 0.4) * (0.25 + 0.35 * lfo) * 0.6;
  pcm.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(v * 32767))), 44 + i * 2);
}

mkdirSync('video-kit/audio', { recursive: true });
writeFileSync('video-kit/audio/ambience-machine-hum.wav', pcm);
console.log(`written: video-kit/audio/ambience-machine-hum.wav (${DUR}s, ${SR}Hz, mono 16-bit)`);
