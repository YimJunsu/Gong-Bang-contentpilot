// 롱폼 렌더: 장면 클립(그림 + 음성 + 켄번스 + 자막) · BGM · 썸네일. 순수 계산은 longform.mjs, 이어 붙이기·음량은 video.mjs `joinScenes`
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ffmpegPath from 'ffmpeg-static';
import { chromium } from 'playwright-core';
import { buildAss, sceneFile } from './longform.mjs';
import { joinScenes } from './video.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FONTS = path.join(HERE, 'assets', 'fonts');
export const CAPTION_FONT = { file: 'BlackHanSans-Regular.ttf', name: 'Black Han Sans' }; // 글꼴 파일 안의 패밀리 이름(libass가 이 이름으로 찾는다)
const W = 1920, H = 1080, FPS = 30;

// cwd를 영상 폴더로 두고 상대 경로만 넘긴다(Windows 드라이브 문자·한글·공백 때문에 필터 경로가 깨지는 것을 피한다)
function run(args, { cwd, log = () => {} }) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, ['-hide_banner', '-y', ...args], { cwd, windowsHide: true });
    let err = '';
    child.stderr.on('data', (c) => { err += c; if (err.length > 30000) err = err.slice(-12000); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) return resolve(err);
      log(err.split('\n').slice(-10).join('\n'));
      reject(new Error(`ffmpeg 종료 코드 ${code}`));
    });
  });
}

// 켄번스: 장면마다 번갈아(천천히 확대 / 축소 / 왼쪽→오른쪽 / 오른쪽→왼쪽). 4K로 키운 뒤 잘라 흔들림을 줄인다
function motion(index, frames) {
  const mid = "x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'";
  switch (index % 4) {
    case 0: return `z='1+0.14*on/${frames}':${mid}`;
    case 1: return `z='1.14-0.14*on/${frames}':${mid}`;
    case 2: return `z='1.12':x='(iw-iw/zoom)*on/${frames}':y='ih/2-(ih/zoom/2)'`;
    default: return `z='1.12':x='(iw-iw/zoom)*(1-on/${frames})':y='ih/2-(ih/zoom/2)'`;
  }
}

