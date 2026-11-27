const fs = require('node:fs');
const path = require('node:path');

const SAMPLE_RATE = 48000;
const DURATION_SECONDS = 41;
const CHANNELS = 2;
const MUSIC_GAIN = 0.32;
const ROOT = path.resolve(__dirname, '..');
const capture = require('../src/capture-events.json');

/** 将真实录屏事件时间换算为成片时间，录屏段保持 1:1 播放。 */
function eventSeconds(name) {
  const event = capture.events.find(function (item) { return item.name === name; });
  if (!event) throw new Error('缺少录屏事件：' + name);
  return 2 + event.seconds;
}

/** 生成确定性的轻氛围音乐与界面音效，避免外部音频版权依赖。 */
function synthesizeSoundtrack() {
  const frameCount = SAMPLE_RATE * DURATION_SECONDS;
  const samples = new Float32Array(frameCount * CHANNELS);
  const musicSamples = new Float32Array(frameCount * CHANNELS);
  const effectSamples = new Float32Array(frameCount * CHANNELS);
  let randomState = 20261127;
  let filteredNoise = 0;
  const random = function () {
    randomState = (randomState * 1664525 + 1013904223) >>> 0;
    return randomState / 4294967296;
  };

  for (let index = 0; index < frameCount; index += 1) {
    const time = index / SAMPLE_RATE;
    const chordIndex = Math.min(4, Math.floor(time / 6));
    const chords = [
      [110.0, 164.81, 220.0],
      [98.0, 146.83, 196.0],
      [130.81, 164.81, 261.63],
      [110.0, 174.61, 220.0],
      [130.81, 196.0, 261.63]
    ];
    const fadeIn = Math.min(1, time / 1.4);
    const fadeOut = Math.min(1, (DURATION_SECONDS - time) / 2.0);
    const envelope = Math.max(0, Math.min(fadeIn, fadeOut));
    let pad = 0;
    chords[chordIndex].forEach(function (frequency, noteIndex) {
      const drift = 1 + 0.0015 * Math.sin(time * 0.23 + noteIndex);
      pad += Math.sin(2 * Math.PI * frequency * drift * time + noteIndex * 0.7) * (0.012 - noteIndex * 0.0015);
      pad += Math.sin(2 * Math.PI * frequency * 2 * time) * 0.0025;
    });
    filteredNoise = filteredNoise * 0.985 + (random() * 2 - 1) * 0.015;
    const air = filteredNoise * 0.012;
    const slowPulse = 0.82 + 0.18 * Math.sin(2 * Math.PI * 0.075 * time);
    const value = (pad * slowPulse + air) * envelope;
    musicSamples[index * 2] = value * 0.96;
    musicSamples[index * 2 + 1] = value * 1.04;
  }

  /** 在立体声轨中叠加一个带包络的短音。 */
  function addTone(start, frequency, duration, volume, pan) {
    const first = Math.max(0, Math.floor(start * SAMPLE_RATE));
    const last = Math.min(frameCount, Math.ceil((start + duration) * SAMPLE_RATE));
    for (let index = first; index < last; index += 1) {
      const local = (index - first) / SAMPLE_RATE;
      const progress = local / duration;
      const attack = Math.min(1, local / 0.008);
      const release = Math.pow(Math.max(0, 1 - progress), 2.4);
      const value = Math.sin(2 * Math.PI * frequency * local) * attack * release * volume;
      effectSamples[index * 2] += value * (1 - pan) * 0.72;
      effectSamples[index * 2 + 1] += value * (1 + pan) * 0.72;
    }
  }

  /** 生成短促、柔和的界面点击声。 */
  function addClick(start, volume) {
    addTone(start, 1180, 0.055, volume, -0.08);
    addTone(start + 0.012, 620, 0.075, volume * 0.58, 0.08);
  }

  /** 生成带指数衰减噪声的轻微转场声。 */
  function addWhoosh(start, duration, volume) {
    const first = Math.max(0, Math.floor(start * SAMPLE_RATE));
    const last = Math.min(frameCount, Math.ceil((start + duration) * SAMPLE_RATE));
    let noise = 0;
    for (let index = first; index < last; index += 1) {
      const progress = (index - first) / (last - first);
      noise = noise * 0.88 + (random() * 2 - 1) * 0.12;
      const envelope = Math.sin(Math.PI * progress) * (1 - progress * 0.35);
      const value = noise * envelope * volume;
      effectSamples[index * 2] += value * (0.75 + progress * 0.25);
      effectSamples[index * 2 + 1] += value * (1.0 - progress * 0.25);
    }
  }

  /** 生成一次撤销的回退提示音。 */
  function addUndo(start) {
    addTone(start, 880, 0.09, 0.05, -0.1);
    addTone(start + 0.07, 587.33, 0.16, 0.042, 0.1);
  }

  addWhoosh(0.0, 1.0, 0.065);
  addWhoosh(1.72, 0.6, 0.045);
  addClick(eventSeconds('input-click'), 0.07);

  const typingStart = eventSeconds('typing-start');
  const typingEnd = eventSeconds('typing-end');
  const characterCount = Array.from(capture.prompt).length;
  for (let index = 0; index < characterCount; index += 1) {
    const start = typingStart + (typingEnd - typingStart) * index / characterCount;
    addTone(start, 1500 + (index % 5) * 90, 0.026, 0.018, (index % 3 - 1) * 0.16);
  }

  addClick(eventSeconds('send-click'), 0.09);
  addWhoosh(eventSeconds('send-click') + 0.05, 0.55, 0.032);
  const completeAt = eventSeconds('agent-complete');
  [523.25, 659.25, 783.99].forEach(function (frequency, index) {
    addTone(completeAt + index * 0.11, frequency, 0.75, 0.045, (index - 1) * 0.22);
  });

  // 拖拽、就地编辑与两次撤销的细节音效
  addClick(eventSeconds('drag-start'), 0.055);
  addWhoosh(eventSeconds('drag-start'), 0.9, 0.035);
  addClick(eventSeconds('drag-end'), 0.05);
  addClick(eventSeconds('edit-open'), 0.07);
  const editTypeStart = eventSeconds('edit-open') + 0.55;
  const editTypeEnd = eventSeconds('edit-type-end');
  for (let index = 0; index < 9; index += 1) {
    const start = editTypeStart + (editTypeEnd - editTypeStart) * index / 9;
    addTone(start, 1420 + (index % 4) * 80, 0.024, 0.016, (index % 3 - 1) * 0.14);
  }
  addUndo(eventSeconds('undo-text'));
  addUndo(eventSeconds('undo-drag'));

  addClick(eventSeconds('present-click'), 0.075);
  addWhoosh(eventSeconds('present-click'), 0.75, 0.05);
  addWhoosh(32.0, 0.8, 0.045);
  addTone(32.35, 659.25, 0.9, 0.033, -0.15);
  addTone(32.47, 987.77, 0.95, 0.026, 0.15);
  addWhoosh(37.0, 0.7, 0.04);
  addTone(37.2, 523.25, 1.1, 0.024, 0);

  let peak = 0;
  for (let index = 0; index < samples.length; index += 1) {
    peak = Math.max(peak, Math.abs(musicSamples[index] + effectSamples[index]));
    samples[index] = musicSamples[index] * MUSIC_GAIN + effectSamples[index];
  }
  const normalization = peak > 0 ? 0.36 / peak : 1;
  for (let index = 0; index < samples.length; index += 1) samples[index] *= normalization;
  return samples;
}

/** 将 Float32 立体声采样写入 16-bit PCM WAV 文件。 */
function writeWav(filePath, samples) {
  const dataSize = samples.length * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(CHANNELS, 22);
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * CHANNELS * 2, 28);
  buffer.writeUInt16LE(CHANNELS * 2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);
  for (let index = 0; index < samples.length; index += 1) {
    const value = Math.max(-1, Math.min(1, samples[index]));
    buffer.writeInt16LE(Math.round(value * 32767), 44 + index * 2);
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, buffer);
}

const output = path.join(ROOT, 'public/audio/product-demo.wav');
writeWav(output, synthesizeSoundtrack());
console.log('已生成 ' + output);
