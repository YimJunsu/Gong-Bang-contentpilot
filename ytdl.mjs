// yt-dlp 도우미 + mp3·mp4 추출기(도구 메뉴). 숏폼 기능을 지우면서 clip.mjs에서 떼어 냄(2026-11-30).
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';

export const youtubeUrl = (s) => /^https:\/\/(www\.|m\.)?(youtube\.com\/(watch\?|shorts\/)|youtu\.be\/)\S+$/i.test(String(s || '').trim());

// winget으로 막 설치하면 이미 켜진 서버의 PATH에는 없다 → winget 설치 위치를 직접 찾아본다
let ytdlpFound;
function ytdlpBin(config) {
  if (config.ytdlpPath) return config.ytdlpPath;
  if (ytdlpFound) return ytdlpFound;
  const local = process.env.LOCALAPPDATA || '';
  const cands = [path.join(local, 'Microsoft', 'WinGet', 'Links', 'yt-dlp.exe')];
  try {
    const pk = path.join(local, 'Microsoft', 'WinGet', 'Packages');
    for (const d of readdirSync(pk)) if (/^yt-dlp\.yt-dlp/i.test(d)) cands.push(path.join(pk, d, 'yt-dlp.exe'));
  } catch {}
  ytdlpFound = cands.find((f) => existsSync(f));
  return ytdlpFound || 'yt-dlp';
}
export function ytdlp(config, args, log = () => {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(ytdlpBin(config), ['--encoding', 'utf-8', '--no-warnings', ...args], { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    let out = '', err = '';
    child.stdout.on('data', (c) => { out += c.toString('utf8'); });
    child.stderr.on('data', (c) => { err += c.toString('utf8'); });
    child.on('error', (e) => reject(e.code === 'ENOENT' ? new Error('yt-dlp가 없습니다. 명령 프롬프트에서 `winget install yt-dlp` 후 다시 시도하세요') : e));
    child.on('close', (code) => {
      if (code === 0) return resolve(out);
      log(err.trim().split('\n').slice(-5).join('\n'));
      reject(new Error(`yt-dlp 실패: ${err.trim().split('\n').pop() || code}`));
    });
  });
}

// 영상 하나를 그대로 받아 dir에 '영상 제목.mp3|mp4'로 저장하고 그 파일 경로를 돌려준다.
// mp4는 휴대폰에서도 열리게 H.264 + AAC(1080p 이하)를 먼저 고른다. 재생목록 주소여도 그 영상 하나만
export const EXTRACT_FORMATS = ['mp3', 'mp4'];
export function extractArgs(url, format, dir) {
  const pick = format === 'mp3'
    ? ['-x', '--audio-format', 'mp3', '--audio-quality', '0']
    : ['-f', 'bv*[height<=1080][vcodec^=avc1]+ba[ext=m4a]/b[height<=1080][ext=mp4]/bv*[height<=1080]+ba/b', '--merge-output-format', 'mp4', '--remux-video', 'mp4'];
  return [url, '--no-playlist', ...pick, '--ffmpeg-location', ffmpegPath, '--windows-filenames',
    '--no-simulate', '--print', 'after_move:filepath', '-o', path.join(dir, '%(title).80B.%(ext)s')];
}
export async function extract(config, url, format, dir, log) {
  if (!youtubeUrl(url)) throw new Error('유튜브 주소가 아닙니다');
  if (!EXTRACT_FORMATS.includes(format)) throw new Error('mp3 또는 mp4만 고를 수 있습니다');
  const out = await ytdlp(config, extractArgs(url.trim(), format, dir), log);
  const file = out.trim().split(/\r?\n/).pop();
  if (!file || !existsSync(file)) throw new Error('받은 파일을 찾지 못했습니다');
  return file;
}
