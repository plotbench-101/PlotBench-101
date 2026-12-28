/* No extension needed: explicit user pairing, token kept in memory only. */
(() => {
  const base='http://127.0.0.1:47831';
  const download='https://github.com/plotbench-101/PlotBench-101/releases/download/connect-local-beta/PlotBench_Connect.exe';
  let token=null;
  async function request(path,options={},timeout=8000){
    const r=await fetch(base+path,{...options,mode:'cors',credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(timeout)});
    const v=await r.json();if(!r.ok||!v.ok)throw Error(v.message||'Connector unavailable.');return v;
  }
  async function connect(requiredRevision=0,module='XPS'){
    const s=await request('/status');
    if(s.service!=='PlotBench Connect')throw Error('Unexpected local service.');
    if(requiredRevision&&Number(({XRD:s.xrdExportRevision,XPS:s.xpsExportRevision,FTIR:s.ftirExportRevision,DRS:s.drsExportRevision,TGA:s.tgaExportRevision,MAGNETIC:s.magneticExportRevision,PL:s.plExportRevision,EMERSON:s.emersonExportRevision,BET:s.betExportRevision,XRF:s.xrfExportRevision,DATAEXTRACT:s.dataextractExportRevision,ECHEM:s.echemExportRevision,RAMAN:s.ramanExportRevision}[module])||0)<requiredRevision)throw Error('Old connector detected. Download the updated PlotBench Connect application.');
    if(!token){const p=await request('/pair',{method:'POST',headers:{'Content-Type':'application/json','X-PlotBench-Request':'1'},body:'{}'},120000);token=p.token;}
    return true;
  }
  async function send(payload){
    await connect(Number(payload.exportRevision||0),payload.module);
    try{return await request('/export',{method:'POST',headers:{'Content-Type':'application/json','X-PlotBench-Request':'1','X-PlotBench-Token':token},body:JSON.stringify(payload)},310000)}
    catch(e){token=null;throw e}
  }
  window.PBLocalOrigin={connect,send,download};
})();
