// 빠박이 쇼츠 만들기(파일·AI·ffmpeg): 대본 → 그림(codex, 기준 시트 참조) → 화면 속 장면(선택) → 목소리(타입캐스트) → 움직이는 만화 렌더 → 합치기·업로드 문구.
// 단계마다 결과 파일을 남겨 같은 폴더로 다시 돌리면 끝난 단계는 건너뛴다(이어서 만들기). 순수 로직은 ppshorts.mjs.
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import ffmpegPath from 'ffmpeg-static';
import sharp from 'sharp';
import { buildVoice, joinScenes } from './video.mjs';
import * as pp from './ppshorts.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const { W, H, FPS, TAIL } = pp;
const BIG = 1.22; // 흔들고 움직일 여유
const nn = (i) => String(i + 1).padStart(3, '0');
const readJ = (f) => fs.readFile(f, 'utf8').then(JSON.parse).catch(() => null);
const writeJ = (f, v) => fs.writeFile(f, JSON.stringify(v, null, 2));
const validPng = async (f) => { try { const b = await fs.readFile(f); return b.length > 20000 && b[0] === 0x89 && b[1] === 0x50; } catch { return false; } };
// 지울 때는 unlink로(2026-12-06: rmSync(force)가 이 폴더에서 오류 없이 안 지운 일이 있었다)
const unlinkIf = async (f) => { if (existsSync(f)) await fs.unlink(f); };

function ff(cwd, args, { input, stdout } = {}) {
  return new Promise((ok, bad) => {
    const c = spawn(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { cwd, windowsHide: true });
    const out = []; let err = '';
    c.stdout.on('data', (x) => stdout && out.push(x));
    c.stderr.on('data', (x) => { err += x; if (err.length > 20000) err = err.slice(-8000); });
    c.on('error', bad);
    c.on('close', (code) => (code === 0 ? ok(Buffer.concat(out)) : bad(new Error(err.slice(-1500)))));
    if (input) input(c.stdin).catch(bad); else c.stdin.end();
  });
}
function silences(cwd, wav) {
  return new Promise((ok) => {
    const c = spawn(ffmpegPath, ['-hide_banner', '-i', wav, '-af', 'silencedetect=noise=-35dB:d=0.1', '-f', 'null', '-'], { cwd, windowsHide: true });
    let err = ''; c.stderr.on('data', (x) => { err += x; });
    c.on('close', () => {
      const dur = (err.match(/Duration: (\d+):(\d+):([\d.]+)/) || []).slice(1).reduce((a, x) => a * 60 + Number(x), 0) || 0;
      const sil = []; let st = null;
      for (const m of err.matchAll(/silence_(start|end): ([\d.]+)/g)) { if (m[1] === 'start') st = Number(m[2]); else { sil.push([st ?? 0, Number(m[2])]); st = null; } }
      if (st !== null) sil.push([st, dur]);
      ok(pp.speechFromSilence(sil, dur));
    });
  });
}

// ---- 효과음(ffmpeg 합성, 저작권 없음) ----
const SFX = {
  whoosh: 'anoisesrc=d=0.4:c=pink:a=0.9,highpass=f=500,lowpass=f=5000,afade=t=in:d=0.12,afade=t=out:st=0.18:d=0.22,volume=0.55',
  bonk: 'sine=f=900:d=0.32,asetrate=44100*0.6,aresample=44100,afade=t=out:st=0.04:d=0.28,volume=1.4[a];anoisesrc=d=0.08:c=brown:a=1,lowpass=f=900,volume=1.6[b];[a][b]amix=inputs=2:normalize=0',
  thud: 'sine=f=70:d=0.45,afade=t=out:st=0.05:d=0.4,volume=2.2[a];anoisesrc=d=0.12:c=brown:a=0.8,lowpass=f=400[b];[a][b]amix=inputs=2:normalize=0',
  sparkle: 'sine=f=1760:d=0.18,afade=t=out:d=0.18,volume=0.25[a];sine=f=2349:d=0.25,adelay=90|90,afade=t=out:d=0.25,volume=0.2[b];[a][b]amix=inputs=2:normalize=0',
  gloom: 'sine=f=220:d=0.7,vibrato=f=6:d=0.4,afade=t=in:d=0.05,afade=t=out:st=0.2:d=0.5,volume=0.35'
};

