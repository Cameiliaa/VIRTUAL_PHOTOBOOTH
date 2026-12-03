import { TEMPLATES } from '../src/data/templates';
import { writeFileSync } from 'node:fs';
const data = JSON.stringify(TEMPLATES);
writeFileSync('.frame-check/check.html', `<!doctype html><meta charset="utf-8"><body style="background:#eee7df"><div id="previews" style="display:flex;gap:24px"></div><pre id="result">RUNNING</pre><script>
const templates = ${data};
const image = src => new Promise((resolve,reject)=>{const i=new Image();i.onload=()=>resolve(i);i.onerror=reject;i.src=src});
(async()=>{try {for(const t of templates){
const c=document.createElement('canvas');c.width=t.width;c.height=t.height;const ctx=c.getContext('2d');
const overlay=await image(t.frameImageUrl);ctx.drawImage(overlay,0,0);
for(const s of t.slots){if(s.x+s.width>t.width||s.y+s.height>t.height)throw Error(t.id+' slot out of bounds');if(ctx.getImageData(s.x+s.width/2,s.y+s.height/2,1,1).data[3]!==0)throw Error(t.id+' opaque photo window');}
if(ctx.getImageData(5,5,1,1).data[3]!==255)throw Error(t.id+' missing background');
ctx.clearRect(0,0,c.width,c.height);for(const s of t.slots){ctx.fillStyle='#00ff00';ctx.fillRect(s.x,s.y,s.width,s.height);}ctx.drawImage(overlay,0,0);
for(const s of t.slots){const pixel=ctx.getImageData(s.x+s.width/2,s.y+s.height/2,1,1).data;if(pixel[1]!==255||pixel[3]!==255)throw Error(t.id+' covered photo');}
const exported=await image(c.toDataURL('image/png'));if(exported.width!==600||exported.height!==1600)throw Error('export dimensions');
const preview=await image(t.thumbnailUrl);preview.style.height='560px';document.getElementById('previews').append(preview);
}document.getElementById('result').textContent='PASS: 4 frames; 16 transparent windows; slot bounds; compositing; 600 x 1600 PNG exports';}catch(e){document.getElementById('result').textContent='FAIL: '+e.message}})();
</script>`);
