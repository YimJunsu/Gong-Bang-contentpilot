// 롱폼 한 편 만들기: 뼈대 → 대본(챕터별, 말투 검수) → 장면 → 그림 → 음성 → 장면 클립 → 합치기 → 제목·썸네일.
// 단계마다 폴더 안에 산출물을 남기고, 이미 있는 것은 건너뛴다(서버가 꺼져도 같은 폴더로 이어서 만들 수 있다). 설계: docs/superpowers/specs/2026-12-03-롱폼-design.md
import fs from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { buildVoice, chunkCaptions, markEmphasis, duration, joinScenes } from './video.mjs';
import * as lf from './longform.mjs';
import { renderSceneClip, mixBgm, renderThumbnail, ensureFont, SCENE_TAIL } from './longform-render.mjs';
import { uploadText, UPLOAD_TXT } from './shorts-kinds.mjs';

const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
const BGM_EXT = /\.(mp3|wav|m4a|ogg|flac)$/i;
const readJ = async (file, fallback = null) => { try { return JSON.parse((await fs.readFile(file, 'utf8')).replace(/^﻿/, '')); } catch { return fallback; } };
const writeJ = (file, value) => fs.writeFile(file, JSON.stringify(value, null, 2), 'utf8');
const nn = (i) => String(i + 1).padStart(2, '0');

// 동시에 limit개씩 돌린다. 하나라도 실패하면 나머지를 기다린 뒤 첫 오류를 던진다
async function pool(items, limit, work) {
  let next = 0, failure = null;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length && !failure) {
      const i = next; next += 1;
      try { await work(items[i], i); } catch (e) { failure ||= e; }
    }
  }));
  if (failure) throw failure;
}
const validPng = async (file) => {
  const buf = await fs.readFile(file).catch(() => null);
  return Boolean(buf && buf.length > 50_000 && buf.subarray(0, 8).equals(PNG));
};

