// 블로그 폴더(소스) 연결. 공방은 도구이고, 블로그마다 다른 것은 그 블로그 폴더의 gongbang.json에 적는다(2026-12-27 사용자 결정).
// gongbang.json은 없어도 된다 — 그러면 블로그에 매이지 않는 기본값으로 쓴다.
//   { "name": "블로그 이름", "model": "model/착용모델 폴더", "thumbnailNote": "썸네일을 어떻게 만들지 한 구절" }
import { existsSync, readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const SOURCE_FILE = 'gongbang.json';
export const MODEL_GUIDE = '모델-설정.md';
export const DEFAULT_THUMB = '썸네일은 블로그 썸네일 규칙대로 생성 이미지로 만들고';

const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// 파일이 깨졌으면 조용히 기본값으로 넘어가지 않고 error로 알린다(모델·썸네일이 말없이 달라지지 않게)
export function readSource(root) {
  const empty = { linked: false, name: '', thumbnailNote: '', modelDir: '', error: '' };
  const file = root ? path.join(root, SOURCE_FILE) : '';
  if (!file || !existsSync(file)) return empty;
  let raw;
  try { raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return { ...empty, linked: true, error: `${SOURCE_FILE}을 읽지 못했습니다(형식 오류)` }; }
  const out = { ...empty, linked: true, name: text(raw?.name, 40), thumbnailNote: text(raw?.thumbnailNote, 300) };
  const model = text(raw?.model, 200);
  if (model) {
    // 모델 폴더는 블로그 폴더 안쪽만
    const dir = path.resolve(root, model);
    const rel = path.relative(path.resolve(root), dir);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) out.error = `${SOURCE_FILE}의 model은 블로그 폴더 안이어야 합니다`;
    else if (!existsSync(path.join(dir, MODEL_GUIDE))) out.error = `모델 폴더에 ${MODEL_GUIDE}가 없습니다: ${model}`;
    else out.modelDir = dir;
  }
  return out;
}

// 구글 드라이브가 놓이는 곳: 드라이브 글자(G:\내 드라이브 등) 또는 사용자 폴더(미러링)
export function driveBases(home = os.homedir()) {
  const names = ['내 드라이브', 'My Drive'];
  const letters = 'CDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((c) => `${c}:\\`);
  return [...letters, home, path.join(home, 'Google Drive')].flatMap((b) => names.map((n) => path.join(b, n))).filter((d) => existsSync(d));
}

// gongbang.json이 든 폴더 찾기. 드라이브가 클 수 있어 깊이와 개수를 제한한다
export async function findSources(bases, { depth = 3, limit = 500 } = {}) {
  const found = [];
  let seen = 0;
  let level = bases.map((b) => path.resolve(b));
  for (let d = 0; d <= depth && level.length; d += 1) {
    const next = [];
    for (const dir of level) {
      if ((seen += 1) > limit) return found;
      const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
      if (entries.some((e) => e.isFile() && e.name === SOURCE_FILE)) { found.push({ dir, name: readSource(dir).name || path.basename(dir) }); continue; }
      next.push(...entries.filter((e) => e.isDirectory() && !/^[._$]|^node_modules$/.test(e.name)).map((e) => path.join(dir, e.name)));
    }
    level = next;
  }
  return found;
}

// 임시저장 표시는 글 폴더 meta.json에 남긴다 — 다른 PC에서 열어도 이미 저장한 글인지 알 수 있게
const metaPath = (postDir) => path.join(postDir, 'meta.json');
export async function setDraftMark(postDir, mark) {
  const meta = JSON.parse((await fs.readFile(metaPath(postDir), 'utf8')).replace(/^\uFEFF/, ''));
  if (mark) meta.draft = mark; else if (meta.draft === undefined) return; else delete meta.draft;
  await fs.writeFile(metaPath(postDir), JSON.stringify(meta, null, 2));
}

// AI가 글을 끝까지 썼는지: 폴더만 있고 글이 없으면(조사 메모만 남기고 멈춘 경우) 이유를 돌려준다. 문제없으면 ''
export async function unfinishedPost(postDir) {
  const names = await fs.readdir(postDir).catch(() => []);
  const html = names.find((n) => /\.html?$/i.test(n));
  if (!html) return '본문 HTML 파일이 없습니다';
  const body = (await fs.readFile(path.join(postDir, html), 'utf8').catch(() => '')).replace(/<(head|style|script)\b[\s\S]*?<\/\1>/gi, '').replace(/<[^>]*>/g, '');
  if (!body.trim()) return '본문 HTML이 비어 있습니다';
  if (!names.includes('meta.json')) return 'meta.json이 없습니다';
  try { if (!text(JSON.parse((await fs.readFile(metaPath(postDir), 'utf8')).replace(/^\uFEFF/, ''))?.title, 200)) return 'meta.json에 제목이 없습니다'; } catch { return 'meta.json을 읽지 못했습니다(형식 오류)'; }
  return '';
}

// 새로 생긴 폴더 중 이 작업이 만든 것: 작업 기록에 이름이 가장 많이 나온 것 하나.
// 기록에 없으면 고르지 않는다 — 드라이브로 다른 PC의 글이 방금 내려왔을 수 있다.
export function ownFolder(dirs, log) {
  const [a, b] = dirs.map((dir) => ({ dir, n: String(log).split(path.basename(dir)).length - 1 })).sort((x, y) => y.n - x.n);
  return a?.n && a.n > (b?.n || 0) ? a.dir : '';
}
