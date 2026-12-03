import { useRef, useState, useCallback } from 'react';
let shot = 0;
export function useCamera() {
 const videoRef = useRef<HTMLVideoElement>(null);
 const [stream,setStream] = useState<MediaStream|null>(null);
 const startCamera = useCallback(async()=>setStream(new MediaStream()),[]);
 const capturePhoto = useCallback(()=>{
  const canvas=document.createElement('canvas');canvas.width=504;canvas.height=312;
  const ctx=canvas.getContext('2d')!;ctx.fillStyle=['#cfbbc1','#abbfab','#bbb7d5','#d7b58c'][shot++%4];ctx.fillRect(0,0,504,312);
  ctx.fillStyle='#433';ctx.font='32px sans-serif';ctx.fillText('Test pose '+shot,150,160);
  return canvas.toDataURL('image/png');
 },[]);
 return {videoRef,stream,startCamera,capturePhoto,error:null};
}
