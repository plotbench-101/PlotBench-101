/* Decode classic microscopy TIFF locally; no resizing or server requests. */
function decodeMicroscopyTIFF(bytes){
 const d=new DataView(bytes),le=d.getUint8(0)===73;
 if(d.getUint16(2,le)!==42)throw Error('BigTIFF is not supported in this release.');
 const pages=UTIF.decode(bytes).filter(p=>p.t256&&p.t257&&(p.t273||p.t324));
 if(!pages.length)throw Error('No readable TIFF image directory.');
 const p=pages.reduce((a,b)=>a.t256[0]*a.t257[0]>=b.t256[0]*b.t257[0]?a:b);
 const w=p.t256[0],h=p.t257[0],bits=p.t258?.[0]||1,compression=p.t259?.[0]||1,samples=p.t277?.[0]||1,photo=p.t262?.[0]??1;
 if(!Number.isSafeInteger(w*h)||w<1||h<1||w*h>16000000)throw Error('TIFF exceeds 16 megapixels.');
 if(![1,2,3,4,5,6,7,8,32946,32773].includes(compression))throw Error('Unsupported TIFF compression '+compression);
 if(![0,1,2,3].includes(photo)||![1,2,4,8,16].includes(bits)||samples>4||(p.t339?.[0]||1)!==1)throw Error('Unsupported TIFF pixel format.');
 UTIF.decodeImage(bytes,p,pages);
 if(!p.data?.length)throw Error('TIFF pixel data could not be decoded.');
 const rgba=UTIF.toRGBA8(p);
 if(rgba.length!==w*h*4||!rgba.some((v,i)=>i%4===3&&v>0))throw Error('TIFF conversion returned no visible pixels.');
 const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
 const ctx=canvas.getContext('2d');ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba),w,h),0,0);
 return {canvas,pages:pages.length,bits};
}