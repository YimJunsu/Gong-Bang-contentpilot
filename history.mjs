// 글 기록: 블로그 폴더의 글기록.json. 글 폴더는 드라이브 용량 때문에 사용자가 지운다(2026-12-29) —
// 폴더가 없어져도 무엇을 썼는지 남겨 중복 글을 막고 예전 글로 링크를 건다. 제목·주소 같은 글자만 담아 수백 편이어도 100KB 안팎이다.
import { existsSync, readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { similarPost } from './shortents.mjs';

export const HISTORY_FILE = '글기록.json';
const squash = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

// 파일이 없으면 빈 기록. 깨졌으면 멈춘다 — 빈 기록으로 덮어쓰면 지워진 글의 흔적이 사라진다
export function readHistory(root) {
  const file = path.join(root, HISTORY_FILE);
  if (!existsSync(file)) return [];
  let raw;
  try { raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { throw new Error(`${HISTORY_FILE}을 읽지 못했습니다(형식 오류)`); }
  if (!Array.isArray(raw?.posts)) throw new Error(`${HISTORY_FILE}에 posts 목록이 없습니다`);
  return raw.posts.filter((p) => p?.title);
}

// 새로 본 글을 기록에 합친다. 기록에서 빼는 일은 없다.
// 같은 글 = 주소가 같거나, 글 폴더가 같거나, 제목이 같다(주소가 서로 다르면 제목이 같아도 다른 글)
export function mergeHistory(old, seen) {
  const posts = old.map((p) => ({ ...p }));
  for (const s of seen) {
    if (!s?.title) continue;
    const next = Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined && v !== null && v !== ''));
    const hit = (next.link && posts.find((p) => p.link === next.link))
      || (next.folder && posts.find((p) => p.folder === next.folder))
      || posts.find((p) => squash(p.title) === squash(next.title) && !(p.link && next.link) && (!p.blog || !next.blog || p.blog === next.blog));
    if (!hit) { posts.push(next); continue; }
    const { date, ...rest } = next;
    Object.assign(hit, rest);
    if (date && (!hit.date || (next.link && hit.date !== date))) hit.date = date; // 발행일이 만든 날보다 정확하다
  }
  return posts.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
}

export async function writeHistory(root, posts) {
  const file = path.join(root, HISTORY_FILE);
  const tmp = `${file}.tmp`;
  await fs.writeFile(tmp, JSON.stringify({ note: '공방이 자동으로 적는 글 기록. 글 폴더는 지워도 되지만 이 파일은 지우지 마세요.', posts }, null, 1));
  await fs.rename(tmp, file);
}

// 겹칠 수 있는 글: 겹치는 낱말이 많은 순. 정말 같은 글인지는 글 쓰는 AI가 제목을 보고 판단한다
export function similarPosts(topic, posts, max = 10) {
  return posts.map((p) => ({ p, n: similarPost(topic, [{ title: p.title, path: '' }])?.shared || 0 }))
    .filter((x) => x.n).sort((a, b) => b.n - a.n).slice(0, max).map(({ p, n }) => ({ ...p, shared: n }));
}

// 글쓰기 지시. 사용자가 상품을 직접 고른 글(stop=false)은 겹쳐도 멈추지 않는다
export function historyNotes(similar, { stop = true } = {}) {
  const line = (p) => `  · ${p.date || '날짜 모름'} ${p.title}${p.link ? ` — ${p.link}` : ''}`;
  return [
    '이미 쓴 글 확인(글 폴더는 용량 때문에 지워진다. 폴더가 없다고 안 쓴 글이 아니다. 블로그 규칙의 중복 확인보다 이 지시가 우선한다):',
    similar.length ? `- 이 주제와 겹칠 수 있는 글:\n${similar.map(line).join('\n')}` : `- 제목이 비슷한 글은 없다. ${HISTORY_FILE}이 있으면 같은 뜻의 다른 표현도 한 번 찾아본다.`,
    stop
      ? '- 같은 대상에 대해 검색한 사람이 같은 답을 얻는 글이 이미 있으면 새로 쓰지 않는다. 자료 조사·이미지 생성·폴더 만들기 전에 `FAIL: 이미 쓴 글과 겹침 — 기존 글 제목 (주소) · 기존 글에서 고칠 점 한 줄`만 출력하고 끝낸다. 요청사항에 겹쳐도 새로 쓰라고 적혀 있으면 계속 쓴다.'
      : '- 사용자가 직접 고른 상품이니 겹쳐도 쓴다. 기존 글과 제목·도입부·소제목을 다르게 한다.',
    '- 대상만 비슷하고 답이 다르면 그대로 쓰고, 주소가 있는 기존 글 중 함께 읽을 만한 1~2개를 링크 카드로 잇는다. 위 목록에 없으면 글기록.json에서 이어 읽을 글을 찾는다. 두 곳에 없는 내 글 주소는 쓰지 않는다.'
  ].join('\n');
}
