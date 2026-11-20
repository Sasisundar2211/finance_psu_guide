// Local-only collector for DOM assertions executed inside the skill's Chrome instance.
import http from 'node:http';
import { writeFileSync, mkdirSync } from 'node:fs';
const out='tasks/mobile-first-20261108/browser-results'; mkdirSync(out,{recursive:true});
const server=http.createServer((req,res)=>{
  res.setHeader('Access-Control-Allow-Origin','*');
  res.setHeader('Access-Control-Allow-Headers','Content-Type');
  if(req.method==='OPTIONS'){res.writeHead(204);res.end();return;}
  if(req.method!=='POST'||req.url!=='/results'){res.writeHead(404);res.end();return;}
  let input='';req.on('data',chunk=>{input+=chunk;if(input.length>100000)req.destroy();});
  req.on('end',()=>{try{const data=JSON.parse(input);if(!Number.isInteger(data.width)||!['light','dark'].includes(data.theme))throw Error('invalid');
    const name=`${data.width}-${data.theme}${data.bigText?'-large':''}${data.profile==='owner'?'-owner':''}.json`;writeFileSync(`${out}/${name}`,JSON.stringify(data,null,2)+'\n');
    console.log(`${name}: ${data.failures} failures`);res.end('ok');
  }catch{res.writeHead(400);res.end();}});
});
server.listen(5833,'127.0.0.1',()=>console.log('Local evidence collector ready'));
process.on('SIGTERM',()=>server.close(()=>process.exit()));
