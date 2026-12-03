import React from 'react';
import { createRoot } from 'react-dom/client';
import { CameraView } from '../src/components/CameraView';
import { TEMPLATES } from '../src/data/templates';
const root=createRoot(document.getElementById('app')!);
let finished=0;
let output:string[]=[];
const mount=()=>root.render(<React.StrictMode><CameraView template={TEMPLATES[0]} onCaptureComplete={photos=>{finished++;output=photos;}} /></React.StrictMode>);
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
const wait=async(test:()=>boolean)=>{for(let i=0;i<100;i++){if(test())return;await sleep(100);}throw Error('Timed out');};
const button=(label:string)=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent?.includes(label))!;
const click=(label:string)=>{const b=button(label);if(!b||b.disabled)throw Error('Unavailable: '+label);b.click();};
const assert=(value:boolean,message:string)=>{if(!value)throw Error(message);};
(async()=>{try{
mount();await wait(()=>!!document.querySelector('video'));await sleep(200);document.querySelector('video')!.dispatchEvent(new Event('loadeddata'));await sleep(100);
click('Ambil foto 1');await wait(()=>!!button('Pakai foto'));assert(document.querySelectorAll('.capture-slot img').length===1,'first preview missing');
const first=document.querySelector<HTMLImageElement>('.capture-slot img')!.src;
await sleep(4000);assert(finished===0&&!!button('Pakai foto'),'review advanced automatically');
click('Foto ulang');await sleep(100);await wait(()=>!!button('Pakai foto'));assert(document.querySelectorAll('.capture-slot img').length===1,'retake appended slot');assert(first!==document.querySelector<HTMLImageElement>('.capture-slot img')!.src,'retake did not replace photo');
click('Pakai foto');await sleep(100);
for(let i=2;i<=4;i++){click('Ambil foto '+i);await wait(()=>!!button('Pakai foto'));click('Pakai foto');await sleep(100);}
assert(finished===0,'premature completion');assert(document.querySelectorAll('.capture-slot img').length===4,'four slots not filled');
const second=document.querySelectorAll<HTMLImageElement>('.capture-slot img')[1].src;
(document.querySelectorAll('.capture-slot')[0] as HTMLButtonElement).click();await sleep(100);click('Foto ulang');await sleep(100);await wait(()=>!!button('Pakai foto'));click('Pakai foto');await sleep(100);
assert(document.querySelectorAll<HTMLImageElement>('.capture-slot img')[1].src===second,'retake modified another photo');
click('Lanjut ke hasil');await sleep(100);assert(finished===1&&output.length===4,'completion output incorrect');
document.getElementById('result')!.textContent='PASS: per-shot review waits; retake replaces only selected slot; four previews; explicit completion returns four photos';
}catch(e){document.getElementById('result')!.textContent='FAIL: '+(e as Error).message;}})();

