(async()=>{
 const info=await(await fetch('http://127.0.0.1:9335/json/version')).json();
 const socket=new WebSocket(info.webSocketDebuggerUrl);
 socket.addEventListener('open',()=>socket.send(JSON.stringify({id:1,method:'Browser.close'})),{once:true});
 socket.addEventListener('message',()=>socket.close(),{once:true});
})().catch(()=>{});
