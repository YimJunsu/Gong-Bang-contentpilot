import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import ffmpeg from 'ffmpeg-static';
import { mixBgm } from './longform-render.mjs';
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'babaki-audio-'));
const run = (args) => execFileSync(ffmpeg, ['-hide_banner','-loglevel','error','-y',...args], {windowsHide:true});
try {
  const input = path.join(dir,'voice.mp4'), music = path.join(dir,'music.wav'), out = path.join(dir,'out.mp4');
  run(['-f','lavfi','-i','color=black:s=32x32:r=10:d=6','-f','lavfi','-i','sine=frequency=300:sample_rate=44100:duration=6','-af',"volume='if(lt(t,3),1,0)':eval=frame",'-c:v','libx264','-c:a','aac','-t','6',input]);
  run(['-f','lavfi','-i','sine=frequency=1000:sample_rate=44100:duration=6',music]);
  await mixBgm(dir,input,music,{db:-20,seconds:6,out,log:()=>{}});
  const pcm = run(['-i',out,'-vn','-ac','1','-ar','44100','-f','s16le','-']);
  const level = (start,end,frequency=1000) => {
    let real=0,imag=0,n=0;
    for (let i=Math.floor(start*44100);i<Math.floor(end*44100);i++) {
      const sample=pcm.readInt16LE(i*2)/32768, phase=2*Math.PI*frequency*i/44100;
      real+=sample*Math.cos(phase); imag+=sample*Math.sin(phase); n++;
    }
    return Math.hypot(real,imag)/n;
  };
  const speaking = level(1,2), silence = level(3.2,3.7);
  assert.ok(speaking < silence*0.8, `말할 때 BGM이 충분히 줄지 않음: ${speaking/silence}`);
  assert.ok(silence>0.0001, '무음 구간에서도 BGM이 남아야 한다');
  assert.ok(level(1,2,300)>speaking*8, '나레이션이 BGM보다 뚜렷해야 한다');
  console.log(`BGM ducking ok: speaking/silence=${(speaking/silence).toFixed(2)}`);
} finally { await fs.rm(dir,{recursive:true,force:true}); }
