const fs = require('node:fs');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 let targets;for(let i=0;i<40;i++){try{targets=await(await fetch('http://127.0.0.1:9335/json')).json();if(targets.length)break;}catch{}await sleep(250);}
 const target=targets.find(t=>t.type==='page');const ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise(r=>ws.addEventListener('open',r,{once:true}));
 let id=0;const pending=new Map();ws.addEventListener('message',e=>{const msg=JSON.parse(e.data);if(msg.id){const task=pending.get(msg.id);pending.delete(msg.id);msg.error?task.reject(msg.error):task.resolve(msg.result);}});
 const send=(method,params={})=>new Promise((resolve,reject)=>{const req=++id;pending.set(req,{resolve,reject});ws.send(JSON.stringify({id:req,method,params}));});
 await send('Emulation.setDeviceMetricsOverride',{width:1360,height:950,deviceScaleFactor:1,mobile:false});
 await send('Page.navigate',{url:'file:///C:/Users/User/Downloads/virtual-photoboox/.editor-check/check.html'});
 let result='RUNNING';for(let i=0;i<90;i++){await sleep(500);const value=await send('Runtime.evaluate',{expression:'document.getElementById("result")?.textContent'});result=value.result.value||'RUNNING';if(result!=='RUNNING')break;}
 console.log(result);
 const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync('.editor-check/desktop-cdp.png',Buffer.from(shot.data,'base64'));
 fs.writeFileSync('.editor-check/test-result.txt',result);
 await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await sleep(500);
 const mobile=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync('.editor-check/mobile.png',Buffer.from(mobile.data,'base64'));
 const bounds=await send('Runtime.evaluate',{expression:'JSON.stringify({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth})'});console.log('Mobile bounds:',bounds.result.value);
 ws.close();
})().catch(e=>{console.error(e);process.exitCode=1;});