// 음성 크기(프레임마다 0~1) — 말할 때 들썩이게
async function envelope(cwd, wav, frames) {
  const pcm = await ff(cwd, ['-i', wav, '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], { stdout: true });
  const per = 8000 / FPS, v = [];
  for (let f = 0; f < frames; f++) {
    let s = 0, n = 0;
    for (let i = Math.floor(f * per); i < Math.floor((f + 1) * per) && i * 2 + 1 < pcm.length; i++) { const x = pcm.readInt16LE(i * 2) / 32768; s += x * x; n++; }
    v.push(n ? Math.sqrt(s / n) : 0);
  }
  const peak = Math.max(0.02, ...v.map((x, i) => (i % 3 === 0 ? x : 0)));
  let sm = 0; return v.map((x) => (sm = sm * 0.55 + Math.min(1, x / peak) * 0.45));
}

// ---- 효과 그림(SVG, 프레임마다) ----
const rnd = (seed) => { let s = seed * 9301 + 49297; return () => ((s = (s * 9301 + 49297) % 233280) / 233280); };
const heart = (x, y, s, o, rot) => `<path transform="translate(${x} ${y}) rotate(${rot}) scale(${s})" opacity="${o}" fill="#ff4f8b" stroke="#fff" stroke-width="3" d="M0 18 C-28 -6 -22 -30 0 -16 C22 -30 28 -6 0 18 Z"/>`;
const star = (x, y, r, o, fill = '#ffe14d') => { let p = ''; for (let k = 0; k < 10; k++) { const a = Math.PI / 5 * k - Math.PI / 2, rr = k % 2 ? r * 0.45 : r; p += `${(x + Math.cos(a) * rr).toFixed(1)},${(y + Math.sin(a) * rr).toFixed(1)} `; } return `<polygon points="${p}" fill="${fill}" stroke="#fff" stroke-width="4" opacity="${o}"/>`; };
function overlay(p, t, e, seed) {
  const r = rnd(seed), parts = [];
  if (p.lines && t < 0.7) { // 집중선: 시작 0.7초
    const o = Math.max(0, 1 - t / 0.7) * 0.85, cx = W / 2, cy = H * 0.45;
    for (let k = 0; k < 64; k++) {
      const a = (k / 64) * Math.PI * 2 + r() * 0.05, inner = 520 + r() * 260, w = 5 + r() * 14;
      const x1 = cx + Math.cos(a) * inner, y1 = cy + Math.sin(a) * inner * 1.5, x2 = cx + Math.cos(a) * 1900, y2 = cy + Math.sin(a) * 2600, nx = -Math.sin(a) * w, ny = Math.cos(a) * w;
      parts.push(`<polygon points="${x1},${y1} ${x2 + nx},${y2 + ny} ${x2 - nx},${y2 - ny}" fill="#fff" opacity="${o.toFixed(2)}"/>`);
    }
  }
  if (p.fx.has('hearts')) for (let k = 0; k < 9; k++) {
    const sp = 0.35 + r() * 0.3, ph = r(), life = ((t * sp + ph) % 1);
    parts.push(heart(140 + r() * 800, H * 0.62 - life * 760, 1.6 + r() * 1.6 + e * 0.6, (Math.sin(life * Math.PI) * 0.95).toFixed(2), Math.sin(t * 3 + k) * 18));
  }
  if (p.fx.has('sparkles') || p.fx.has('party')) for (let k = 0; k < 12; k++) {
    const ph = r() * 6.28, tw = (Math.sin(t * 7 + ph) + 1) / 2;
    parts.push(star(80 + r() * 920, 300 + r() * 1000, 14 + tw * 22, (0.25 + tw * 0.75).toFixed(2), k % 3 ? '#fff6b0' : '#ffb3d1'));
  }
  if (p.fx.has('sweat')) for (let k = 0; k < 3; k++) {
    const x = [300, 760, 820][k], y0 = [560, 520, 700][k], fall = ((t * 0.9 + k * 0.33) % 1);
    parts.push(`<path transform="translate(${x} ${y0 + fall * 160}) scale(2.4)" opacity="${(1 - fall).toFixed(2)}" fill="#7fd3ff" stroke="#fff" stroke-width="2.5" d="M0 -22 C10 -6 16 4 16 12 A16 16 0 0 1 -16 12 C-16 4 -10 -6 0 -22 Z"/>`);
  }
  if (p.fx.has('gloom')) {
    const o = Math.min(1, t / 0.5) * 0.55;
    parts.push(`<rect width="${W}" height="${H}" fill="#1a2a6c" opacity="${(o * 0.35).toFixed(2)}"/>`);
    for (let k = 0; k < 16; k++) { const x = 60 + k * 62 + r() * 20, len = 260 + r() * 360; parts.push(`<rect x="${x}" y="120" width="7" height="${len}" fill="#c9d6ff" opacity="${(o * (0.4 + r() * 0.5)).toFixed(2)}"/>`); }
  }
  if (p.fx.has('anger')) {
    const pop = t < 0.25 ? t / 0.25 : 1 + Math.sin(t * 10) * 0.08;
    parts.push(`<g transform="translate(800 430) scale(${(pop * 2.2).toFixed(2)})" fill="none" stroke="#ff2a2a" stroke-width="9" stroke-linecap="round"><path d="M-8 -30 Q-10 -10 -30 -8"/><path d="M8 -30 Q10 -10 30 -8"/><path d="M-8 30 Q-10 10 -30 8"/><path d="M8 30 Q10 10 30 8"/></g>`);
  }
  if (p.fx.has('bonk')) {
    const hit = 0.18;
    if (t > hit - 0.04 && t < hit + 0.08) parts.push(`<rect width="${W}" height="${H}" fill="#fff" opacity="${(1 - Math.abs(t - hit) / 0.08).toFixed(2)}"/>`);
    if (t > hit) {
      const k = Math.min(1, (t - hit) / 0.15);
      parts.push(star(W / 2, 560, 170 * k + Math.sin(t * 20) * 6, 0.95, '#ffd400'));
      parts.push(`<text x="${W / 2}" y="600" font-family="Black Han Sans" font-size="${(150 * k).toFixed(0)}" text-anchor="middle" fill="#ff2a2a" stroke="#fff" stroke-width="10" paint-order="stroke" transform="rotate(-8 ${W / 2} 560)">쾅!</text>`);
      for (let s = 0; s < 4; s++) { const a = t * 5 + s * Math.PI / 2; parts.push(star(W / 2 + Math.cos(a) * 220, 420 + Math.sin(a) * 60, 34, 0.95)); }
    }
  }
  if (p.fx.has('shock') && t < 0.9) parts.push(`<text x="${W - 170}" y="520" font-family="Black Han Sans" font-size="210" text-anchor="middle" fill="#ffe14d" stroke="#222" stroke-width="10" paint-order="stroke" opacity="${Math.max(0, 1 - t / 0.9).toFixed(2)}" transform="rotate(12 ${W - 170} 450)">!?</text>`);
  return parts.length ? Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${parts.join('')}</svg>`) : null;
}
const BEZEL = Buffer.from(`<svg xmlns='http://www.w3.org/2000/svg' width='${W}' height='${H}'><defs><mask id='m'><rect width='${W}' height='${H}' fill='white'/><rect x='70' y='300' width='${W - 140}' height='${H - 600}' rx='60' fill='black'/></mask></defs><rect width='${W}' height='${H}' fill='#111' mask='url(#m)'/><rect x='70' y='300' width='${W - 140}' height='${H - 600}' rx='60' fill='none' stroke='#333' stroke-width='14'/><circle cx='150' cy='380' r='16' fill='#ff2a2a'/><text x='180' y='393' font-family='Black Han Sans' font-size='40' fill='#fff'>LIVE</text></svg>`);
const ease = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);

async function renderScene(dir, s, i, heroName) {
  const sc = s.scenes[i], p = pp.plan(sc, heroName);
  const wav = path.join('audio', `${nn(i)}.wav`);
  const { seconds } = await readJ(path.join(dir, 'audio', `${nn(i)}.json`));
  const dur = seconds + TAIL, frames = Math.round(dur * FPS);
  const env = await envelope(dir, wav, frames);
  const BW = Math.round(W * BIG), BH = Math.round(H * BIG);
  const base = await sharp(path.join(dir, 'images', `${nn(i)}.png`)).resize(BW, BH, { fit: 'cover', position: 'attention' }).removeAlpha().raw().toBuffer();
  const segs = await silences(dir, wav);
  await fs.writeFile(path.join(dir, 'build', `sub-${nn(i)}.ass`), pp.ass({ sc, first: i === 0, topTitle: s.topTitle, seconds, segs, heroName }), 'utf8');
  const r = rnd(i + 7), drift = i % 2 ? 1 : -1;
  const insFiles = sc.insert ? (await fs.readdir(path.join(dir, 'images'))).filter((x) => /^insert-\d+\.png$/.test(x)).sort() : [];
  const ins = await Promise.all(insFiles.map((x) => sharp(path.join(dir, 'images', x)).resize(1000, 1500, { fit: 'cover', position: 'top' }).removeAlpha().raw().toBuffer()));
  const insTo = ins.length ? Math.min(sc.insert.to || 1.8, dur - 0.8) : 0;
  const sfx = p.sfx ? ['-i', `build/sfx/${p.sfx}.wav`] : [];
  const delay = p.fx.has('bonk') ? 150 : 0;
  const af = p.sfx ? `[1:a]apad=pad_dur=${TAIL}[v];[2:a]adelay=${delay}|${delay},volume=0.8[s];[v][s]amix=inputs=2:duration=first:normalize=0[a]` : `[1:a]apad=pad_dur=${TAIL}[a]`;
  const write = async (stdin, buf) => { if (!stdin.write(buf)) await new Promise((ok) => stdin.once('drain', ok)); };
  await ff(dir, ['-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-', '-i', wav, ...sfx,
    '-filter_complex', `[0:v]ass=build/sub-${nn(i)}.ass:fontsdir=build/fonts,format=yuv420p[vo];${af}`, '-map', '[vo]', '-map', '[a]', '-t', dur.toFixed(3),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-c:a', 'aac', '-b:a', '192k', '-ar', '44100', '-ac', '2', `clips/${nn(i)}.mp4`], {
    input: async (stdin) => {
      for (let f = 0; f < frames; f++) {
        const tt = f / FPS, e = env[f] || 0;
        if (tt < insTo) { // 화면 속 장면: 동작 그림을 번갈아(춤처럼) + 휴대폰 테두리, 끝에 번쩍
          const k = Math.floor(tt * 5) % ins.length, IW = 1000, IH = 1500, bob = Math.sin(tt * Math.PI * 5) * 22, zz = 1 + 0.04 * Math.abs(Math.sin(tt * Math.PI * 2.5));
          const cwI = Math.round(IW / zz), chI = Math.round(IH / zz), l = Math.round((IW - cwI) / 2), tp = Math.max(0, Math.min(IH - chI, Math.round((IH - chI) / 2 + bob)));
          const pic = await sharp(ins[k], { raw: { width: IW, height: IH, channels: 3 } }).extract({ left: l, top: tp, width: cwI, height: chI }).resize(W - 140, H - 600, { fit: 'cover', position: 'top' }).png().toBuffer();
          const layers = [{ input: pic, left: 70, top: 300 }, { input: BEZEL }];
          if (insTo - tt < 0.1) layers.push({ input: Buffer.from(`<svg xmlns='http://www.w3.org/2000/svg' width='${W}' height='${H}'><rect width='${W}' height='${H}' fill='#fff' opacity='${(1 - (insTo - tt) / 0.1).toFixed(2)}'/></svg>`) });
          await write(stdin, await sharp({ create: { width: W, height: H, channels: 3, background: '#111' } }).composite(layers).jpeg({ quality: 90 }).toBuffer());
          continue;
        }
        const t = tt - insTo;
        // 확대: 들어올 때 펀치(1.14→1) + 천천히 다가가기 + 말할 때 살짝 / 흔들기·들썩
        let z = 1 + 0.14 * (1 - ease(t / 0.28)) + 0.05 * (t / dur) + 0.018 * e;
        const hitShake = p.fx.has('bonk') ? (t > 0.18 && t < 0.75 ? 1 - (t - 0.18) / 0.57 : 0) : Math.max(0, 1 - t / 0.6);
        const amp = p.shake * hitShake + (sc.tone === 'angry' ? 3 : 0);
        let dx = (r() - 0.5) * 2 * amp + drift * 30 * (t / dur), dy = (r() - 0.5) * 2 * amp - 16 * e;
        if (sc.tone === 'excited' || p.fx.has('party')) dy += Math.sin(t * Math.PI * 4) * 9;
        if (sc.tone === 'whisper' || p.fx.has('gloom')) { dx += Math.sin(t * 1.6) * 8; z += Math.sin(t * 1.2) * 0.008; }
        const cw = Math.round(W / z), ch = Math.round(H / z), left = Math.round((BW - cw) / 2 + dx), top = Math.round((BH - ch) / 2 + dy);
        let img = sharp(base, { raw: { width: BW, height: BH, channels: 3 } }).extract({ left: Math.max(0, Math.min(BW - cw, left)), top: Math.max(0, Math.min(BH - ch, top)), width: cw, height: ch }).resize(W, H);
        const ov = overlay(p, t, e, i * 1000 + 1);
        if (ov) img = sharp(await img.png({ compressionLevel: 0 }).toBuffer()).composite([{ input: ov }]);
        await write(stdin, await img.jpeg({ quality: 90 }).toBuffer());
      }
      stdin.end();
    }
  });
  return { file: path.join(dir, 'clips', `${nn(i)}.mp4`), seconds: dur, fx: [...p.fx], sfx: p.sfx };
}

// ctx: { dir, input:{topic,memo,intro}, hero:{name,persona,look,refFile}, config, runAI, lastJson, heroVoice:{typecastVoiceId,typecastName,typecastRate}, typecastKey, credit, log, progress(stage, done, total) }
export async function runPpShort(ctx) {
  const { dir, input, hero, config, runAI, lastJson, log = () => {}, progress = () => {} } = ctx;
  for (const d of ['images', 'audio', 'clips', 'build/fonts', 'build/sfx', 'build/voice', 'ref', 'voice-cache']) await fs.mkdir(path.join(dir, d), { recursive: true });
  const scriptFile = path.join(dir, 'script.json');

  // 1) 대본
  let s = await readJ(scriptFile);
  if (!s?.scenes?.length) {
    progress('script', 0, 1);
    let last = '';
    for (let t = 1; t <= 3 && !s; t += 1) {
      try {
        const out = await runAI(config, config.engine || 'codex', pp.scriptPrompt({ topic: input.topic, memo: input.memo, intro: input.intro, hero }), { cwd: dir, log: () => {} });
        s = pp.normalizeScript(lastJson(out), { hero, intro: input.intro, heroVoice: ctx.heroVoice });
      } catch (e) { last = e.message; log(`  대본 다시 받기(${t}/3): ${e.message}`); }
    }
    if (!s) throw new Error(`대본을 만들지 못했습니다: ${last}`);
    await writeJ(scriptFile, s);
    log(`대본: ${s.title} · 장면 ${s.scenes.length}개 · 조연 ${Object.keys(s.cast).filter((n) => n !== hero.name).join(', ') || '없음'}`);
  }
  // 빠박이 목소리는 지금 설정(롱폼과 같은 목소리)으로 맞춘다 — 바뀌었으면 그 장면 음성을 다시 만든다
  s.cast[hero.name] = { ...(s.cast[hero.name] || {}), ...ctx.heroVoice };
  await writeJ(scriptFile, s);

  // 2) 그림(한 번에 5장씩, 3번까지 다시) + 화면 속 장면
  await fs.copyFile(hero.refFile, path.join(dir, 'ref', 'hero.png'));
  const jobs = s.scenes.map((sc, i) => ({ file: `images/${nn(i)}.png`, prompt: pp.imagePrompt(s, sc, hero), ref: true }));
  if (s.insert && s.scenes.some((sc) => sc.insert)) s.insert.poses.forEach((pose, k) => jobs.push({ file: `images/insert-${k + 1}.png`, prompt: pp.insertPrompt(s.insert, pose), ref: false }));
  for (let pass = 1; pass <= 3; pass++) {
    const todo = [];
    for (const j of jobs) if (!(await validPng(path.join(dir, j.file)))) todo.push(j);
    progress('images', jobs.length - todo.length, jobs.length);
    if (!todo.length) break;
    log(`그림 ${todo.length}장 남음 (시도 ${pass}/3)`);
    for (let k = 0; k < todo.length; k += 5) {
      const batch = todo.slice(k, k + 5);
      const prompt = [
        `내장 image_gen.imagegen 도구를 이용해 아래 ${batch.length}개 이미지를 각각 한 장씩 생성한다. 한 줄이 이미지 한 장이다. 세로(portrait, 1024x1536) 비율로 만든다. 첨부한 참조 이미지(캐릭터 시트)의 주인공 ${hero.name}을 그대로 유지한다(화면 속 장면 그림에는 주인공을 넣지 않는다).`,
        '도구가 생성한 실제 이미지 파일을 지정된 경로에 PNG로 복사한다. 대체 이미지, 코드로 그린 그림, 빈 파일을 쓰지 않는다.',
        '현재 작업 폴더 밖의 파일은 수정하지 않는다. 참조 이미지 파일은 덮어쓰지 않는다. 도구를 사용할 수 없거나 생성에 실패하면 실패를 보고하고 중단한다.',
        ...batch.map((j) => `${j.file}: ${j.prompt}`)
      ].join('\n');
      await runAI(config, 'codex', prompt, { cwd: dir, log: () => {}, images: [path.join(dir, 'ref', 'hero.png')] }).catch((e) => log(`  그림 오류: ${e.message}`));
      let done = 0; for (const j of jobs) if (await validPng(path.join(dir, j.file))) done++;
      progress('images', done, jobs.length);
    }
  }
  const missing = [];
  for (const j of jobs) if (!(await validPng(path.join(dir, j.file)))) missing.push(j.file.replace('images/', ''));
  if (missing.filter((f) => !f.startsWith('insert')).length) throw new Error(`그림을 다 만들지 못했습니다: ${missing.join(', ')} — 다시 하기를 누르면 남은 것만 만듭니다`);
  if (missing.length) { log('화면 속 장면 그림을 못 만들어 그 부분은 빼고 만듭니다'); s.scenes.forEach((sc) => delete sc.insert); await writeJ(scriptFile, s); }

  // 3) 목소리(타입캐스트, 인물마다). 장면 음성의 목소리가 대본과 다르면 다시 만든다
  if (!ctx.typecastKey) throw new Error('타입캐스트 API 키가 없습니다. 설정 → API 키에서 넣어 주세요');
  for (const [i, sc] of s.scenes.entries()) {
    progress('voice', i, s.scenes.length);
    const c = s.cast[sc.who] || s.cast[hero.name];
    const wavF = path.join(dir, 'audio', `${nn(i)}.wav`), metaF = path.join(dir, 'audio', `${nn(i)}.json`);
    const meta = await readJ(metaF);
    if (existsSync(wavF) && meta?.voice === c.typecastVoiceId && meta?.text === sc.text) continue;
    await unlinkIf(wavF); await unlinkIf(metaF);
    const tts = { provider: 'typecast', typecastApiKey: ctx.typecastKey, typecastVoiceId: c.typecastVoiceId, rate: c.typecastRate || '+10%', log: () => {} };
    const v = await buildVoice({ lines: [{ text: sc.text, tone: sc.tone }] }, i + 1, path.join(dir, 'build', 'voice'), path.join(dir, 'voice-cache'), tts, () => {});
    await fs.copyFile(v.voice, wavF);
    await writeJ(metaF, { seconds: v.seconds, voice: c.typecastVoiceId, text: sc.text });
  }
  log(`목소리: ${Object.entries(s.cast).map(([n, c]) => `${n}=${c.typecastName || c.typecastVoiceId}`).join(', ')}`);

  // 4) 움직이는 만화 렌더 → 합치기(-14 LUFS)
  for (const f of pp.FONT_FILES) await fs.copyFile(path.join(HERE, 'assets', 'fonts', f), path.join(dir, 'build', 'fonts', f));
  for (const [k, f] of Object.entries(SFX)) if (!existsSync(path.join(dir, 'build', 'sfx', `${k}.wav`))) await ff(dir, ['-f', 'lavfi', '-i', f, '-ac', '2', '-ar', '44100', `build/sfx/${k}.wav`]);
  const clips = []; let seconds = 0;
  for (let i = 0; i < s.scenes.length; i++) {
    progress('render', i, s.scenes.length);
    const c = await renderScene(dir, s, i, hero.name);
    clips.push(c.file); seconds += c.seconds;
  }
  await joinScenes(clips, path.join(dir, 'build'), path.join(dir, 'final.mp4'), log);

  // 5) 업로드 문구·결과
  await fs.writeFile(path.join(dir, '업로드-제목·설명.txt'), pp.uploadText(s, ctx.credit || ''), 'utf8');
  const result = { kind: 'ppshort', topic: input.topic, title: s.upload?.youtubeTitle || s.title, scenes: s.scenes.length, seconds: Math.round(seconds), createdAt: new Date().toISOString() };
  const old = await readJ(path.join(dir, 'meta.json'));
  await writeJ(path.join(dir, 'meta.json'), { ...result, ...(old?.uploaded ? { uploaded: old.uploaded } : {}) });
  for (const f of await fs.readdir(path.join(dir, 'clips')).catch(() => [])) await unlinkIf(path.join(dir, 'clips', f));
  progress('done', 1, 1);
  return result;
}
