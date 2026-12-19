// Short video ads (migration 0029). The upload is re-muxed with ffmpeg (no re-encoding, so it is fast on a small
// server): all metadata (GPS location, device, dates), chapters, subtitles and data tracks are dropped, only the
// first video and audio track are kept, and MP4s get "faststart" so they play while loading. The raw upload is
// written to a temp folder that is always deleted.
// DECISION: no re-encoding (CPU cost); the codec must be one browsers play (H.264, HEVC, VP8, VP9, AV1).
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import { AppError } from '../utils/errors.js';

export const MAX_VIDEO_BYTES = 20 * 1024 * 1024;
export const MAX_VIDEO_SECONDS = 30;
const TYPES = {
  'video/mp4': { ext: 'mp4', out: 'video/mp4' },
  'video/quicktime': { ext: 'mp4', out: 'video/mp4' },
  'video/webm': { ext: 'webm', out: 'video/webm' },
};
const PLAYABLE = ['h264', 'hevc', 'vp8', 'vp9', 'av1'];

function run(args, timeoutMs = 60_000) {
  return new Promise((resolve, reject) => {
    if (!ffmpegPath) return reject(new Error('ffmpeg missing'));
    const p = spawn(ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => {
      if (err.length < 200_000) err += d;
    });
    const timer = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    p.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stderr: err });
    });
  });
}

/** Facts ffmpeg prints about the input: duration (s) and the first video codec. */
export function probeInfo(stderr) {
  const d = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
  const v = /Stream #\d+:\d+[^:]*: Video: (\w+)/.exec(stderr);
  return {
    duration: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : null,
    codec: v ? v[1].toLowerCase() : null,
  };
}

/**
 * @param {Buffer} input raw upload
 * @param {string} contentType from the request
 * @returns {Promise<{ buffer: Buffer, mediaType: string, ext: string, durationS: number }>}
 */
export async function processAdVideo(input, contentType) {
  const type = TYPES[String(contentType).split(';')[0].trim().toLowerCase()];
  if (!type) throw new AppError(400, 'VIDEO_INVALID', 'Send an MP4 or WebM video.');
  if (!input?.length || input.length > MAX_VIDEO_BYTES)
    throw new AppError(400, 'VIDEO_TOO_BIG', 'The video must be under 20 MB.');
  const dir = await mkdtemp(path.join(tmpdir(), 'lifelamp-ad-'));
  try {
    const src = path.join(dir, 'in');
    const out = path.join(dir, `out.${type.ext}`);
    await writeFile(src, input);
    const args = [
      '-hide_banner',
      '-nostdin',
      '-y',
      '-i',
      src,
      '-map',
      '0:v:0',
      '-map',
      '0:a:0?',
      '-c',
      'copy',
    ];
    args.push('-map_metadata', '-1', '-map_chapters', '-1', '-dn', '-sn');
    if (type.ext === 'mp4') args.push('-movflags', '+faststart');
    args.push(out);
    const { code, stderr } = await run(args);
    const info = probeInfo(stderr);
    if (code !== 0 || !info.codec) throw new AppError(400, 'VIDEO_INVALID', 'The video could not be read.');
    if (!PLAYABLE.includes(info.codec))
      throw new AppError(400, 'VIDEO_FORMAT', 'Please use an H.264 MP4 or a WebM video.');
    if (info.duration == null || info.duration > MAX_VIDEO_SECONDS + 0.5)
      throw new AppError(400, 'VIDEO_TOO_LONG', `The video must be ${MAX_VIDEO_SECONDS} seconds or shorter.`);
    return {
      buffer: await readFile(out),
      mediaType: type.out,
      ext: type.ext,
      durationS: Math.round(info.duration * 10) / 10,
    };
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(400, 'VIDEO_INVALID', 'The video could not be read.');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
