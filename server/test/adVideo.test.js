import { describe, it, expect, beforeAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import { processAdVideo, probeInfo } from '../src/services/adVideoService.js';

// Make small test clips with ffmpeg itself (no fixtures in the repo).
const dir = mkdtempSync(path.join(tmpdir(), 'lifelamp-adtest-'));
function clip(name, { seconds = 2, codec = 'libx264', ext = 'mp4' } = {}) {
  const out = path.join(dir, `${name}.${ext}`);
  const r = spawnSync(ffmpegPath, [
    '-hide_banner',
    '-y',
    '-f',
    'lavfi',
    '-i',
    `testsrc=duration=${seconds}:size=160x120:rate=10`,
    '-metadata',
    'location=+06.9271+079.8612/',
    '-metadata',
    'title=secret',
    '-c:v',
    codec,
    '-pix_fmt',
    'yuv420p',
    out,
  ]);
  return r.status === 0 ? readFileSync(out) : null;
}

let h264;
let mov;
beforeAll(() => {
  h264 = clip('ok');
  mov = clip('phone', { ext: 'mov' }); // like a phone video: the QuickTime container keeps the location
});

describe('processAdVideo', () => {
  it('keeps the video, drops location and other metadata, reports the duration', async () => {
    expect(mov).toBeTruthy();
    expect(mov.includes(Buffer.from('+06.9271'))).toBe(true);
    const r = await processAdVideo(mov, 'video/quicktime');
    expect(r.mediaType).toBe('video/mp4');
    expect(r.durationS).toBeCloseTo(2, 0);
    expect(r.buffer.includes(Buffer.from('+06.9271'))).toBe(false);
    expect(r.buffer.includes(Buffer.from('secret'))).toBe(false);
  });

  it('refuses clips over 30 s, unknown types, other codecs and junk', async () => {
    await expect(processAdVideo(clip('long', { seconds: 32 }), 'video/mp4')).rejects.toMatchObject({
      code: 'VIDEO_TOO_LONG',
    });
    await expect(processAdVideo(h264, 'image/gif')).rejects.toMatchObject({ code: 'VIDEO_INVALID' });
    await expect(processAdVideo(clip('m4', { codec: 'mpeg4' }), 'video/mp4')).rejects.toMatchObject({
      code: 'VIDEO_FORMAT',
    });
    await expect(processAdVideo(Buffer.from('not a video'), 'video/mp4')).rejects.toMatchObject({
      code: 'VIDEO_INVALID',
    });
  }, 30_000);

  it('reads duration and codec from ffmpeg output', () => {
    expect(probeInfo('  Duration: 00:01:02.50, start\n  Stream #0:0[0x1](und): Video: h264 (High)')).toEqual({
      duration: 62.5,
      codec: 'h264',
    });
  });
});
