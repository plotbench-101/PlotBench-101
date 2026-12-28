/* No extension needed: explicit user pairing, token kept in memory only. */
(() => {
  const base='http://127.0.0.1:47831';
  const download='https://github.com/plotbench-101/PlotBench-101/releases/download/connect-local-beta/PlotBench_Connect.exe';
  let token=null,instance=null;
  async function request(path,options={},timeout=8000){
    let r;try{r=await fetch(base+path,{...options,mode:'cors',credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(timeout)});}catch(e){throw Error(path+' request failed. '+(e.name==='TimeoutError'?'Connector did not respond in time.':'Check that PlotBench Connect is running on port 47831 and allow local network access in the browser.'));}
    let v;try{v=await r.json();}catch{throw Error('Unexpected response from local connector ('+r.status+').');}if(!r.ok||!v.ok)throw Error(v.message||'Connector unavailable.');return v;
  }
  async function connect(requiredRevision=0,module='XPS'){
    const s=await request('/status');
    if(s.service!=='PlotBench Connect')throw Error('Unexpected local service.');
    if(s.instance&&instance!==s.instance){token=null;instance=s.instance;}
    if(requiredRevision&&Number(({XRD:s.xrdExportRevision,XPS:s.xpsExportRevision,FTIR:s.ftirExportRevision,DRS:s.drsExportRevision,TGA:s.tgaExportRevision,MAGNETIC:s.magneticExportRevision,PL:s.plExportRevision,EMERSON:s.emersonExportRevision,BET:s.betExportRevision,XRF:s.xrfExportRevision,DATAEXTRACT:s.dataextractExportRevision,ECHEM:s.echemExportRevision,RAMAN:s.ramanExportRevision}[module])||0)<requiredRevision)throw Error('Running connector '+(s.version||'unknown')+' does not support '+module+' r'+requiredRevision+'. Close every old connector instance and open the new EXE.');
    if(!token){const p=await request('/pair',{method:'POST',headers:{'Content-Type':'application/json','X-PlotBench-Request':'1'},body:'{}'},120000);if(!p.token)throw Error('Pairing returned no token.');token=p.token;}
    return s;
  }
  async function send(payload){
    await connect(Number(payload.exportRevision||0),payload.module);
    try{return await request('/export',{method:'POST',headers:{'Content-Type':'application/json','X-PlotBench-Request':'1','X-PlotBench-Token':token},body:JSON.stringify(payload)},310000)}
    catch(e){token=null;throw e}
  }
  window.PBLocalOrigin={connect,send,download};
})();