// 챕터 하나: 쓰기 → 말투 검수·다듬기(최대 2번) → 낭독 편집(한 번, 결과가 더 나쁘면 버린다). ask(prompt, what)가 JSON을 돌려준다
export async function composeChapter({ ask, lf, outline, index, voice, hero, memo, summaries = [], facts = [], log = () => {} }) {
  const n = index + 1;
  const clean = (v) => String(v || '').replace(/\s+/g, ' ').trim();
  const insights = (outline.insights || []).filter((f) => outline.chapters[index].insight_ids?.includes(f.id));
  const raw = await ask(lf.chapterPrompt({ outline, index, voice, hero, memo, summaries, facts }), `대본 ${n}`);
  let text = clean(raw.text);
  if (!text) throw new Error(`대본 ${n}: 본문이 비어 있습니다`);
  const last = index === outline.chapters.length - 1;
  const opts = { subject: hero.name, needOutro: last }; // 이름 반복 검사 · 마지막 챕터는 아웃트로 필수
  let report = lf.toneReport(text, voice, opts);
  const short = (r) => r.problems.map((p) => p.split(/[.(]/)[0]).join(' · ');
  for (let round = 1; round <= 2 && !report.ok; round += 1) {
    log(`  말투 검수 ${report.problems.length}건 → 다듬기 ${round}/2: ${short(report)}`);
    const next = clean((await ask(lf.fixPrompt({ text, problems: report.problems, voice, memo, insights }), `대본 ${n} 다듬기`)).text);
    if (next) { text = next; report = lf.toneReport(text, voice, opts); }
  }
  // 낭독 편집: 소리 내어 읽는 편집자가 어색한 곳(연결·반복·직역투·아웃트로)만 고친다. 분량이 크게 바뀌거나 검수 결과가 나빠지면 원본 유지
  let polished = false;
  try {
    const pol = await ask(lf.polishPrompt({ text, voice, memo, last, hero, insights }), `대본 ${n} 낭독 편집`);
    const cand = clean(pol.text);
    if (cand) {
      const r2 = lf.toneReport(cand, voice, opts);
      const sizeOk = Math.abs(lf.charCount(cand) - lf.charCount(text)) <= lf.charCount(text) * 0.25;
      if (sizeOk && r2.problems.length <= report.problems.length) { text = cand; report = r2; polished = true; log(`  낭독 편집 반영: ${(pol.changes || []).slice(0, 3).join(' / ')}`); }
      else log('  낭독 편집 결과가 더 나쁘거나 분량이 크게 달라져 원본을 유지합니다');
    }
  } catch (e) { log(`  낭독 편집을 건너뜁니다: ${e.message}`); }
  return { text, report, polished, summary: String(raw.summary || '').trim(), facts: (Array.isArray(raw.facts) ? raw.facts : []).map(String).slice(0, 6) };
}

// ctx: { dir, input:{topic,chip,length,voice,memo}, hero:{name,persona,look,refFile}, config, runAI, lastJson, tts, log, progress(status) }
export async function runLongform(ctx) {
  const { dir, input, hero, config, runAI, lastJson, log } = ctx;
  const lc = config.longform || {};
  const length = lf.lengthKey(input.length), voice = lf.voiceKey(input.voice);
  const L = lf.LENGTHS[length];
  const quiet = () => {};
  let status = (await readJ(path.join(dir, 'status.json'))) || lf.emptyStatus();
  const save = async () => { await writeJ(path.join(dir, 'status.json'), { ...status, updatedAt: new Date().toISOString() }); ctx.progress?.(status); };
  const stage = async (name, done = 0, total = 0) => { status.stage = name; status.done = done; status.total = total; await save(); };
  const warn = async (text) => { log(`주의: ${text}`); status.warnings = [...(status.warnings || []), text].slice(-30); await save(); };
  for (const d of ['script', 'scenes', 'images', 'audio', 'clips', 'ref', path.join('build', 'voice')]) await fs.mkdir(path.join(dir, d), { recursive: true });

  // AI에게 묻고 JSON 하나를 받는다(받지 못하면 한 번 더)
  const ask = async (prompt, what) => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const parsed = lastJson(await runAI(config, 'codex', prompt, { cwd: dir, log: quiet }));
      if (parsed) return parsed;
      log(`  ${what}: AI 답에서 JSON을 찾지 못해 다시 요청합니다`);
    }
    throw new Error(`${what}: AI 결과에서 JSON을 찾지 못했습니다`);
  };

  // 1) 뼈대
  await stage('outline');
  let outline = await readJ(path.join(dir, 'outline.json'));
  if (!outline) {
    const researchFile = path.join(dir, 'research.json');
    let research = await readJ(researchFile);
    if (!research) {
      log('이야기와 연결할 의외의 사실·출처 조사 중');
      try { research = lf.validateResearch(await ask(lf.researchPrompt({ topic: input.topic }), '사실 조사')); }
      catch (e) { research = { insights: [] }; await warn(`사실 조사 실패(${e.message}) — 일반 사실을 추가하지 않습니다`); }
      await writeJ(researchFile, { ...research, researchedAt: new Date().toISOString() });
    }
    const insights = lf.validateResearch(research).insights;
    if (!insights.length) await warn('출처 자료를 갖춘 사실이 없어 이번 편은 현실 풍자 이야기로만 만듭니다');
    log('뼈대 짜는 중');
    outline = lf.validateOutline(await ask(lf.outlinePrompt({ topic: input.topic, length, voice, hero, memo: input.memo, insights }), '뼈대'), L.chapters, insights);
    outline.chapters.forEach((c) => { c.chars = Math.round(L.chars / L.chapters); }); // 분량은 AI 값이 아니라 길이표로
    outline.topic = input.topic;
    await writeJ(path.join(dir, 'outline.json'), outline);
  }
  log(`뼈대: ${outline.chapters.map((c) => c.title).join(' / ')}`);

  // 2) 대본: 챕터를 차례로 쓰고, 말투 검수에 걸리면 걸린 곳만 고쳐 다시 쓴다(최대 2번), 마지막에 낭독 편집을 한 번(composeChapter)
  await stage('script', 0, outline.chapters.length);
  const chapters = [];
  for (const [i, ch] of outline.chapters.entries()) {
    const file = path.join(dir, 'script', `${nn(i)}.json`);
    let saved = await readJ(file);
    if (!saved) {
      log(`대본 ${i + 1}/${outline.chapters.length}: ${ch.title}`);
      const done = await composeChapter({ ask, lf, outline, index: i, voice, hero, memo: input.memo, summaries: chapters.map((c) => c.summary), facts: chapters.flatMap((c) => c.facts).slice(-14), log });
      if (!done.report.ok) await warn(`대본 ${i + 1}장 말투 검수 미달 ${done.report.problems.length}건: ${done.report.problems.map((p) => p.split(/[.(]/)[0]).join(' · ')}`);
      const target = ch.chars;
      if (Math.abs(lf.charCount(done.text) - target) > target * 0.4) await warn(`대본 ${i + 1}장 분량 ${lf.charCount(done.text)}자(목표 ${target}자)`);
      saved = { title: ch.title, text: done.text, summary: done.summary, facts: done.facts, problems: done.report.problems, ratio: done.report.ratio, avgLen: done.report.avgLen, numberDensity: done.report.numberDensity, polished: done.polished };
      await writeJ(file, saved);
    }
    chapters.push(saved);
    await stage('script', i + 1, outline.chapters.length);
  }
  const all = chapters.map((c) => c.text).join(' ');
  const whole = lf.toneReport(all, voice, { minNumbersPer1000: 8, subject: hero.name, needOutro: true });
  status.tone = { chars: whole.chars, sentences: whole.sentences, avgLen: whole.avgLen, plain: Number(whole.ratio.plain.toFixed(2)), numberDensity: whole.numberDensity, ok: whole.ok };
  log(`대본 ${whole.chars}자 · 문장 ${whole.sentences}개 · 평균 ${whole.avgLen}자 · ~다 ${Math.round(whole.ratio.plain * 100)}% · 숫자 ${whole.numberDensity}개/1천자`);
  await fs.writeFile(path.join(dir, 'script.md'), `# ${outline.title || input.topic}\n\n${chapters.map((c) => `## ${c.title}\n\n${lf.splitSentences(c.text).join('\n')}`).join('\n\n')}\n`, 'utf8');

  // 3) 장면: 문장 번호 범위만 AI가 정하고 나레이션은 원문 그대로 붙인다
  await stage('scenes');
  let scenes = await readJ(path.join(dir, 'scenes.json'));
  if (!scenes) {
    scenes = [];
    const range = [Math.max(1, Math.ceil(L.scenes[0] / L.chapters)), Math.max(2, Math.ceil(L.scenes[1] / L.chapters))];
    for (const [i, c] of chapters.entries()) {
      const file = path.join(dir, 'scenes', `${nn(i)}.json`);
      let part = await readJ(file);
      if (!part) {
        const sentences = lf.splitSentences(c.text);
        let directions = null;
        try { directions = (await ask(lf.scenesPrompt({ chapterTitle: c.title, sentences, hero, cast: outline.cast, range, voice }), `장면 ${i + 1}`)).scenes; } catch (e) { await warn(`장면 ${i + 1}장 나누기 실패(${e.message}) — 글자 수로 나눕니다`); }
        if (!lf.validateScenes({ scenes: directions }, sentences.length)) await warn(`장면 ${i + 1}장: AI의 장면 나누기가 맞지 않아 글자 수로 나눴습니다`);
        part = lf.buildScenes(sentences, directions, i);
        await writeJ(file, part);
      }
      scenes.push(...part);
    }
    scenes.forEach((s, i) => { s.index = i; });
    await writeJ(path.join(dir, 'scenes.json'), scenes);
  }
  log(`장면 ${scenes.length}개`);

  // 4) 그림: 한 번에 images_per_run장씩, 동시에 image_concurrency개. 빠진 장은 두 번까지 다시 요청, 그래도 없으면 이웃 장면 그림을 쓴다
  await fs.copyFile(hero.refFile, path.join(dir, 'ref', 'hero.png'));
  const imageFile = (i) => path.join(dir, 'images', lf.sceneFile(i));
  const missing = async () => { const list = []; for (const s of scenes) if (!(await validPng(imageFile(s.index)))) list.push(s.index); return list; };
  const perRun = Math.max(1, Number(lc.images_per_run) || 4), conc = Math.max(1, Number(lc.image_concurrency) || 2);
  for (let pass = 1; pass <= 3; pass += 1) {
    const todo = await missing();
    await stage('images', scenes.length - todo.length, scenes.length);
    if (!todo.length) break;
    if (pass > 1) log(`그림 ${todo.length}장이 비어 다시 요청합니다(${pass}/3)`);
    const batches = [];
    for (let k = 0; k < todo.length; k += perRun) batches.push(todo.slice(k, k + perRun));
    await pool(batches, conc, async (batch) => {
      const prompt = [
        `내장 image_gen.imagegen 도구를 이용해 아래 ${batch.length}개 이미지를 각각 한 장씩 생성한다. 한 줄이 이미지 한 장이다. 첨부한 참조 이미지(캐릭터 시트)의 주인공 ${hero.name}을 그대로 유지한다.`,
        '도구가 생성한 실제 이미지 파일을 지정된 경로에 PNG로 복사한다. 대체 이미지, 코드로 그린 그림, 빈 파일을 쓰지 않는다.',
        '현재 작업 폴더 밖의 파일은 수정하지 않는다. 참조 이미지 파일은 덮어쓰지 않는다. 도구를 사용할 수 없거나 생성에 실패하면 실패를 보고하고 중단한다.',
        ...batch.map((i) => `images/${lf.sceneFile(i)}: ${lf.imagePrompt(scenes[i], hero, outline.cast)}`)
      ].join('\n');
      log(`그림 만드는 중: ${batch.map((i) => i + 1).join(', ')}번 장면`);
      await runAI(config, 'codex', prompt, { cwd: dir, log: quiet, images: [path.join(dir, 'ref', 'hero.png')] }).catch((e) => log(`  그림 요청 오류: ${e.message}`));
      await stage('images', scenes.length - (await missing()).length, scenes.length);
    });
  }
  const stillMissing = await missing();
  for (const i of stillMissing) {
    const near = [...Array(scenes.length).keys()].sort((a, b) => Math.abs(a - i) - Math.abs(b - i)).find((k) => k !== i && !stillMissing.includes(k));
    if (near === undefined) throw new Error('장면 그림을 하나도 만들지 못했습니다. 이미지 생성 한도나 로그인 상태를 확인하세요');
    await fs.copyFile(imageFile(near), imageFile(i));
    await warn(`장면 ${i + 1} 그림을 만들지 못해 ${near + 1}번 그림으로 대신했습니다`);
  }

  // 5) 음성: 장면마다(문장별 감정·미세한 높낮이 변화는 buildVoice가 처리) 한 번에 한 장면씩
  await stage('voice', 0, scenes.length);
  const lineTone = (s, text, k, n) => (s.tone === 'emphasis' ? ((s.emphasis ? text.includes(s.emphasis) : k === n - 1) ? 'emphasis' : 'normal') : s.tone);
  for (const s of scenes) {
    const wav = path.join(dir, 'audio', lf.sceneFile(s.index, 'wav'));
    const meta = path.join(dir, 'audio', lf.sceneFile(s.index, 'json'));
    if (!(existsSync(wav) && existsSync(meta))) {
      const v = await buildVoice({ lines: s.lines.map((text, k) => ({ text, tone: lineTone(s, text, k, s.lines.length) })) }, s.index + 1, path.join(dir, 'build', 'voice'), path.join(dir, 'voice-cache'), { ...ctx.tts, log }, quiet);
      await fs.copyFile(v.voice, wav);
      await writeJ(meta, { seconds: await duration(wav), parts: v.parts.map((p) => ({ start: p.start, end: p.end, text: p.text, tone: p.tone, words: p.words })) });
    }
    await stage('voice', s.index + 1, scenes.length);
  }

  // 6) 장면 클립(켄번스 + 자막). 한 번에 2개씩 — 화면 확대가 무거워서 더 늘리지 않는다
  await stage('clips', 0, scenes.length);
  await ensureFont(dir); // 동시에 만드는 클립들이 같은 파일을 동시에 복사하지 않게 미리 한 번
  let clipsDone = 0;
  await pool(scenes, 2, async (s) => {
    const out = path.join(dir, 'clips', lf.sceneFile(s.index, 'mp4'));
    if (!((await fs.stat(out).catch(() => null))?.size > 0)) {
      const a = await readJ(path.join(dir, 'audio', lf.sceneFile(s.index, 'json')));
      const cues = a.parts.flatMap((p) => chunkCaptions(p.text, p.words, p.end - p.start, 20)
        .map((c) => ({ start: p.start + c.start, end: p.start + c.end, text: markEmphasis(c.text, s.emphasis ? `*${s.emphasis}*` : '') })));
      await renderSceneClip(dir, { index: s.index, seconds: a.seconds, cues, log });
    }
    clipsDone += 1;
    await stage('clips', clipsDone, scenes.length);
  });

  // 7) 합치기 + BGM(사용자가 둔 곡이 있을 때만)
  await stage('join');
  const clipFiles = scenes.map((s) => path.join(dir, 'clips', lf.sceneFile(s.index, 'mp4')));
  const plain = path.join(dir, 'build', 'final-nobgm.mp4');
  await joinScenes(clipFiles, path.join(dir, 'build'), plain, quiet);
  let seconds = await duration(plain);
  const final = path.join(dir, 'final.mp4');
  const bgmRoot = path.resolve(lc.bgm_dir || path.join(path.dirname(fileURLToPath(import.meta.url)), 'assets', 'bgm'));
  const music = ['dry', 'tension', 'reflective'].includes(outline.music) ? outline.music : 'dry';
  const moodDir = path.join(bgmRoot, music);
  const tracks = (d) => existsSync(d) ? readdirSync(d, { withFileTypes: true }).filter((f) => f.isFile() && BGM_EXT.test(f.name)).map((f) => f.name).sort() : [];
  const moodTracks = tracks(moodDir);
  const bgmDir = moodTracks.length ? moodDir : bgmRoot;
  const bgms = lc.bgm !== false ? (moodTracks.length ? moodTracks : tracks(bgmRoot)) : [];
  let musicFile = '', musicCredit = '';
  if (bgms.length) {
    const pick = bgms[parseInt(createHash('sha1').update(input.topic).digest('hex').slice(0, 6), 16) % bgms.length];
    musicFile = pick;
    const musicMeta = await readJ(path.join(bgmDir, `${path.parse(pick).name}.json`));
    musicCredit = typeof musicMeta?.credit === 'string' ? musicMeta.credit.trim().slice(0, 2000) : '';
    log(`BGM: ${pick}`);
    const db = Number(lc.bgm_volume_db ?? -20);
    await mixBgm(dir, plain, path.join(bgmDir, pick), { db: Number.isFinite(db) ? Math.min(0, Math.max(-50, db)) : -20, seconds, out: final, log });
  } else {
    await fs.copyFile(plain, final);
    if (lc.bgm !== false) await warn('BGM용 곡이 없습니다. assets/bgm에 사용 가능한 음원을 넣으면 다음 생성부터 합성합니다.');
  }
  seconds = await duration(final);
  log(`합치기 완료: ${lf.mmss(seconds)} (${scenes.length}장면)`);

  // 8) 제목·썸네일·설명
  await stage('meta');
  let m = null;
  try { m = await ask(lf.metaPrompt({ topic: input.topic, outline, chapterTitles: chapters.map((c) => c.title) }), '제목'); } catch (e) { await warn(`제목·썸네일 문구 생성 실패(${e.message}) — 주제로 대신합니다`); }
  const titles = (Array.isArray(m?.titles) ? m.titles : []).map((t) => String(t).trim()).filter(Boolean);
  const title = titles[Math.min(Math.max(0, Number(m?.pick) || 0), Math.max(0, titles.length - 1))] || outline.title || input.topic;
  const thumbLines = (Array.isArray(m?.thumb_lines) ? m.thumb_lines : []).map((t) => String(t).trim()).filter(Boolean).slice(0, 2);
  const strong = scenes.findIndex((s, i) => i >= scenes.length * 0.3 && /despair|shock|cry|tear|panic|scream|angry|stunned|horror|terrif|devastat|sweat/i.test(s.emotion));
  const thumbScene = strong >= 0 ? strong : Math.floor(scenes.length * 0.6);
  const thumbOut = path.join(dir, 'thumbnail.png');
  await renderThumbnail(dir, { image: imageFile(thumbScene), lines: thumbLines.length ? thumbLines : [title.slice(0, 10), title.slice(10, 20)].filter(Boolean), badge: String(m?.badge || '').slice(0, 24), chromePath: ctx.tts.chromePath, out: thumbOut });
  let thumbnail = 'thumbnail.png';
  if ((await fs.stat(thumbOut)).size > 1_900_000) { // 유튜브 썸네일은 2MB까지
    const sharp = (await import('sharp')).default;
    await sharp(thumbOut).jpeg({ quality: 92 }).toFile(path.join(dir, 'thumbnail.jpg'));
    thumbnail = 'thumbnail.jpg';
  }
  const starts = []; let acc = 0;
  for (const s of scenes) {
    if (starts[s.chapter] === undefined) starts[s.chapter] = acc;
    acc += ((await readJ(path.join(dir, 'audio', lf.sceneFile(s.index, 'json'))))?.seconds || 0) + SCENE_TAIL;
  }
  const hashtags = (Array.isArray(m?.hashtags) ? m.hashtags : []).map(String);
  const usedInsightIds = new Set(outline.chapters.flatMap((c) => c.insight_ids || []));
  const insights = (outline.insights || []).filter((f) => usedInsightIds.has(f.id));
  const description = lf.descriptionText({ summary: String(m?.summary || outline.logline || ''), chapters, starts, hashtags: [], insights, musicCredit });
  await fs.writeFile(path.join(dir, UPLOAD_TXT), uploadText({ uploadTitle: title, description: description.trim(), hashtags }), 'utf8');
  const result = {
    kind: 'longform', topic: input.topic, title, titles, description: description.trim(), hashtags, seconds: Math.round(seconds), scenes: scenes.length,
    thumbnail, chapters: chapters.map((c, i) => ({ title: c.title, start: Math.round(starts[i] || 0) })), hero: hero.name, voice, length,
    tone: status.tone, warnings: status.warnings || [], createdAt: new Date().toISOString(),
    insights, music: musicFile ? { mood: music, file: musicFile, credit: musicCredit } : null
  };
  await writeJ(path.join(dir, 'meta.json'), result);

  // 끝났으니 다시 만들 수 있는 중간 파일은 지운다(장면 클립·음성 조각만 합쳐도 수백 MB)
  await fs.rm(path.join(dir, 'build'), { recursive: true, force: true });
  await fs.rm(path.join(dir, 'clips'), { recursive: true, force: true });
  status.stage = 'done'; status.done = status.total = 0; status.finishedAt = new Date().toISOString();
  await save();
  return { dir, video: final, title, seconds: result.seconds, warnings: result.warnings };
}
