"""Optional external inference; never imports torch into AiSight."""
import sys, os, json, subprocess, tempfile, time, threading, shutil, urllib.request, base64, io, queue, math
from pathlib import Path
import numpy as np
from PIL import Image

WORKER = r'''
import sys, json, os
import numpy as np
from PIL import Image
mode, path, output, model, threads, grid, device = sys.argv[1:]
img=np.asarray(Image.open(path).convert('RGB'))
def save_labels(labels):
 labels=np.asarray(labels).astype(np.int32)
 np.savez_compressed(output,labels=labels)
if mode=='MicroSAM':
 import torch
 torch.set_num_threads(int(threads))
 try:
  from micro_sam.v1.automatic_segmentation import get_predictor_and_segmenter, automatic_instance_segmentation
 except ImportError:
  from micro_sam.automatic_segmentation import get_predictor_and_segmenter, automatic_instance_segmentation
 dev='cuda' if device=='auto' and torch.cuda.is_available() else 'cpu'
 predictor,segmenter=get_predictor_and_segmenter(model_type=model,device=dev,segmentation_mode='amg',points_per_side=int(grid),points_per_batch=4)
 with torch.inference_mode():
  labels=automatic_instance_segmentation(predictor=predictor,segmenter=segmenter,input_path=img,output_path=None,ndim=2)
 save_labels(labels)
if mode=='MobileSAM':
 import torch
 torch.set_num_threads(int(threads))
 from mobile_sam import sam_model_registry, SamAutomaticMaskGenerator
 sam=sam_model_registry['vit_t'](checkpoint=model);sam.to('cuda' if device=='auto' and torch.cuda.is_available() else 'cpu');sam.eval()
 with torch.inference_mode():
  gen=SamAutomaticMaskGenerator(sam,points_per_side=int(grid),points_per_batch=16,pred_iou_thresh=.82,stability_score_thresh=.88,min_mask_region_area=20)
  proposals=gen.generate(img)
 labels=np.zeros(img.shape[:2],np.int32);k=0
 for m in sorted(proposals,key=lambda m:m['predicted_iou'],reverse=True):
  if not 20<=m['area']<=img.shape[0]*img.shape[1]*.65:continue
  free=m['segmentation']&(labels==0)
  if free.sum()<.85*m['area']:continue
  k+=1;labels[free]=k
 save_labels(labels)
if mode=='Cellpose':
 import torch
 torch.set_num_threads(int(threads))
 from cellpose import models
 gpu=device=='auto' and torch.cuda.is_available()
 if os.path.isfile(model):net=models.CellposeModel(gpu=gpu,pretrained_model=model)
 else:
  try:net=models.CellposeModel(gpu=gpu,model_type=model)
  except TypeError:net=models.CellposeModel(gpu=gpu,pretrained_model=model)
 gray=img[...,0]
 d=float(grid) if float(grid)>0 else None
 try:out=net.eval(gray,diameter=d,channels=[0,0])
 except TypeError:out=net.eval(gray,diameter=d)
 save_labels(out[0])
'''

def available_ram():
    try:
        import psutil
        return psutil.virtual_memory().available/1024**3
    except ImportError:
        if sys.platform=='win32':
            import ctypes
            class M(ctypes.Structure):
                _fields_=[('length',ctypes.c_ulong),('load',ctypes.c_ulong)]+[(k,ctypes.c_ulonglong) for k in ('total','avail','totalpage','availpage','totalvirtual','availvirtual','extended')]
            m=M();m.length=ctypes.sizeof(m);ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m));return m.avail/1024**3
        try:
            if sys.platform=='darwin':
                import re
                out=subprocess.check_output(['vm_stat'],text=True,timeout=5);page=int(re.search(r'page size of (\d+)',out).group(1));return sum(int(re.search(r'Pages '+k+r':\s+(\d+)',out).group(1)) for k in ('free','inactive','speculative'))*page/1024**3
            return os.sysconf('SC_AVPHYS_PAGES')*os.sysconf('SC_PAGE_SIZE')/1024**3
        except Exception:return None

PROFILES = {'Eco': (384, 12, 2, 'cpu'), 'Balanced': (640, 24, 4, 'cpu'), 'Performance': (1024, 32, 8, 'auto')}

