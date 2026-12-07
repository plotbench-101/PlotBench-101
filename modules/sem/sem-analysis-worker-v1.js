'use strict';
self.window=self;
importScripts('sem-core.js','sem-advanced-v2.js');
self.onmessage=e=>{
 try{
  const {gray,w,h,options,mode}=e.data;
  const report=(fraction,stage)=>self.postMessage({type:'progress',fraction,stage});
  report(.01,'Preparing image');
  if(mode==='HRTEM FFT'){
   report(.1,'Computing Fourier transform');
   const result=PBSem.fft(gray,w,h,options.roi);
   report(1,'FFT complete');self.postMessage({type:'done',result},[result.mag.buffer]);
  }else{
   const result=PBSemAdvanced.detect(gray,w,h,options,report);
   self.postMessage({type:'done',result});
  }
 }catch(err){self.postMessage({type:'error',message:String(err.message||err)})}
};