// 장면 하나: images/NNN.png + audio/NNN.wav + 자막 → clips/NNN.mp4 (모든 클립이 같은 규격이라 나중에 복사로 이어 붙인다)
// 자막 글꼴을 영상 폴더로 한 번만 복사한다. 클립을 동시에 만들 때 같은 파일을 동시에 복사하면 윈도우에서 EBUSY가 난다(2026-12-03 이어서 만들기 시험에서 발견)
export async function ensureFont(dir) {
  const dest = path.join(dir, 'build', 'fonts', CAPTION_FONT.file);
  if (await fs.stat(dest).then((s) => s.size > 0).catch(() => false)) return dest;
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.copyFile(path.join(FONTS, CAPTION_FONT.file), dest);
  return dest;
}
export const SCENE_TAIL = 0.25; // 장면 끝에 두는 짧은 여운(초). seconds(음성 길이)에 더해 영상 길이가 된다
export async function renderSceneClip(dir, { index, seconds: voiceSeconds, cues, log }) {
  const seconds = voiceSeconds + SCENE_TAIL;
  const name = sceneFile(index, 'mp4').replace('.mp4', '');
  const build = path.join(dir, 'build');
  await fs.mkdir(path.join(dir, 'clips'), { recursive: true });
  await ensureFont(dir); // 이미 있으면 그대로(러너가 풀을 시작하기 전에 한 번 복사해 둔다)
  await fs.writeFile(path.join(build, `sub-${name}.ass`), buildAss(cues, { font: CAPTION_FONT.name }), 'utf8');
  const frames = Math.max(1, Math.round(seconds * FPS));
  const fade = Math.min(0.2, seconds / 4);
  const vf = [
    `scale=3840:2160:flags=lanczos`,
    `zoompan=${motion(index, frames)}:d=${frames}:s=${W}x${H}:fps=${FPS}`,
    `fade=t=in:st=0:d=${fade}`, `fade=t=out:st=${(seconds - fade).toFixed(3)}:d=${fade}`,
    `ass=build/sub-${name}.ass:fontsdir=build/fonts`, 'format=yuv420p'
  ].join(',');
  await run(['-i', `images/${name}.png`, '-i', `audio/${name}.wav`, '-vf', vf, '-af', `apad=pad_dur=${SCENE_TAIL}`, '-t', seconds.toFixed(3), '-r', String(FPS),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-ar', '44100', '-ac', '2', `clips/${name}.mp4`], { cwd: dir, log });
  return path.join(dir, 'clips', `${name}.mp4`);
}

// BGM: 곡별 음량을 맞추고 나레이션에 반응해 줄인다. 합친 뒤 기존 2패스 음량 맞춤을 다시 적용한다.
export async function mixBgm(dir, input, bgmFile, { db = -20, seconds, out, log }) {
  const fadeAt = Math.max(0, seconds - 3);
  const work = path.join(dir, 'build', 'bgm');
  await fs.mkdir(work, { recursive: true });
  const mixed = path.join(work, 'mixed.mp4');
  const filter = [
    '[0:a]asplit=2[voice][sidechain]',
    `[1:a]loudnorm=I=-14:TP=-2:LRA=7,aresample=44100,volume=${db}dB,afade=t=in:d=0.8,afade=t=out:st=${fadeAt.toFixed(2)}:d=3[music]`,
    '[music][sidechain]sidechaincompress=threshold=0.025:ratio=6:attack=35:release=450:makeup=1[ducked]',
    '[voice][ducked]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.84:level=false[a]'
  ].join(';');
  await run(['-i', path.relative(dir, input), '-stream_loop', '-1', '-i', bgmFile,
    '-filter_complex', filter, '-t', seconds.toFixed(3),
    '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-ar', '44100', path.relative(dir, mixed)], { cwd: dir, log });
  return joinScenes([mixed], work, out, log);
}

// 썸네일: 가장 센 장면 그림 + 빨간 배지 + 노란 큰 글씨 두 줄(코드로 합성, 글자는 이미지 모델에 맡기지 않는다). 1280x720
export async function renderThumbnail(dir, { image, lines, badge = '', chromePath, out }) {
  const url = (f) => pathToFileURL(f).href;
  const longest = Math.max(5, ...lines.map((l) => [...String(l)].length));
  const size = Math.min(150, Math.floor(1120 / longest));
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const html = `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:T;src:url("${url(path.join(FONTS, CAPTION_FONT.file))}")}
html,body{margin:0;width:1280px;height:720px;overflow:hidden;background:#000}
.bg{position:absolute;inset:0;background:url("${url(image)}") center/cover}
.shade{position:absolute;inset:0;background:linear-gradient(to top,rgba(0,0,0,.78) 0%,rgba(0,0,0,.25) 45%,rgba(0,0,0,0) 70%)}
.badge{position:absolute;left:34px;top:30px;background:#d71920;color:#fff;font:400 40px/1 T;padding:12px 22px;border-radius:8px;box-shadow:0 4px 14px rgba(0,0,0,.5)}
.t{position:absolute;left:44px;right:30px;bottom:34px;font:400 ${size}px/1.08 T;color:#ffe600;-webkit-text-stroke:${Math.round(size / 9)}px #000;paint-order:stroke fill;text-shadow:0 6px 18px rgba(0,0,0,.7)}
</style><div class="bg"></div><div class="shade"></div>${badge ? `<div class="badge">${esc(badge)}</div>` : ''}<div class="t">${lines.map((l) => `<div>${esc(l)}</div>`).join('')}</div>`;
  const htmlFile = path.join(dir, 'build', 'thumb.html');
  await fs.mkdir(path.dirname(htmlFile), { recursive: true });
  await fs.writeFile(htmlFile, html, 'utf8');
  const browser = await chromium.launch({ executablePath: chromePath, headless: true, args: ['--allow-file-access-from-files'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.goto(url(htmlFile));
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: out, type: 'png' });
  } finally { await browser.close(); }
  return out;
}
