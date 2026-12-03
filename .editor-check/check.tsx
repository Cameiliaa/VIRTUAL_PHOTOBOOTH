import React from 'react';
import { createRoot } from 'react-dom/client';
import { Canvas } from 'fabric';
import { PhotoEditor } from '../src/components/PhotoEditor';
import { TEMPLATES } from '../src/data/templates';
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
const assert=(ok:unknown,message:string)=>{if(!ok)throw Error(message);};
const wait=async(check:()=>boolean)=>{for(let i=0;i<150;i++){if(check())return;await sleep(50);}throw Error('Timed out');};
const byText=(s:string)=>Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(b=>b.textContent?.trim()===s)!;
const byLabel=(s:string)=>document.querySelector<HTMLButtonElement>(`button[aria-label="${s}"]`)!;
const click=async(button:HTMLButtonElement)=>{assert(button&&!button.disabled,'Button unavailable');button.click();await sleep(100);};
let board:Canvas;
const originalAdd=Canvas.prototype.add;
Canvas.prototype.add=function(...objects){board=this;return originalAdd.apply(this,objects);};
HTMLAnchorElement.prototype.click=function(){};
let output='';
function photo(i:number){const canvas=document.createElement('canvas');canvas.width=800;canvas.height=500;const ctx=canvas.getContext('2d')!;ctx.fillStyle=['#c49880','#718880','#a19bb8','#c18c99'][i];ctx.fillRect(0,0,800,500);ctx.fillStyle='#efe1ce';ctx.beginPath();ctx.arc(400,200,75,0,Math.PI*2);ctx.fill();ctx.beginPath();ctx.ellipse(400,460,160,150,0,0,Math.PI*2);ctx.fill();return canvas.toDataURL();}
const photos=[0,1,2,3].map(photo);
const root=createRoot(document.getElementById('app')!);
root.render(<React.StrictMode><PhotoEditor photos={photos} template={TEMPLATES[0]} onSave={src=>{output=src;}} onCancel={()=>{}} /></React.StrictMode>);
async function exported(){await click(byText('Unduh PNG'));assert(output,'no PNG output');const img=new Image();img.src=output;await img.decode();assert(img.width===600&&img.height===1600,'wrong export resolution');const c=document.createElement('canvas');c.width=600;c.height=1600;const ctx=c.getContext('2d')!;ctx.drawImage(img,0,0);return ctx;}
const pixel=(ctx:CanvasRenderingContext2D,x:number,y:number)=>Array.from(ctx.getImageData(x,y,1,1).data).join(',');
function range(label:string,value:string){const el=document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(el,value);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));el.dispatchEvent(new PointerEvent('pointerup',{bubbles:true}));}
function pointer(type:string,target:EventTarget,x:number,y:number){target.dispatchEvent(new PointerEvent(type,{bubbles:true,clientX:x,clientY:y,pointerId:1,pointerType:'mouse',isPrimary:true,button:0,buttons:type==='pointerup'?0:1}));}
(async()=>{try{
await wait(()=>!!byText('Unduh PNG')&&!byText('Unduh PNG').disabled);await sleep(200);
assert(document.querySelectorAll('.lower-canvas').length===1,'StrictMode leaked a canvas');
const original=await exported();const originalFrame=pixel(original,10,10);
await click(byText('Monokrom'));const mono=await exported();const rgb=mono.getImageData(70,160,1,1).data;assert(Math.abs(rgb[0]-rgb[1])<2&&Math.abs(rgb[1]-rgb[2])<2,'effect not in export');assert(pixel(mono,10,10)===originalFrame,'filter changed frame');
await click(byLabel('Urungkan'));const undoEffect=await exported();assert(pixel(undoEffect,70,160)===pixel(original,70,160),'undo effect failed');
await click(byText('Stiker'));await click(byLabel('Tambah stiker Love'));await wait(()=>!!board&&board.getObjects().length===1&&!byText('Unduh PNG').disabled);
assert(board.getActiveObject(),'new sticker not selected');
const sticker=board.getActiveObject()!;const oldLeft=sticker.left;
const rect=board.upperCanvasEl.getBoundingClientRect();const z=board.getZoom();const x=rect.left+sticker.left*z,y=rect.top+sticker.top*z;
pointer('pointerdown',board.upperCanvasEl,x,y);pointer('pointermove',document,x+35,y-25);pointer('pointerup',document,x+35,y-25);await sleep(100);assert(Math.abs(sticker.left-oldLeft)>10,'sticker drag failed');
range('Ukuran objek','150');range('Putaran objek','30');await sleep(100);assert(Math.abs(sticker.scaleX-1.5)<.01&&sticker.angle===30,'sticker transform failed');
await click(byText('Salin'));await wait(()=>board.getObjects().length===2&&!byText('Unduh PNG').disabled);await click(byText('Hapus'));assert(board.getObjects().length===1,'delete failed');await click(byLabel('Urungkan'));await wait(()=>board.getObjects().length===2&&!byText('Unduh PNG').disabled);await click(byLabel('Ulangi perubahan'));await wait(()=>board.getObjects().length===1&&!byText('Unduh PNG').disabled);
await click(byText('Coretan'));await click(byText('Pena'));const r=board.upperCanvasEl.getBoundingClientRect();const scale=board.getZoom();pointer('pointerdown',board.upperCanvasEl,r.left+80*scale,r.top+150*scale);for(let i=1;i<=8;i++)pointer('pointermove',document,r.left+(80+i*22)*scale,r.top+(150+i*15)*scale);pointer('pointerup',document,r.left+256*scale,r.top+270*scale);await sleep(100);assert(board.getObjects().some(o=>o.type==='path'),'drawing not created');
const final=await exported();assert(pixel(final,80,150)!==pixel(original,80,150),'drawing missing in PNG');
const zoom=document.querySelector<HTMLSelectElement>('select[aria-label="Zoom canvas"]')!;zoom.value='1';zoom.dispatchEvent(new Event('change',{bubbles:true}));await sleep(200);const full=await exported();assert(pixel(full,80,150)===pixel(final,80,150),'zoom changed exported content');
zoom.value='fit';zoom.dispatchEvent(new Event('change',{bubbles:true}));await sleep(200);
await click(byText('Stiker'));await click(byLabel('Tambah stiker Daisy'));await wait(()=>!byText('Unduh PNG').disabled);
document.getElementById('result')!.textContent='PASS: StrictMode; photo-only effect; undo/redo; sticker drag, scale, rotate, copy, delete; drawing; full-resolution PNG; zoom-independent export';
}catch(e){document.getElementById('result')!.textContent='FAIL: '+(e as Error).message;console.error(e);}})();
