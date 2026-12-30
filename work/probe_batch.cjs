// Run probe_new.cjs for a JSON list of jobs with limited concurrency.
// usage: node probe_batch.cjs jobs.json out.json [concurrency]
const fs=require('fs'),path=require('path'),cp=require('child_process');
const jobs=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
const outPath=process.argv[3];
const conc=Number(process.argv[4]||6);
const results={};
let idx=0;
function runNext(){
  if(idx>=jobs.length){finish();return;}
  const j=jobs[idx++];
  const outFile=path.join(__dirname,'probe',j.zip.replace(/\.zip$/,'')+'.json');
  fs.mkdirSync(path.dirname(outFile),{recursive:true});
  const child=cp.spawn(process.execPath,[path.join(__dirname,'probe_new.cjs'),j.zip,j.mode||'tv',j.q||'one piece',outFile],{stdio:['ignore','pipe','pipe']});
  let buf='';
  child.stdout.on('data',d=>buf+=d);
  child.stderr.on('data',d=>{});
  const killer=setTimeout(()=>{try{child.kill('SIGKILL');}catch(e){}},90000);
  child.on('close',()=>{
    clearTimeout(killer);
    let r=null;
    try{r=JSON.parse(buf.split('\n').filter(Boolean).pop());}catch(e){}
    if(!r) r={zip:j.zip,err:'no output',raw:buf.slice(0,200)};
    results[j.zip]=r;
    console.log('DONE',j.zip,'|',r.steps?JSON.stringify(r.steps):'', '| streamErr:',r.streamErr||'', '| err:',r.err||'', '| ms:',r.totalMs||0, '| first:',(r.first||'').slice(0,80));
    runNext();
  });
}
let done=false;
function finish(){if(done)return;done=true;if(outPath)fs.writeFileSync(outPath,JSON.stringify(results,null,1));}
process.on('exit',finish);
for(let i=0;i<conc;i++) runNext();
