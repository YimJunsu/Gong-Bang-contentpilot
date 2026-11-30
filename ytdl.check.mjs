import assert from 'node:assert/strict';
import { youtubeUrl, extractArgs } from './ytdl.mjs';

assert.ok(youtubeUrl('https://youtu.be/dblLC2fqLXY') && youtubeUrl('https://www.youtube.com/watch?v=x') && youtubeUrl('https://www.youtube.com/shorts/x'));
assert.ok(!youtubeUrl('https://evil.com/youtube.com/watch?v=x') && !youtubeUrl('file:///c:/x'));
// mp3·mp4 추출기: 형식별 yt-dlp 인자, 파일 경로만 출력, 재생목록 아님
{
  const a3 = extractArgs('https://youtu.be/x', 'mp3', 'D:\\dl');
  assert.ok(a3.includes('-x') && a3[a3.indexOf('--audio-format') + 1] === 'mp3' && a3.includes('--no-playlist'));
  assert.equal(a3[a3.indexOf('--print') + 1], 'after_move:filepath');
  const a4 = extractArgs('https://youtu.be/x', 'mp4', 'D:\\dl');
  assert.ok(!a4.includes('-x') && a4[a4.indexOf('--merge-output-format') + 1] === 'mp4');
  assert.ok(a4[a4.indexOf('-o') + 1].startsWith('D:\\dl'));
}
console.log('ytdl ok');