def python_candidates():
    paths=[]
    for base in (Path.cwd(), Path.home(), Path.home()/'.aisight', Path(sys.executable).parent):
        for name in ('sem-ai-env','sem_ai_env','venv','.venv'):
            paths.extend([base/name/'Scripts/python.exe',base/name/'bin/python'])
    if not getattr(sys,'frozen',False): paths.append(Path(sys.executable))
    for name in ('python3.12','python3.11','python3','python'):
        v=shutil.which(name)
        if v: paths.append(Path(v))
    if sys.platform=='win32':
        try:
            for line in subprocess.check_output(['py','-0p'],text=True,timeout=4).splitlines():
                pos=line.lower().find(':\\')
                if pos>0: paths.append(Path(line[pos-1:].strip()))
        except Exception: pass
    return list(dict.fromkeys(str(p) for p in paths if p.is_file() and 'WindowsApps' not in str(p)))

def find_python(engine="MobileSAM"):
    for p in python_candidates():
        try:
            r=subprocess.run([p,'-c',"import importlib.util as u; assert all(u.find_spec(n) for n in "+repr(('torch','micro_sam' if engine=='MicroSAM' else 'mobile_sam','numpy','PIL'))],capture_output=True,timeout=5)
            if r.returncode==0:return p
        except Exception:pass
    return ''

def local_api(path, payload=None, method=None, timeout=5):
    # Ignore ambient HTTP proxy configuration for private local research images.
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}))
    req=urllib.request.Request('http://127.0.0.1:11434'+path,data=None if payload is None else json.dumps(payload).encode(),headers={'Content-Type':'application/json'},method=method)
    with opener.open(req,timeout=timeout) as f:
        body=f.read()
        return json.loads(body) if body else {}

def models():
    return [m['name'] for m in local_api('/api/tags').get('models',[]) if 'cloud' not in m['name'].lower() and not m.get('remote_host') and not m.get('remote_model')]

def verify_model(model):
    if model not in models():raise ValueError('Select an installed local Ollama model.')
    info=local_api('/api/show',{'model':model})
    if info.get('remote_host') or info.get('remote_model') or 'cloud' in model.lower():raise ValueError('Remote/cloud inference is not supported.')
    capabilities=info.get('capabilities')
    if capabilities is not None and 'vision' not in capabilities:raise ValueError('This Ollama model does not advertise vision support.')
    return info

def find_checkpoint(python=''):
    bases=[Path.cwd(),Path.home()/'.aisight',Path.home()/ 'Downloads',Path.home()/ 'sem-ai-env',Path(sys.executable).parent]
    if python:bases.append(Path(python).parent.parent)
    for base in bases:
        for path in (base/'mobile_sam.pt',base/'weights'/'mobile_sam.pt',base/'models'/'mobile_sam.pt',base/'MobileSAM'/'weights'/'mobile_sam.pt'):
            if path.is_file():return str(path)
    return ''

def manage_model(action,model):
    model=model.strip()
    if not model or 'cloud' in model.lower() or any(c.isspace() for c in model):raise ValueError('Enter a local model tag (no spaces or cloud models).')
    if action=='pull':return local_api('/api/pull',{'model':model,'stream':False},timeout=1800)
    if action=='delete':
        if model not in models():raise ValueError('Model is not in the local installed list.')
        return local_api('/api/delete',{'model':model},method='DELETE',timeout=30)
    if action=='verify':return verify_model(model)
    raise ValueError('Unknown model action.')

