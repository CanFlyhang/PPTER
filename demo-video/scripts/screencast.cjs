const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

/**
 * 基于 CDP 的高分辨率帧采集器。
 * 逐帧写入 JPEG 序列，并按固定帧率网格补齐，保证时间轴稳定。
 */
async function startRecorder(page, options) {
  const opts = options || {};
  const frameDir = opts.frameDir;
  const videoPath = opts.videoPath;
  const fps = opts.fps || 30;
  const quality = opts.quality || 92;
  const width = opts.width || 1920;
  const height = opts.height || 1080;

  fs.rmSync(frameDir, { recursive: true, force: true });
  fs.mkdirSync(frameDir, { recursive: true });

  const client = await page.createCDPSession();
  let emitted = 0;
  let startTime = 0;
  let lastBuffer = null;
  let stopped = false;

  /** 将同一帧按 30fps 网格补齐写入，抵消浏览器按变化发送带来的抖动。 */
  function writeFrame(buffer, targetIndex) {
    while (emitted <= targetIndex) {
      const name = 'frame-' + String(emitted).padStart(5, '0') + '.jpg';
      fs.writeFileSync(path.join(frameDir, name), buffer);
      emitted += 1;
    }
  }

  const onFrame = function (frame) {
    if (stopped) return;
    const buffer = Buffer.from(frame.data, 'base64');
    lastBuffer = buffer;
    const now = frame.metadata && frame.metadata.timestamp
      ? frame.metadata.timestamp * 1000
      : Date.now();
    if (!startTime) startTime = now;
    const targetIndex = Math.max(emitted, Math.round(((now - startTime) / 1000) * fps) - 1);
    writeFrame(buffer, targetIndex);
    client.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(function () {});
  };

  client.on('Page.screencastFrame', onFrame);
  await client.send('Page.startScreencast', {
    format: 'jpeg',
    quality: quality,
    maxWidth: width,
    maxHeight: height,
    everyNthFrame: 1
  });

  // 静态画面浏览器不会持续发帧，用心跳补齐保证时间轴连续
  const heartbeat = setInterval(function () {
    if (!startTime || !lastBuffer) return;
    const index = Math.round(((Date.now() - startTime) / 1000) * fps) - 1;
    if (index > emitted) writeFrame(lastBuffer, index);
  }, Math.round(1000 / fps));

  /**
   * 停止采集并把 JPEG 序列合成为 H.264 MP4。
   * @returns {Promise<{frames:number,duration:number}>} 帧数与时长
   */
  async function stop() {
    if (stopped) return { frames: emitted, duration: emitted / fps };
    stopped = true;
    clearInterval(heartbeat);
    await client.send('Page.stopScreencast').catch(function () {});
    client.off('Page.screencastFrame', onFrame);
    if (lastBuffer) writeFrame(lastBuffer, emitted);
    await client.detach().catch(function () {});
    if (!emitted) throw new Error('录屏未采集到任何画面');
    execFileSync('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-framerate', String(fps),
      '-i', path.join(frameDir, 'frame-%05d.jpg'),
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '16',
      '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
      videoPath
    ], { stdio: 'inherit' });
    fs.rmSync(frameDir, { recursive: true, force: true });
    return { frames: emitted, duration: emitted / fps };
  }

  return { stop };
}

module.exports = { startRecorder };
