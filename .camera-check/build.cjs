const {build}=require('../node_modules/vite/node_modules/esbuild');
const path=require('node:path');
const fs=require('node:fs');
build({entryPoints:['.camera-check/check.tsx'],bundle:true,outfile:'.camera-check/check.js',jsx:'automatic',alias:{'@/hooks/useCamera':path.resolve('.camera-check/mockCamera.ts'),'@':path.resolve('src')}}).then(()=>fs.writeFileSync('.camera-check/check.html','<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="check.css"><style>body{background:#fff8f3;font:14px Arial;padding:24px}*{box-sizing:border-box}button{font-family:inherit}</style><div id="app"></div><pre id="result">RUNNING</pre><script src="check.js"></script>'));
