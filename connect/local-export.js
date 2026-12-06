/* No extension needed: explicit user pairing, token kept in memory only. */
(() => {
  const base='http://127.0.0.1:47831';
  const download='https://github.com/plotbench-101/PlotBench-101/releases/download/connect-local-beta/PlotBench_Connect.exe';
  let token=null;
  async function request(path,options={},timeout=8000){
    const r=await fetch(base+path,{...options,mode:'cors',credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(timeout)});
    const v=await r.json();if(!r.ok||!v.ok)throw Error(v.message||'Connector unavailable.');return v;
  }
  async function connect(requiredXPSRevision=0){
    const s=await request('/status');
    if(s.service!=='PlotBench Connect')throw Error('Unexpected local service.');
    if(requiredXPSRevision&&Number(s.xpsExportRevision||0)<requiredXPSRevision)throw Error('Old connector detected. Close it and open PlotBench Connect 1.4 beta / XPS r24.');
    if(!token){const p=await request('/pair',{method:'POST',headers:{'Content-Type':'application/json','X-PlotBench-Request':'1'},body:'{}'},120000);token=p.token;}
    return true;
  }
  async function send(payload){
    await connect(payload.module==='XPS'?Number(payload.exportRevision||0):0);
    try{return await request('/export',{method:'POST',headers:{'Content-Type':'application/json','X-PlotBench-Request':'1','X-PlotBench-Token':token},body:JSON.stringify(payload)},310000)}
    catch(e){token=null;throw e}
  }
  window.PBLocalOrigin={connect,send,download};
})();