def tiles(h,w,limit):
    def starts(n):
        if n<=limit:return [0]
        step=limit-max(32,limit//5)
        count=math.ceil((n-limit)/step)+1
        return [round(i*(n-limit)/(count-1)) for i in range(count)]
    return [(x,y,min(w,x+limit),min(h,y+limit)) for y in starts(h) for x in starts(w)]

class TileMasks(list):
    def __init__(self, masks=(), raw=0, invalid=0, response=None):
        super().__init__(masks);self.raw=raw;self.invalid=invalid;self.response=response

def save_report(report):
    try:
        base=Path(os.environ.get('LOCALAPPDATA') or Path.home()/'.aisight')/'AiSight'/'AI_diagnostics'
        base.mkdir(parents=True,exist_ok=True)
        path=base/('sem_'+time.strftime('%Y%m%d_%H%M%S')+'_'+str(time.time_ns())+'.json')
        path.write_text(json.dumps(report,indent=2,default=str),encoding='utf-8');return str(path)
    except Exception as e:return 'Could not save report: '+str(e)

def ollama_tile(img,model,threads,cancel):
    if 'cloud' in model.lower():raise ValueError('Cloud models are not supported.')
    buf=io.BytesIO();Image.fromarray(np.uint8(np.clip(img,0,1)*255)).save(buf,format='PNG')
    req={'model':model,'stream':False,'keep_alive':0,'format':'json','options':{'temperature':0,'num_ctx':4096,'num_predict':2600,'num_thread':threads},'messages':[{'role':'user','content':'Locate individually visible particles in this SEM crop. Return JSON {"polygons": [[[x,y],[x,y],[x,y]], ...]} with coordinates normalized 0 to 1000 relative to crop width and height. Only visible boundaries, no hidden reconstruction. At most 25 polygons. Return empty list if uncertain.','images':[base64.b64encode(buf.getvalue()).decode()]}]}
    q=queue.Queue()
    def call():
        try:
            full=local_api('/api/chat',req,timeout=240);raw=full['message']['content'];save_report({'engine':'Ollama polygons','model':model,'api_response':full})
            try:data=json.loads(raw)
            except Exception as e:
                path=save_report({'error':str(e),'raw_response':raw});raise ValueError('Invalid Ollama JSON. Local diagnostic: '+path) from e
            q.put((True,data))
        except Exception as e:q.put((False,e))
    threading.Thread(target=call,daemon=True).start();start=time.monotonic()
    while True:
        if time.monotonic()-start>300:raise RuntimeError('Ollama tile timed out; server may still be computing.')
        if cancel.is_set():raise RuntimeError('Cancelled; Ollama may still be computing on its local server.')
        try:ok,data=q.get(timeout=.2);break
        except queue.Empty:pass
    if not ok:raise RuntimeError(str(data))
    from skimage.draw import polygon
    h,w=img.shape;masks=[]
    if not isinstance(data,dict) or not isinstance(data.get('polygons'),list):
        raise ValueError('Ollama response has no polygons array. Local diagnostic: '+save_report({'raw_response':data}))
    polygons=data['polygons'][:60]
    for poly in polygons:
        try:
            a=np.asarray(poly,dtype=float)
            if a.ndim!=2 or a.shape[1]!=2 or not 3<=len(a)<=200 or not np.isfinite(a).all() or a.min()<0 or a.max()>1000:continue
            rr,cc=polygon(a[:,1]*(h-1)/1000,a[:,0]*(w-1)/1000,shape=(h,w));m=np.zeros((h,w),bool);m[rr,cc]=True
            if 5<=m.sum()<=.85*h*w:masks.append(m)
        except (ValueError,TypeError):continue
    return TileMasks(masks,len(polygons),len(polygons)-len(masks),data)

def mobile_tile(image,python,model,threads,grid,device,cancel,engine="MobileSAM"):
    with tempfile.TemporaryDirectory() as d:
        p=str(Path(d)/'image.png');o=str(Path(d)/'out.npz');Image.fromarray(np.uint8(np.clip(image,0,1)*255)).save(p)
        env=dict(os.environ,OMP_NUM_THREADS=str(threads),MKL_NUM_THREADS=str(threads))
        if device=='cpu':env['CUDA_VISIBLE_DEVICES']=''
        with open(Path(d)/'worker.log','w+') as log:
            proc=subprocess.Popen([python,'-c',WORKER,engine,p,o,model,str(threads),str(grid),device],stdout=log,stderr=log,env=env)
            start=time.monotonic()
            try:
                while proc.poll() is None:
                    if cancel.is_set() or time.monotonic()-start>300:raise RuntimeError('Cancelled or tile timed out. No candidates imported.')
                    time.sleep(.2)
                if proc.returncode:
                    log.seek(0);raise RuntimeError(log.read()[-2000:] or 'AI worker failed.')
            finally:
                if proc.poll() is None:proc.kill();proc.wait()
        with np.load(o,allow_pickle=False) as z:
            if 'labels' in z:return labels_to_compact(z['labels'])
            return list(z['masks'])

def labels_to_compact(labels):
    """Label image -> (mask, x, y) tuples in tile coordinates (no full-size copies)."""
    from skimage.measure import regionprops
    out=[]
    for r in regionprops(np.asarray(labels,np.int32)):
        if r.area<20 or r.area>.85*labels.size:continue
        y,x,_,_=r.bbox;out.append((r.image.copy(),int(x),int(y)))
    return out

def run(image, mode, python, model, profile, cancel, progress, roi=None, diameter=None):
    """Return compact (mask,x,y) proposals in original crop coordinates."""
    need=3 if mode in ('MobileSAM','Cellpose') else 5 if mode=='MicroSAM' else 7
    if mode=='MobileSAM' and (not os.path.isfile(python) or not os.path.isfile(model)):raise ValueError('Select a compatible Python environment and MobileSAM checkpoint.')
    if mode=='Cellpose' and (not os.path.isfile(python) or not str(model).strip()):raise ValueError('Select a Cellpose Python environment and a model name or trained model file.')
    if mode=='MicroSAM' and (not os.path.isfile(python) or model not in ('vit_t_em_organelles','vit_b_em_organelles','vit_b')):raise ValueError('Select a MicroSAM Python environment and supported model name.')
    if mode not in ('MobileSAM','MicroSAM','Cellpose'):verify_model(model)
    if mode=='Ollama morphology guidance':return guided_run(image,model,profile,cancel,progress,roi)
    h,w=image.shape;limit,grid,threads,device=PROFILES[profile];threads=min(threads,os.cpu_count() or 1)
    plan=tiles(h,w,limit);plan=[t for t in plan if roi is None or roi[t[1]:t[3],t[0]:t[2]].any()]
    if len(plan)>256:raise ValueError('More than 256 tiles; select a smaller ROI or a larger tile preset.')
    proposals=[];candidate_bytes=0;start=time.monotonic();report=dict(engine=mode,model=model,profile=profile,tiles_total=len(plan),tiles_completed=0,raw_proposals=0,invalid_or_size=0,edge_rejected=0,roi_rejected=0,responses=[])
    for i,(x,y,x1,y1) in enumerate(plan):
        if cancel.is_set():raise RuntimeError('Cancelled. No candidates imported.')
        ram=available_ram()
        if ram is None or ram<need:raise RuntimeError(f'AI needs {need} GiB available RAM; detected {ram}. No candidates imported.')
        progress((i,len(plan),f'Processing tile {i+1}/{len(plan)}',None if not i else (time.monotonic()-start)/i*(len(plan)-i)))
        tile=image[y:y1,x:x1]
        if mode=='Cellpose':masks=mobile_tile(tile,python,model,threads,int(round(diameter or 0)),device,cancel,'Cellpose')
        else:masks=mobile_tile(tile,python,model,threads,grid,device,cancel) if mode=='MobileSAM' else mobile_tile(tile,python,model,threads,grid,device,cancel,'MicroSAM') if mode=='MicroSAM' else ollama_tile(tile,model,threads,cancel)
        report['raw_proposals']+=getattr(masks,'raw',len(masks));report['invalid_or_size']+=getattr(masks,'invalid',0)
        if getattr(masks,'response',None) is not None:report['responses'].append(dict(tile=[x,y,x1,y1],response=masks.response))
        for m in masks:
            if isinstance(m,tuple):
                cm,ox,oy=m;cm=np.asarray(cm,bool);yy,xx=np.nonzero(cm);yy=yy+oy;xx=xx+ox
            else:
                m=np.asarray(m,bool);yy,xx=np.nonzero(m)
            if not len(xx):report['invalid_or_size']+=1;continue
            # Reject internal tile-edge truncations rather than inventing a full boundary.
            if (x>0 and xx.min()==0) or (y>0 and yy.min()==0) or (x1<w and xx.max()==x1-x-1) or (y1<h and yy.max()==y1-y-1):report['edge_rejected']+=1;continue
            a,b,c,d=int(xx.min()),int(yy.min()),int(xx.max())+1,int(yy.max())+1
            if isinstance(m,tuple):
                compact=np.zeros((d-b,c-a),bool);compact[yy-b,xx-a]=True
            else:compact=m[b:d,a:c].copy()
            if roi is not None and not np.all(roi[y+b:y+d,x+a:x+c][compact]):report['roi_rejected']+=1;continue
            candidate_bytes+=compact.nbytes
            if candidate_bytes>128*1024**2:raise RuntimeError('Candidate memory limit reached; choose a smaller ROI. No candidates imported.')
            proposals.append((compact,x+a,y+b))
        report['tiles_completed']=i+1
        progress((i+1,len(plan),f'Completed tile {i+1}/{len(plan)}',(time.monotonic()-start)/(i+1)*(len(plan)-i-1)))
    # Largest first; import rejects all overlaps, including duplicate tile detections.
    proposals.sort(key=lambda t:int(t[0].sum()),reverse=True)
    return proposals,report


def guided_run(image,model,profile,cancel,progress,roi=None):
    """Use text guidance only; all masks come from explicit local segmentation."""
    from sem_mixed import propose
    from skimage.measure import regionprops
    from scipy import ndimage as ndi
    if cancel.is_set():raise RuntimeError('Cancelled')
    ram=available_ram()
    if ram is None or ram<7:raise RuntimeError('Ollama guidance requires 7 GiB available RAM. Use conventional or MobileSAM instead.')
    progress((0,2,'Recognising morphology with Ollama',None))
    a=Image.fromarray(np.uint8(np.clip(image,0,1)*255));a.thumbnail((1024,1024));buf=io.BytesIO();a.save(buf,format='PNG')
    req={'model':model,'stream':False,'keep_alive':0,'options':{'temperature':0,'num_predict':180,'num_ctx':4096,'repeat_penalty':1.15},'messages':[{'role':'user','content':'Describe this SEM micrograph briefly. Which object types dominate: faceted cubes, elongated rods or laths, granular particles, unresolved aggregates? Do not output coordinates.','images':[base64.b64encode(buf.getvalue()).decode()]}]}
    q=queue.Queue()
    def call():
        try:q.put((True,local_api('/api/chat',req,timeout=240)))
        except Exception as e:q.put((False,str(e)))
    threading.Thread(target=call,daemon=True).start();start=time.monotonic()
    while True:
        if cancel.is_set():raise RuntimeError('Cancelled; local Ollama may still be computing.')
        if time.monotonic()-start>250:raise RuntimeError('Ollama guidance timed out.')
        try:ok,full=q.get(timeout=.2);break
        except queue.Empty:pass
    if not ok:raise RuntimeError(full)
    text=full.get('message',{}).get('content','').strip();path=save_report({'model':model,'api_response':full})
    if not text or 'unable to access' in text.lower():raise ValueError('No usable visual guidance. Diagnostic: '+path)
    lower=text.lower(); guidance='faceted' if any(k in lower for k in ('cube','cubic','faceted')) else 'elongated' if any(k in lower for k in ('rod','elongated','lath')) else 'mixed'
    progress((1,2,'Local segmentation: '+guidance,None))
    region=np.ones(image.shape,bool) if roi is None else roi
    if not region.any():raise ValueError('Empty analysis region')
    labels,*_=propose(image,region,guidance=guidance)
    if cancel.is_set():raise RuntimeError('Cancelled')
    masks=[(r.image.copy(),r.bbox[1],r.bbox[0]) for r in regionprops(labels)]
    progress((2,2,'Complete',0))
    return masks,dict(engine='Ollama morphology guidance + conventional masks',model=model,guidance=guidance,description=text,api_response=full,tiles_completed=1,tiles_total=1,raw_proposals=len(masks))


ENGINES = ('Ollama morphology guidance','MicroSAM','MobileSAM','Cellpose','Ollama vision polygons')
HELP91 = {
 'mobile_python': 'Activate your MobileSAM environment in CMD or Terminal, then run:\npython -c "import sys; print(sys.executable)"\nWindows alternatives: py -0p or where python.\nPaste the full executable path, not the command. Verify dependencies: python -c "import torch, mobile_sam, PIL, numpy"',
 'micro_python': 'Run conda env list, then conda activate microsam (or your environment name).\nRun: python -c "import sys; print(sys.executable)"\nPaste the printed path. Verify: python -c "import micro_sam, torch"',
 'checkpoint': 'Use Browse to select the mobile_sam.pt file you downloaded from https://github.com/ChaoningZhang/MobileSAM . No automatic download or disk search is performed.',
 'micro_model': 'In your activated MicroSAM environment run:\npython -c "from micro_sam.util import get_model_names; print(get_model_names())"\nFor newer MicroSAM versions use micro_sam.v1.util instead of micro_sam.util, or run micro_sam info. If unavailable, consult https://computational-cell-analytics.github.io/micro-sam/ . Supported by this build: vit_t_em_organelles, vit_b_em_organelles, vit_b. First inference may download model weights; confirm before starting.',
 'cellpose_python': 'Create an environment: python -m venv cellpose-env, activate it, then pip install cellpose. Run: python -c "import sys; print(sys.executable)" and paste the printed path. Verify: python -c "import cellpose, torch"',
 'cellpose_model': 'Built-in model name (cyto3 for Cellpose 3, cpsam for Cellpose 4) or the path of a model you trained on outlines exported from AiSight (Vision > Export reviewed outlines). Built-in weights download on first use inside that environment.',
 'tag': 'In CMD or Terminal run: ollama list\nCopy the exact installed model name. Check vision support: ollama show qwen2.5vl:3b\nIf not installed, explicitly run: ollama pull qwen2.5vl:3b . No automatic installation.'}

def config_path91():
    return Path(os.environ.get('LOCALAPPDATA') or Path.home()/'.aisight')/'AiSight'/'sem_ai_config.json'

def load_config91():
    try:
        d=json.loads(config_path91().read_text(encoding='utf-8'));return d if isinstance(d,dict) else {}
    except (OSError,ValueError):return {}

def save_config91(d):
    p=config_path91();p.parent.mkdir(parents=True,exist_ok=True);p.write_text(json.dumps(d,indent=2),encoding='utf-8')

def engine_args91(mode,c):
    if mode=='MobileSAM':return c.get('mobile_python',''),c.get('checkpoint','')
    if mode=='MicroSAM':return c.get('micro_python',''),c.get('micro_model','')
    if mode=='Cellpose':return c.get('cellpose_python',''),c.get('cellpose_model','cyto3')
    return '',c.get('tag','')

def missing91(modes,c):
    out=[]
    for mode in modes:
        py,m=engine_args91(mode,c)
        if mode in ('MobileSAM','MicroSAM') and not Path(py).is_file():out.append('mobile_python' if mode=='MobileSAM' else 'micro_python')
        if mode=='MobileSAM' and not Path(m).is_file():out.append('checkpoint')
        if mode=='MicroSAM' and m not in ('vit_t_em_organelles','vit_b_em_organelles','vit_b'):out.append('micro_model')
        if mode.startswith('Ollama') and not m.strip():out.append('tag')
        if mode=='Cellpose':
            if not Path(py).is_file():out.append('cellpose_python')
            if not str(m).strip():out.append('cellpose_model')
    return list(dict.fromkeys(out))

def mask_iou91(a,b):
    import vision_core
    return vision_core.iou(a,b)[0]

def compare91(results,threshold=.7,strategy='Combined'):
    """Thin wrapper over vision_core.group so both AI paths share one comparison."""
    import vision_core
    groups,_=vision_core.group(results,None,threshold)
    for g in groups:
        g['iou']=g['agreements']
        g['segmentation_agreement']=len({vision_core.family(n) for n in g['sources']}&{'microsam','mobilesam','cellpose'})>=2
    groups.sort(key=lambda g:(g['segmentation_agreement'],len(g['sources'])),reverse=True)
    selected=[g for g in groups if strategy!='Strict consensus' or g['segmentation_agreement']]
    return [g['mask'] for g in selected],groups

def ensemble91(image,modes,c,profile,cancel,progress,roi=None,threshold=.7,strategy='Combined'):
    results={};reports={};errors={};memory=0
    for i,mode in enumerate(modes):
        if cancel.is_set():raise RuntimeError('Cancelled; no candidates imported.')
        py,model=engine_args91(mode,c)
        try:
            masks,report=run(image,mode,py,model,profile,cancel,lambda p:progress((i+p[0]/max(1,p[1]),len(modes),mode+': '+p[2],None)),roi)
            memory+=sum(m[0].nbytes for m in masks)
            if memory>192*1024**2:raise MemoryError('Combined mask memory cap reached. Use a smaller ROI.')
            results[mode]=masks;reports[mode]=report
        except MemoryError:raise
        except Exception as e:
            if cancel.is_set():raise RuntimeError('Cancelled; no candidates imported.')
            errors[mode]=str(e)
    if not results:raise RuntimeError('All selected engines failed: '+str(errors))
    if cancel.is_set():raise RuntimeError('Cancelled; no candidates imported.')
    # Primary dedicated masks first; no artificial independence for Ollama modes.
    results={n:results[n] for n in ('MicroSAM','MobileSAM','Cellpose','Ollama morphology guidance','Ollama vision polygons') if n in results}
    masks,groups=compare91(results,threshold,strategy)
    report=dict(engine='Sequential comparison',engines=reports,errors=errors,threshold=threshold,strategy=strategy,raw_proposals=sum(len(m) for m in results.values()),tiles_completed=len(results),tiles_total=len(modes),agreement=sum(g['segmentation_agreement'] for g in groups),groups=[dict(sources=g['sources'],iou=g['iou'],segmentation_agreement=g['segmentation_agreement'],bbox=[g['mask'][1],g['mask'][2],g['mask'][0].shape[1],g['mask'][0].shape[0]]) for g in groups])
    # Keep compact masks for a separate, optional comparison view.
    report['_comparison_masks']=results
    progress((len(modes),len(modes),'Comparison complete',0));return masks,report


QUALITY_TO_PROFILE = {'Fast': 'Eco', 'Balanced': 'Balanced', 'High accuracy': 'Performance'}


def external_passes(a, roi, config, quality, cancel, progress, polarity='Bright', radius=10.):
    """Run the configured external engines as Vision passes (shared fusion and review).

    * MicroSAM / PyTorch MobileSAM / Cellpose: dedicated masks, one family each.
    * Ollama vision polygons: the model only LOCATES particles; when the bundled ONNX
      MobileSAM is available every polygon becomes a box prompt and SAM draws the outline.
      Without it the polygons are kept as weak evidence.
    * Ollama morphology guidance: chooses a conventional mode; its masks count as geometry.
    Returns (passes, scores, report)."""
    engines = [e for e in config.get('engines', []) if e in ENGINES]
    if not engines:
        raise ValueError('No external engines configured. Use "Configure external models…" in the Vision window.')
    missing = missing91(engines, config)
    if missing:
        raise ValueError('External engine setting missing: ' + ', '.join(missing) + '. Use "Configure external models…".')
    profile = QUALITY_TO_PROFILE.get(quality, 'Balanced')
    image = np.asarray(a, np.float32)
    passes, scores, errors, reports = {}, {}, {}, {}
    for i, mode in enumerate(engines):
        if cancel.is_set():
            raise InterruptedError('Cancelled; no proposals imported.')
        py, model = engine_args91(mode, config)

        def cb(p, i=i, mode=mode):
            done, total = p[0], max(1, p[1])
            progress(.1 + .45 * (i + done / total) / len(engines), f'{mode}: {p[2]}')
        try:
            masks, rep = run(image, mode, py, model, profile, cancel, cb, roi, diameter=2 * radius)
        except Exception as e:
            if cancel.is_set():
                raise InterruptedError('Cancelled; no proposals imported.')
            errors[mode] = str(e)
            continue
        reports[mode] = {k: v for k, v in rep.items() if k not in ('api_response', 'responses')}
        if mode == 'Ollama vision polygons' and masks:
            import sem_vision as v
            _, ready, _ = v.pack_status()
            if ready:
                refined, rs, _, _, srep = v.sam_proposals(image, roi if roi is not None else np.ones(image.shape, bool), masks,
                                                          'Balanced', cancel, progress, polarity, radius, independent=False)
                passes['Ollama-located, MobileSAM outline'] = refined
                scores['Ollama-located, MobileSAM outline'] = rs
                reports[mode]['sam_refined'] = len(refined)
                continue
            passes['Ollama vision polygons (weak)'] = masks
        elif mode == 'Ollama morphology guidance':
            passes['Geometry (Ollama-chosen mode)'] = masks
        else:
            passes[mode] = masks
    if not passes and errors:
        raise RuntimeError('All selected external engines failed: ' + '; '.join(f'{k}: {v[:300]}' for k, v in errors.items()))
    return passes, scores, dict(external_engines=reports, external_errors=errors)
