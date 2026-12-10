#!/usr/bin/env python3
"""AiSight v66 SEM/TEM Microscopy Studio.
Run without arguments for Tk GUI; --batch paths for reproducible exports; --self-test.
No network access is required. Particle measurements are projected 2D quantities.
"""
from __future__ import annotations
import argparse, json, math, hashlib, io, zipfile, threading, queue, time, traceback, sys
from pathlib import Path
from dataclasses import dataclass, field, asdict
import numpy as np
import pandas as pd
from scipy import ndimage as ndi, stats, spatial
from skimage import io as skio, color, filters, morphology, measure, segmentation, exposure, util, feature, draw, transform
import tifffile
import cv2

VISIBLE_PORES = 'Visible surface pores'
SPIKED = 'TEM textured / spiked particles'
RING = 'TEM ring / core-rim'
NANO = 'SEM densely packed nanoparticles'
NANO_AGG = 'SEM nanoparticle agglomerates'
ROD_LENGTH_COLOR='#3585c4'
ROD_WIDTH_COLOR='#dc8a37'
PORE_MODES = ('Pores', VISIBLE_PORES)
PLATELET = "Platelet / Lath"
FIBRILLAR = "Fibrillar / Network"
MORPH_METRICS = {PLATELET:("platelet_length","platelet_width","aspect_ratio","feret_max","feret_min","area","orientation_deg"), FIBRILLAR:("branch_length","fibril_width","tortuosity","orientation_deg")}
MORPH_LABELS = {"platelet_length":"Projected platelet length","platelet_width":"Projected platelet width","branch_length":"Skeleton branch length","fibril_width":"Median branch width","tortuosity":"Branch tortuosity","aspect_ratio":"Aspect ratio (L/W)","feret_max":"Maximum Feret diameter","feret_min":"Minimum Feret diameter","area":"Projected area","orientation_deg":"Axial orientation"}
from sem_mixed import MODE as MIXED, COLORS as MIXED_COLORS
MODES = ['Generic particles', MIXED, NANO, NANO_AGG, VISIBLE_PORES,'Crowded rounded particles','Faceted crystals','Low contrast crystal','Rods / needles','Porous aggregates','Pores','Grains','Contrast regions','HRTEM FFT','Profile / thickness','TEM dark particles','TEM ring / core-rim',SPIKED,PLATELET,FIBRILLAR]
PRESETS = {
 PLATELET: dict(smooth=1.,low_ratio=1.,opening=0,closing=0,min_area=30,split=False),
 FIBRILLAR: dict(smooth=1.,low_ratio=1.,opening=0,closing=0,min_area=30,split=False,exclude_edge=False),
 NANO_AGG: dict(smooth=1.2,low_ratio=1.,opening=0,closing=1,min_area=30,split=False),
 NANO: dict(smooth=1.2,low_ratio=1.,opening=0,closing=1,min_area=30,seed_spacing=6,seed_depth=1.,edge_weight=.65),
 VISIBLE_PORES: dict(smooth=1.4,background=14.,threshold='Manual',manual_threshold=.32,low_ratio=1.,opening=1,closing=0,holes=0,min_area=20,split=False,seed_depth=2.,seed_spacing=5,min_solidity=.70),
 'TEM dark particles': dict(smooth=4.,background=0.,threshold='Manual',manual_threshold=.42,low_ratio=1.,opening=2,closing=4,holes=0,min_area=4000,split=True,seed_depth=16.,seed_spacing=100,edge_weight=0.,min_solidity=.85),
 'TEM ring / core-rim': dict(smooth=4.,background=0.,threshold='Manual',manual_threshold=.52,low_ratio=1.,opening=4,closing=4,holes=48000,min_area=20000,split=True,seed_depth=20.,seed_spacing=120,edge_weight=0.,min_solidity=.90),
 'Crowded rounded particles': dict(smooth=2.,background=0.,threshold='Otsu',sensitivity=.015,low_ratio=.97,opening=2,closing=2,holes=-1,min_area=100,split=True,seed_depth=10.,seed_spacing=24,edge_weight=.12,min_solidity=.82),
 'Generic particles': dict(smooth=1., background=0., threshold='Otsu', sensitivity=0., low_ratio=0.8, opening=1, closing=2, holes=0, min_area=20, split=True, seed_depth=4., seed_spacing=12, edge_weight=0.),
 'Faceted crystals': dict(smooth=2., background=0., threshold='Otsu', sensitivity=-0.02, low_ratio=0.88, opening=2, closing=3, holes=-1, min_area=90, split=True, seed_depth=13., seed_spacing=32, edge_weight=0.10),
 'Low contrast crystal': dict(smooth=2., background=0., threshold='Otsu', sensitivity=-0.10, low_ratio=0.9, opening=3, closing=2, holes=-1, min_area=1500, split=False, seed_depth=12., seed_spacing=30, edge_weight=0.),
 'Rods / needles': dict(smooth=0.8, background=18., threshold='Otsu', sensitivity=0.02, low_ratio=0.85, opening=0, closing=1, holes=0, min_area=18, split=False, seed_depth=2., seed_spacing=10, edge_weight=0.),
 'Porous aggregates': dict(smooth=2., background=0., threshold='Otsu', sensitivity=-0.02, low_ratio=0.88, opening=1, closing=1, holes=0, min_area=150, split=True, seed_depth=22., seed_spacing=50, edge_weight=0.05),
 'Pores': dict(smooth=1., background=12., threshold='Otsu', sensitivity=0., low_ratio=0.85, opening=0, closing=1, holes=0, min_area=8, split=True, seed_depth=2., seed_spacing=5, edge_weight=0.),
 'Grains': dict(smooth=1.5, background=0., threshold='Otsu', sensitivity=0., low_ratio=0.8, opening=1, closing=2, holes=-1, min_area=50, split=True, seed_depth=7., seed_spacing=15, edge_weight=0.5),
 'Contrast regions': dict(smooth=1., background=0., threshold='Otsu', sensitivity=0., low_ratio=1., opening=0, closing=0, holes=0, min_area=10, split=False, seed_depth=5., seed_spacing=10, edge_weight=0.)}

@dataclass
class Settings:
    mode:str='Generic particles'
    threshold:str='Otsu'
    polarity:str='Bright'
    smooth:float=1.
    denoise:str='Gaussian'
    background:float=0.
    background_method:str='Top hat'
    clahe:bool=False
    sensitivity:float=0.
    manual_threshold:float=0.5
    local_block:int=51
    low_ratio:float=0.8
    opening:int=1
    closing:int=2
    holes:int=0 # -1 all, 0 none, positive max pixel area
    min_area:float=20
    max_area:float=0
    area_unit:str='px²'
    split:bool=True
    seed_depth:float=4.
    seed_spacing:int=12
    edge_weight:float=0.
    exclude_edge:bool=True
    min_rod_length:int=10
    rod_width:int=24
    rod_gap:int=8
    rod_strictness:float=70.
    rod_small:bool=True
    rod_medium:bool=True
    rod_large:bool=True
    rod_edges:bool=True
    rod_skeleton:bool=True
    rod_reconnect:bool=True
    rod_adaptive:bool=True
    rod_sensitivity:float=65.
    rod_connection:float=40.
    spike_sensitivity:float=50.
    spike_smoothing:float=50.
    nano_min_px:float=8.
    nano_max_px:float=42.
    nano_separation:float=65.
    nano_contrast:float=40.
    ring_assisted:bool=True
    ring_diameter_px:float=0.
    ring_tolerance:float=35.
    ring_sensitivity:float=55.
    tem_inner_polarity:str="Both"
    tem_inner_contrast:float=.06 # minimum normalized center-to-rim contrast
    tem_core_level:float=.5 # fraction of contrast drop at internal interface
    min_solidity:float=0.
    max_aspect:float=0.
    min_size:float=0.
    max_size:float=0.
    size_unit:str="nm"
    platelet_min_aspect:float=1.5
    network_min_branch_px:float=5.
    network_min_width_px:float=0.
    network_max_width_px:float=0.
    background_reject:float=0.
    teach_marks:list=field(default_factory=list)
    mixed_examples:list=field(default_factory=list)

def preset(mode):
    return Settings(mode=mode, polarity='Dark' if mode in (*PORE_MODES,'TEM dark particles',RING,SPIKED) else 'Bright', **PRESETS.get('TEM dark particles' if mode in (RING,SPIKED) else mode,{}))

@dataclass
class Calibration:
    x:float=1.
    y:float=1.
    unit:str='px'
    source:str='Uncalibrated'
    verified:bool=False
    bar:list|None=None

def report_exception(context,exc):
    """Local diagnostic log, not a network report. Never hide the original error."""
    try:
        import os,platform
        base=Path(os.environ.get('LOCALAPPDATA') or Path.home()/'.aisight')/'AiSight'
        base.mkdir(parents=True,exist_ok=True)
        path=base/'microscopy_errors.log'
        with path.open('a',encoding='utf-8') as f:
            import skimage, scipy
            f.write(f"\n{time.strftime('%Y-%m-%d %H:%M:%S')} | v60 | {context}\nPython {platform.python_version()} | NumPy {np.__version__} | pandas {pd.__version__} | OpenCV {cv2.__version__} | SciPy {scipy.__version__} | scikit-image {skimage.__version__}\n")
            f.write(''.join(traceback.format_exception(type(exc),exc,exc.__traceback__)))
        return path
    except Exception:return None


def empty_measurements():
    """Canonical empty measurement schema, including flags used by review/rendering."""
    d=pd.DataFrame(columns=COLUMNS)
    for k in ('manual','touches_edge','filter_rejected','size_rejected'):
        d[k]=pd.Series(dtype=bool)
    for k in TEM_METRICS+SPIKE_METRICS:d[k]=pd.Series(dtype=float)
    return d

@dataclass(eq=False)
class Item:
    path:str
    raw:np.ndarray
    cal:Calibration
    crop:int
    settings:Settings=field(default_factory=Settings)
    sample:str=''
    include:bool=True
    roi:np.ndarray|None=None
    labels:np.ndarray|None=None
    work:np.ndarray|None=None
    mask:np.ndarray|None=None
    markers:np.ndarray|None=None
    edge:np.ndarray|None=None
    df:pd.DataFrame=field(default_factory=empty_measurements)
    applied:dict|None=None
    excluded:set=field(default_factory=set)
    manual:set=field(default_factory=set)
    history:list=field(default_factory=list)
    undo:list=field(default_factory=list)
    lines:list=field(default_factory=list)
    inner_excluded:set=field(default_factory=set)
    spike_excluded:set=field(default_factory=set)
    profiles:list=field(default_factory=list)
    fft_spots:list=field(default_factory=list)
    fft_roi:list|None=None
    revision:int=0
    cache:dict=field(default_factory=dict)
    warnings:list=field(default_factory=list)
    vision_guidance:str=''
    pending_review:set=field(default_factory=set)
    vision_scores:dict=field(default_factory=dict)  # label id -> Vision review score (0-1)
    facets:dict=field(default_factory=dict)  # label id -> list of face polygons [[x,y],...] (multi-face 3D particles)
    @property
    def name(self): return Path(self.path).name
    @property
    def img(self): return self.raw[:self.crop]
    @property
    def active(self):
        if self.df.empty: return empty_measurements()
        return self.df.loc[~self.df['id'].isin(self.excluded)]

def read_image(path):
    try:
        if str(path).lower().endswith(('.tif','.tiff')):
            with tifffile.TiffFile(path) as tf:
                page=tf.pages[0];a=tf.asarray()
                if page.colormap is not None and a.ndim==2:
                    a=np.moveaxis(page.colormap[:,a],0,-1)
        else:a=skio.imread(path)
    except Exception:
        from PIL import Image
        with Image.open(path) as im:a=np.asarray(im.convert("RGB") if im.mode=="P" else im)
    if a.ndim==3 and a.shape[-1] in (3,4): a=color.rgb2gray(a[...,:3])
    elif a.ndim!=2: raise ValueError('Select a single 2D image (stacks must be exported as separate planes).')
    a=util.img_as_float32(a) if a.dtype.kind in 'uib' else a.astype(np.float32)
    if not np.isfinite(a).all(): raise ValueError('Image contains non-finite values.')
    if a.min()<0 or a.max()>1: a=(a-a.min())/max(float(np.ptp(a)),1e-10)
    return a

def _metadata(path, raw):
    cal=Calibration(); h,w=raw.shape; crop=h
    try:
        with tifffile.TiffFile(path) as t:
            fei=t.fei_metadata
            if fei:
                sc=fei.get('Scan',{}); x=float(sc.get('PixelWidth',0))*1e9; y=float(sc.get('PixelHeight',0))*1e9
                if x>0 and y>0: cal=Calibration(x,y,'nm','FEI Scan PixelWidth/Height')
                im=fei.get('Image',{}); ry=int(im.get('ResolutionY',0)); rx=int(im.get('ResolutionX',0))
                if rx==w and 0<ry<=h: return cal,ry
            sem=t.sem_metadata
            if sem:
                for k in ('ap_image_pixel_size','ap_pixel_size'):
                    v=sem.get(k)
                    if v and len(v)>=3:
                        factor={'nm':1.,'pm':.001,'µm':1000.,'μm':1000.,'um':1000.,'mm':1e6,'m':1e9}.get(str(v[2]).strip().lower())
                        if factor and float(v[1])>0: cal=Calibration(float(v[1])*factor,float(v[1])*factor,'nm','Zeiss '+k+' (square pixels assumed)'); break
    except Exception: pass
    # Conservative: require a sustained saturated/flat band near the bottom plus transition.
    rows=(raw<.025).mean(axis=1); whites=(raw>.975).mean(axis=1); flat=np.maximum(rows,whites)
    for y in range(int(h*.72),h-12):
        if np.median(flat[y:min(y+16,h)])>.75 and flat[y]>.65 and np.median(flat[max(0,y-12):y])<.35 and np.median(flat[y:])>.65:
            crop=y; break
    return cal,crop

def locate_scale_bar(raw,crop,cal):
    """Locate a candidate on a dark instrument footer, never infer physical calibration from its length.
    Supports conventional left-hand bars and FEI split bars with centered text.
    """
    h,w=raw.shape
    if crop>=h-5:return None
    footer=raw[crop:];fh=len(footer)
    if np.median(footer)>.35:return None
    mask=(footer>.65).astype(np.uint8)
    k=max(9,int(w*.012)) | 1
    m=cv2.morphologyEx(mask,cv2.MORPH_OPEN,np.ones((1,k),np.uint8))
    n,lab,st,cent=cv2.connectedComponentsWithStats(m)
    runs=[]
    for x,y,ww,hh,area in st[1:]:
        if ww>=max(12,k) and ww<w*.45 and hh<=max(7,fh*.12) and y>1 and y+hh<fh-1 and area>=ww:
            runs.append((float(x),float(y+(hh-1)/2),float(x+ww-1),float(ww),float(hh)))
    if 'FEI' in cal.source:
        candidates=[]
        for a in runs:
            for b in runs:
                if a[0]<w*.45 or a[1]>fh*.45 or min(a[3],b[3])<max(20,w*.025) or not (a[2]+5<b[0]) or abs(a[1]-b[1])>2 or not .65<a[3]/b[3]<1.55:continue
                gap=b[0]-a[2]; span=b[2]-a[0]
                if gap>max(a[3],b[3])*1.8 or span>w*.5:continue
                candidates.append((-span/(1+abs(a[3]-b[3])/max(a[3],b[3])),[a[0],crop+(a[1]+b[1])/2,b[2],crop+(a[1]+b[1])/2]))
        return min(candidates,key=lambda q:q[0])[1] if candidates else None
    # Left-hand bar: exclude isolated text strokes by requiring a long horizontal run,
    # at the expected footer position and/or repeated across multiple rows.
    candidates=[]
    for x,y,u,length,thickness in runs:
        if x>w*.12 or y<fh*.12 or y>fh*.9 or length>w*.3:continue
        yy=int(round(y));a=int(x);b=int(u)
        # end ticks in the original threshold mask, if present
        r=max(2,int(fh*.12));lo=max(0,yy-r);hi=min(fh,yy+r+1)
        left=mask[lo:hi,max(0,a-2):a+3].sum(axis=0).max();right=mask[lo:hi,max(0,b-2):b+3].sum(axis=0).max()
        ticks=min(left,right)>thickness+2
        if thickness<2 and not ticks:continue
        score=length*(1.5 if ticks else 1.)/(1+3*x/w)
        candidates.append((score,[x,crop+y,u,crop+y]))
    return max(candidates,key=lambda q:q[0])[1] if candidates else None

def metadata(path,raw):
    cal,crop=_metadata(path,raw)
    cal.bar=locate_scale_bar(raw,crop,cal)
    return cal,crop

def scale_nm_from_text(value):
    import re
    m=re.fullmatch(r'\s*([0-9]+(?:[.,][0-9]+)?(?:[eE][+-]?\d+)?)\s*(nm|µm|μm|um)?\s*',value,re.I)
    if not m:raise ValueError('Enter a positive length such as 100 nm or 1 µm.')
    n=float(m[1].replace(',','.'))*(1000 if (m[2] or 'nm').lower() in ('µm','μm','um') else 1)
    if not np.isfinite(n) or n<=0:raise ValueError('Scale length must be positive and finite.')
    return n

def open_item(path):
    a=read_image(path); cal,crop=metadata(path,a)
    return Item(str(Path(path).resolve()),a,cal,crop,sample=Path(path).stem)

def visible_pore_settings(it):
    """Conservative, adjustable starting point: ~55 nm local contrast radius.
    A 5-pixel equivalent diameter floor is a sampling guard, not microscope resolution.
    """
    q=preset(VISIBLE_PORES)
    r=int(np.clip(round(55/math.sqrt(it.cal.x*it.cal.y)),5,25)) if it.cal.unit=='nm' else 12
    q.background=float(r);q.smooth=1. if r<8 else 1.4
    q.manual_threshold=.42 if r<=5 else .32
    return q

def propose_pore_surface(it,q):
    """Propose bright interior surface support, not a verified solid-phase mask.
    Closing bridges local depressions; erosion rejects the perimeter band.
    """
    r=max(3,int(round(q.background)));g=ndi.gaussian_filter(it.img,q.smooth)
    cl=cv2.morphologyEx(g.astype(np.float32),cv2.MORPH_CLOSE,cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(2*r+1,2*r+1)))
    surface=ndi.gaussian_filter(cl,max(2,r/3))
    if np.ptp(surface)<1e-6:raise ValueError('No distinguishable surface. Select a surface polygon manually.')
    roi=surface>min(.95,float(filters.threshold_otsu(surface))+.04)
    labels=measure.label(roi);sizes=np.bincount(labels.ravel());keep=sizes>=max(64,4*r*r);keep[0]=False
    roi=ndi.binary_erosion(keep[labels],iterations=max(2,r//2))
    if not roi.any():raise ValueError('No automatic surface found. Select a surface polygon manually.')
    return roi

def new_pore_item(source):
    from copy import deepcopy
    return Item(source.path,source.raw,deepcopy(source.cal),source.crop,visible_pore_settings(source),source.sample,source.include)

def is_pore_item(it):
    return (it.applied or {}).get('mode',it.settings.mode) in PORE_MODES

def validate(s):
    if not np.isfinite(s.platelet_min_aspect) or not 1<=s.platelet_min_aspect<=100:raise ValueError("Platelet minimum aspect ratio must be 1–100.")
    for key in ("network_min_branch_px","network_min_width_px","network_max_width_px"):
        if not np.isfinite(getattr(s,key)) or getattr(s,key)<0:raise ValueError("Network lengths and widths must be nonnegative.")
    if s.network_max_width_px and s.network_max_width_px<s.network_min_width_px:raise ValueError("Maximum network width is below minimum.")
    if not (3<=s.nano_min_px<=s.nano_max_px<=2000 and 0<=s.nano_separation<=100 and 0<=s.nano_contrast<=100):raise ValueError("Invalid nanoparticle search range or sensitivity.")
    if not np.isfinite(s.ring_diameter_px) or s.ring_diameter_px<0 or not 5<=s.ring_tolerance<=80 or not 0<=s.ring_sensitivity<=100:raise ValueError("Invalid crowded-ring diameter, tolerance or sensitivity.")
    if not all(0<=v<=100 for v in (s.spike_sensitivity,s.spike_smoothing)):raise ValueError('Spike sensitivity and smoothing must be 0–100.')
    if not all(0<=v<=100 for v in (s.rod_sensitivity,s.rod_connection)):raise ValueError('Rod sensitivity and connection strength must be 0–100.')
    if not 0<=s.rod_strictness<=100:raise ValueError('Rod review strictness must be 0–100.')
    if not 0<=s.background_reject<=100:raise ValueError("Background rejection must be 0–100.")
    for k in ('smooth','background','opening','closing','min_area','max_area','seed_depth','seed_spacing','min_rod_length','rod_width','rod_gap','min_solidity','max_aspect','min_size','max_size'):
        if not np.isfinite(getattr(s,k)) or getattr(s,k)<0: raise ValueError(k+' must be nonnegative')
    if not 0<=s.tem_inner_contrast<=1 or not .1<=s.tem_core_level<=.9: raise ValueError('TEM minimum inner contrast must be 0–1.')
    if not 0<=s.low_ratio<=1 or not 0<=s.edge_weight<=1 or not 0<=s.manual_threshold<=1 or not 0<=s.min_solidity<=1: raise ValueError('Ratios and manual threshold must be 0–1.')
    if not -.5<=s.sensitivity<=.5: raise ValueError('Sensitivity must be -0.5 to +0.5.')
    if s.holes < -1 or s.local_block<3 or s.seed_spacing<1 or s.min_rod_length<2 or s.rod_width<1: raise ValueError('Invalid morphology / marker / rod setting.')
    if s.size_unit not in ('nm','µm','px'):raise ValueError('Invalid size filter unit.')
    if s.max_size and s.max_size<s.min_size:raise ValueError('Maximum particle size is below minimum.')
    if s.max_area and s.max_area<s.min_area: raise ValueError('Maximum area is less than minimum area.')
    if max(s.opening,s.closing)>100 or s.background>2000 or s.smooth>100: raise ValueError('Filter radius too large.')

def prepare(img,s,cache=None):
    key=(img.shape,s.polarity,s.denoise,s.smooth,s.background,s.background_method,s.clahe)
    if cache is not None and key in cache: return cache[key]
    w=img.copy() if s.polarity=='Bright' else 1-img
    if s.clahe: w=exposure.equalize_adapthist(w,clip_limit=.015).astype(np.float32)
    if s.smooth>0:
        if s.denoise=='Median': w=ndi.median_filter(w,size=2*int(round(s.smooth))+1)
        elif s.denoise=='Bilateral': w=cv2.bilateralFilter(w.astype(np.float32),0,.08,max(1,s.smooth))
        elif s.denoise=='Gaussian': w=ndi.gaussian_filter(w,s.smooth)
    if s.background>0:
        if s.background_method=='Gaussian': w=w-ndi.gaussian_filter(w,s.background)
        else:
            r=int(round(s.background)); f=max(1,int(np.ceil(r/35))); small=w[::f,::f]; rr=max(1,int(round(r/f)))
            bg=cv2.morphologyEx(small.astype(np.float32),cv2.MORPH_OPEN,cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(2*rr+1,2*rr+1)))
            if f>1: bg=cv2.resize(bg,(w.shape[1],w.shape[0]),interpolation=cv2.INTER_LINEAR)
            w=w-bg
    lo,hi=np.percentile(w,[.2,99.8]); w=np.clip((w-lo)/max(float(hi-lo),1e-8),0,1).astype(np.float32)
    if cache is not None: cache.clear(); cache[key]=w
    return w

def threshold_image(w,s,roi):
    v=w[roi]
    if not len(v) or np.ptp(v)<1e-7: return np.zeros(w.shape,bool),0.
    funcs={'Otsu':filters.threshold_otsu,'Li':filters.threshold_li,'Triangle':filters.threshold_triangle,'Yen':filters.threshold_yen,'Isodata':filters.threshold_isodata}
    if s.threshold=='Manual': t=s.manual_threshold
    elif s.threshold=='Local': t=filters.threshold_local(w,min(s.local_block|1, max(3,(min(w.shape)-1)|1)),offset=0.)
    elif s.threshold=='Sauvola': t=filters.threshold_sauvola(w,window_size=min(s.local_block|1,max(3,(min(w.shape)-1)|1)))
    else: t=float(funcs[s.threshold](v))
    t=np.clip(t-s.sensitivity,0,1); b=float(np.percentile(v,10)); low=np.minimum(t,b+s.low_ratio*(t-b))
    high=(w>t)&roi
    if s.low_ratio<1 and np.ndim(t)==0: mask=ndi.binary_propagation(high,mask=(w>low)&roi)
    else: mask=high
    return mask,float(np.mean(t))

def guided_mask(w,s,roi):
    """Sample-based intensity classification. Marks are original pixel coordinates.
    Use robust local samples rather than treating every click as a particle center.
    """
    groups={1:[],0:[]}
    for x,y,k in s.teach_marks:
        x,y=int(round(x)),int(round(y))
        if 0<=y<w.shape[0] and 0<=x<w.shape[1] and roi[y,x]:
            yy,xx=np.ogrid[max(0,y-3):min(w.shape[0],y+4),max(0,x-3):min(w.shape[1],x+4)]
            sl=(slice(max(0,y-3),min(w.shape[0],y+4)),slice(max(0,x-3),min(w.shape[1],x+4)))
            hit=((xx-x)**2+(yy-y)**2<=9)&roi[sl]
            if hit.any():groups[int(k)].append(float(np.median(w[sl][hit])))
    if not all(groups.values()):raise ValueError('Mark at least one particle and one background inside the analysis region.')
    fg,bg=map(lambda k:float(np.median(groups[k])),(1,0))
    if abs(fg-bg)<.035:raise ValueError('Particle and background marks have similar brightness. Mark more representative areas or adjust preprocessing.')
    # Direction is learned from marks, so dark particles work as well as bright ones.
    t=bg+(fg-bg)*(.5+.004*s.background_reject)
    mask=((w>t) if fg>bg else (w<t))&roi
    return mask,float(t)

def foreground_mask(w,s,roi):
    if s.teach_marks:
        mask,t=guided_mask(w,s,roi)
    else:
        import copy
        q=copy.copy(s)
        if q.background_reject>0:
            r=q.background_reject/100
            q.low_ratio=q.low_ratio+(1-q.low_ratio)*min(1.,r*2)
            q.sensitivity=max(-.5,q.sensitivity-.20*r)
        mask,t=threshold_image(w,q,roi)
    mask=clean_mask(mask,s,roi)
    return mask,t

def clean_mask(mask,s,roi):
    if s.closing: mask=cv2.morphologyEx(mask.astype(np.uint8),cv2.MORPH_CLOSE,cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(2*s.closing+1,)*2)).astype(bool)
    if s.holes<0: mask=ndi.binary_fill_holes(mask)
    elif s.holes>0:
        if s.mode=='TEM ring / core-rim':
            bounded=ndi.binary_fill_holes(mask)&~mask&roi
            h=measure.label(bounded);sizes=np.bincount(h.ravel());keep=(sizes<=s.holes);keep[0]=False;mask|=keep[h]
        else: mask=morphology.remove_small_holes(mask,area_threshold=s.holes+1)
    if s.opening: mask=cv2.morphologyEx(mask.astype(np.uint8),cv2.MORPH_OPEN,cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(2*s.opening+1,)*2)).astype(bool)
    return mask&roi

def split_mask(mask,w,s):
    cc=measure.label(mask,connectivity=2); markers=np.zeros(mask.shape,np.int32)
    if not s.split or not mask.any(): return cc,markers
    dist=ndi.distance_transform_edt(mask); ds=ndi.gaussian_filter(dist,max(.7,s.smooth*.7))
    # Fixed physical meaning in pixels, independent of the dominant particle radius.
    maxima=morphology.h_maxima(ds,max(.1,s.seed_depth))&mask
    coords=[]
    for r in measure.regionprops(measure.label(maxima)):
        co=r.coords; coords.append(co[np.argmax(ds[co[:,0],co[:,1]])])
    # Suppress nearby markers, but never drop the sole marker of a connected component.
    if coords:
        coords=np.array(coords); order=np.argsort(ds[coords[:,0],coords[:,1]])[::-1]; kept=[]
        for p in coords[order]:
            if not any(cc[tuple(p)]==cc[tuple(q)] and np.linalg.norm(p-q)<s.seed_spacing for q in kept): kept.append(p)
        for i,p in enumerate(kept,1): markers[tuple(p)]=i
    nextid=int(markers.max())+1
    for r in measure.regionprops(cc):
        sl=r.slice; region=r.image
        if not np.any(markers[sl][region]):
            d=np.where(region,ds[sl],-1); yy,xx=np.unravel_index(np.argmax(d),d.shape); markers[yy+sl[0].start,xx+sl[1].start]=nextid; nextid+=1
    grad=filters.sobel(w); grad/=max(float(np.percentile(grad[mask],99)),1e-8)
    topo=-(1-s.edge_weight)*ds/max(float(ds.max()),1e-8)+s.edge_weight*np.clip(grad,0,2)
    return segmentation.watershed(topo,markers,mask=mask),markers

def crowded_ring_labels(img, roi, s):
    """Scale-space normalized ring correlation, followed by measured radial edges.
    Circle templates provide centers only. No fixed radius is used for final labels.
    Unsupported arcs are interpolated only for mostly visible outlines; review required.
    """
    h,w=img.shape; f=min(1.,768/max(h,w)); a=cv2.resize(img,(round(w*f),round(h*f)),interpolation=cv2.INTER_AREA).astype(np.float32)
    a=ndi.gaussian_filter(a,1); valid=cv2.resize(roi.astype(np.uint8),(a.shape[1],a.shape[0]),interpolation=cv2.INTER_NEAREST)>0
    if np.ptp(a[valid])<.025:return np.zeros(img.shape,np.int32),np.zeros(img.shape,np.int32),0.
    expected=s.ring_diameter_px*f/2
    radii=np.geomspace(7,max(8,min(a.shape)*.43),36) if not expected else np.geomspace(max(4,expected*(1-s.ring_tolerance/100)),max(4.1,expected*(1+s.ring_tolerance/100)),19)
    def scan(radii):
        best=np.zeros_like(a); rr=np.zeros_like(a)
        for r in radii:
            k=int(np.ceil(1.25*r)); y,x=np.mgrid[-k:k+1,-k:k+1]; d=np.hypot(x,y)/r
            padded=cv2.copyMakeBorder(a,k,k,k,k,cv2.BORDER_REFLECT)
            for core in (.42,.62,.73):
                t=(.72-.48*((1+np.tanh((d-core)/.07))/2)*((1+np.tanh((1-d)/.09))/2)-.12*((1+np.tanh((core-d)/.07))/2)).astype(np.float32)
                score=cv2.matchTemplate(padded,t,cv2.TM_CCOEFF_NORMED);hit=score>best;best[hit]=score[hit];rr[hit]=r
        best[~valid]=0
        return best,rr
    best,rr=scan(radii)
    if not expected:
        pts=feature.peak_local_max(best,min_distance=5,threshold_abs=.60,exclude_border=False)
        if len(pts):
            # Prefer strong matches, weighting the characteristic scale by occupied area.
            z=rr[tuple(pts.T)]; v=best[tuple(pts.T)]; weights=z*z*v**4
            order=np.argsort(z); expected=float(z[order][np.searchsorted(np.cumsum(weights[order]),weights.sum()/2)])
            radii=np.geomspace(max(4,expected*(1-s.ring_tolerance/100)),max(4.1,expected*(1+s.ring_tolerance/100)),19);best,rr=scan(radii)
    cutoff=.68-.0035*s.ring_sensitivity
    pts=feature.peak_local_max(best,min_distance=max(3,int(expected*.35)),threshold_abs=cutoff,exclude_border=False)
    candidates=[]
    for y,x in pts:
        r=float(rr[y,x]);score=float(best[y,x])
        if any(np.hypot(x-X,y-Y)<.74*(r+R) for Y,X,R,S in candidates):continue
        # An actual dark annulus is required; normalized correlation alone can match noise.
        ang=np.linspace(0,2*np.pi,96,endpoint=False); u=np.linspace(0,1.18,70)
        vals=ndi.map_coordinates(a,[y+r*u[:,None]*np.sin(ang),x+r*u[:,None]*np.cos(ang)],order=1,mode='nearest')
        prof=np.median(vals,axis=1); ring=np.min(prof[25:57]); center=np.median(prof[:15]); outside=np.median(prof[61:])
        if center-ring<.025 or outside-ring<.035:continue
        candidates.append((y,x,r,score))
    labels=np.zeros(img.shape,np.int32); markers=np.zeros_like(labels); cost=np.full(img.shape,np.inf,np.float32)
    next_id=1
    for y,x,r,score in candidates:
        cy=(y+.5)/f-.5;cx=(x+.5)/f-.5; r/=f
        pad=int(np.ceil(r*1.5))+3; x0=max(0,int(cx)-pad);x1=min(w,int(cx)+pad+1);y0=max(0,int(cy)-pad);y1=min(h,int(cy)+pad+1)
        q=ndi.gaussian_filter(img[y0:y1,x0:x1],max(1.,r*.035)); ang=np.linspace(0,2*np.pi,180,endpoint=False); u=np.linspace(.60,1.38,100)
        xx=cx-x0+r*u[:,None]*np.cos(ang); yy=cy-y0+r*u[:,None]*np.sin(ang)
        vals=ndi.map_coordinates(q,[yy,xx],order=1,mode='nearest'); grad=ndi.gaussian_filter1d(vals,1.5,axis=0); grad=np.gradient(grad,axis=0)
        inside=(xx>=0)&(yy>=0)&(xx<q.shape[1]-1)&(yy<q.shape[0]-1)
        prof=np.median(grad,axis=1); j=int(np.argmax(prof)); local=np.arange(max(0,j-15),min(len(u),j+16)); picks=local[np.argmax(grad[local],axis=0)]
        good=inside[picks,np.arange(len(ang))]&(grad[picks,np.arange(len(ang))]>.0015)
        if good.mean()<.45:continue
        # Retain measured angular variations and interpolate poorly supported short arcs.
        radi=np.interp(np.arange(len(ang)),np.flatnonzero(good),u[picks[good]],period=len(ang));radi=ndi.gaussian_filter1d(radi,2,mode='wrap')*r
        py=cy+np.sin(ang)*radi;px=cx+np.cos(ang)*radi
        ys,xs=draw.polygon(py-y0,px-x0,shape=q.shape); ys+=y0;xs+=x0
        k=next_id; d=((ys-cy)**2+(xs-cx)**2)/max(r*r,1); ok=roi[ys,xs]&(d<cost[ys,xs]);ys=ys[ok];xs=xs[ok]
        if not len(ys):continue
        cost[ys,xs]=((ys-cy)**2+(xs-cx)**2)/max(r*r,1);labels[ys,xs]=k;markers[int(round(cy)),int(round(cx))]=k;next_id+=1
    # Competing envelopes are separated by normalized center distance (no double counting).
    # Keep each candidate's central connected component; discard any detached fragments.
    for region in measure.regionprops(labels):
        sl=region.slice; m=region.image; cc=measure.label(m); sizes=np.bincount(cc.ravel());sizes[0]=0;keep=cc==sizes.argmax(); part=labels[sl];part[m&~keep]=0
    return labels,markers,float(expected*2/f)


def append_missed_rings(it, settings):
    """Only append non-overlapping new labels; preserve existing IDs and exclusions."""
    if it.labels is None or (it.applied or {}).get('mode')!=RING:raise ValueError('Analyse core/rim particles first.')
    roi=it.roi if it.roi is not None else np.ones(it.img.shape,bool)
    proposals,_,_=crowded_ring_labels(it.img,roi,settings); new=it.labels.copy(); nextid=int(new.max())+1; added=[]
    for p in measure.regionprops(proposals):
        sl=p.slice; region=p.image; occupied=new[sl]>0
        if np.count_nonzero(region&occupied)>.08*p.area:continue
        target=new[sl];target[region&~occupied]=nextid;added.append(nextid);nextid+=1
    if added:
        # New detections are pending review, not automatically accepted.
        record_edit(it,new,'Find missed spheres (new candidates excluded pending review)',it.excluded|set(added),pending=it.pending_review|set(added));it.warnings=quality(it)
    return added


def crowded_nano_labels(w,roi,s):
    """Multi-scale bright-blob centers with local contrast and gradient watershed.
    Search diameters guide markers, not measured contour size. No hidden particle reconstruction.
    """
    empty=np.zeros(w.shape,np.int32)
    if not roi.any() or np.ptp(w[roi])<1e-6:return empty,empty.copy(),roi&False
    lo,hi=s.nano_min_px,s.nano_max_px
    # Normalize local brightness without flattening small crystal edges.
    local=ndi.gaussian_filter(w,max(3.,hi*.65)); residual=w-local
    contrast=s.nano_contrast/100; z=(1-contrast)*w+contrast*(residual+.5)
    # Broad foreground includes dim crystals if locally bright, but rejects deep gaps.
    t=filters.threshold_otsu(z[roi]); floor=np.percentile(w[roi],12)
    mask=((z>t-.07-s.sensitivity)|((residual>.012)&(w>floor)))&roi
    mask=clean_mask(mask,s,roi);groups=measure.label(mask);sizes=np.bincount(groups.ravel());keep=sizes>=max(4,int(lo*lo*.12));keep[0]=False;mask=keep[groups]
    if s.teach_marks: mask,_=foreground_mask(w,s,roi)
    if not mask.any():return empty,empty.copy(),mask
    sep=s.nano_separation/100
    scales=np.geomspace(max(1.,lo/4),max(1.,hi/4),7)
    response=np.maximum.reduce([(-ndi.gaussian_laplace(z,float(k))*k*k).astype(np.float32) for k in scales])
    dist=ndi.distance_transform_edt(mask);score=np.maximum(response,0)
    cutoff=max(.008,float(np.percentile(score[mask],max(15,65-45*sep))))
    points=feature.peak_local_max(score,min_distance=max(2,int(lo*(.70-.35*sep))),threshold_abs=cutoff,labels=(mask&(dist>=max(1.,lo*.12))).astype(np.uint8),exclude_border=False)
    markers=empty.copy()
    for i,(y,x) in enumerate(points,1):markers[y,x]=i
    cc=measure.label(mask); nxt=len(points)+1
    for r in measure.regionprops(cc):
        if not np.any(markers[r.slice][r.image]):
            yy,xx=np.unravel_index(np.argmax(np.where(r.image,dist[r.slice],-1)),r.image.shape);markers[yy+r.bbox[0],xx+r.bbox[1]]=nxt;nxt+=1
    grad=filters.sobel(ndi.gaussian_filter(z,.65));grad/=max(1e-8,float(np.percentile(grad[mask],95)))
    # Prefer actual intensity valleys and edges over arbitrary nearest-center cuts.
    topo=.60*np.clip(grad,0,2)-.25*z-.15*dist/max(1.,hi/2)
    labels=segmentation.watershed(topo,markers,mask=mask) if s.split and s.mode!=NANO_AGG else cc
    return labels.astype(np.int32),markers,mask


def append_missed_nano(it,q):
    if it.labels is None or (it.applied or {}).get('mode')!=NANO:raise ValueError('Analyse densely packed SEM nanoparticles first.')
    roi=it.roi if it.roi is not None else np.ones(it.img.shape,bool)
    labels,_,_,_,edge,_=analyse_array(it.img,q,it.cal,roi)
    new=it.labels.copy();added=[];nxt=int(new.max())+1
    for r in measure.regionprops(labels):
        occupied=new[r.slice]>0
        if np.count_nonzero(r.image&occupied)>.08*r.area:continue
        new[r.slice][r.image&~occupied]=nxt;added.append(nxt);nxt+=1
    if added:record_edit(it,new,'Find missed nanoparticles (excluded pending review)',it.excluded|set(added),pending=it.pending_review|set(added));it.warnings=quality(it)
    return added

def analyse_array(img,s,cal=None,roi=None,cache=None,progress=None):
    report=progress or (lambda *args:None)
    validate(s); cal=cal or Calibration(); roi=np.ones(img.shape,bool) if roi is None else roi.astype(bool)
    if roi.shape!=img.shape or not roi.any(): raise ValueError('Empty or invalid ROI.')
    if (s.min_size or s.max_size) and s.size_unit!='px' and cal.unit!='nm':raise ValueError('Calibrate image or use px for particle size limits.')
    if s.area_unit=='nm²' and cal.unit!='nm': raise ValueError('Calibrate image before using nm² limits.')
    if s.mode in ('TEM dark particles','TEM ring / core-rim') and s.polarity!='Dark':raise ValueError('This TEM preset requires Dark foreground. For bright particles choose Generic particles instead.')
    if s.mode==MIXED:
        from sem_mixed import propose
        return propose(img,roi,s.mixed_examples,report)
    report(5,"Preprocessing"); w=prepare(img,s,cache)
    if s.mode==RING and s.ring_assisted and s.split:
        report(25,"Finding individual ring centers and refining boundaries")
        labels,markers,diam=crowded_ring_labels(img,roi,s); mask=labels>0;t=None
    elif s.mode in (NANO,NANO_AGG):
        report(25,"Finding multi-scale nanoparticle centers");labels,markers,mask=crowded_nano_labels(w,roi,s);t=None
    else:
        report(30,"Thresholding"); mask,t=foreground_mask(w,s,roi)
    if s.mode==VISIBLE_PORES and np.all(roi):raise ValueError('Choose or propose a particle surface before pore analysis. Use select Visible surface pores and Analyse current image.')
    if s.mode=='Pores' and np.all(roi):
        # The user needs to restrict this to a particle surface; do not imply exterior voids are pores.
        pass
    report(50,"Separating regions")
    if s.mode not in (NANO,NANO_AGG) and not (s.mode==RING and s.ring_assisted and s.split):labels,markers=split_mask(mask,w,s)
    if np.any((labels>0)&~mask):raise RuntimeError('Segmentation labels extend beyond foreground mask. Reanalyse.')
    report(65,"Filtering regions"); factor=cal.x*cal.y if s.area_unit=='nm²' else 1.
    counts=np.bincount(labels.ravel()); keep=(counts*factor>=s.min_area)
    if s.max_area: keep &= counts*factor<=s.max_area
    keep[0]=False; labels=np.where(keep[labels],labels,0).astype(np.int32)
    edge=np.zeros_like(labels)
    if s.exclude_edge:
        border=roi&~ndi.binary_erosion(roi,border_value=0); ids=np.unique(labels[border]); ids=ids[ids>0]
        hit=np.isin(labels,ids); edge=np.where(hit,labels,0); labels[hit]=0
    labels=segmentation.relabel_sequential(labels)[0].astype(np.int32)
    return labels,w,mask,markers,edge,t

def contour_points(region,cal):
    # OpenCV contours of pixel cells approximated by pixel centres; use skimage half-pixel contour.
    cs=measure.find_contours(np.pad(region.image,1).astype(float),.5)
    if not cs: return np.zeros((0,2)),0.,0
    c=max(cs,key=len); p=np.c_[(c[:,1]-1)*cal.x,(c[:,0]-1)*cal.y]
    per=sum(float(np.linalg.norm(np.diff(np.c_[q[:,1]*cal.x,q[:,0]*cal.y],axis=0),axis=1).sum()) for q in cs)
    c2=np.asarray(c[:,::-1],np.float32).reshape(-1,1,2); n=len(cv2.approxPolyDP(c2,.02*cv2.arcLength(c2,True),True))
    return p,per,n

def shape_name(circ,elong,sol,n):
    if sol<.8: return 'Irregular / concave'
    if elong>=3: return 'Rod-like'
    if elong>=1.45: return 'Elongated'
    if n==3 and sol>.9: return 'Triangular'
    if n==4 and sol>.9: return 'Quadrilateral'
    if n in (5,6) and sol>.9: return 'Faceted'
    return 'Circular' if circ>=.85 and elong<1.2 else 'Near-circular'

COLUMNS=['id','x_px','y_px','x','y','area','ecd','feret_max','feret_min','major_axis','minor_axis','perimeter','aspect_ratio','elongation','circularity','solidity','convexity','eccentricity','orientation_deg','polygon_vertices','mean_intensity','shape','extent','hole_fraction','local_width','nearest_center','rect_length','rect_width','rectangularity','edge_length','manual','unit']
# v101 cube / faceted metrics. rect_length/rect_width: sides of the minimum-area bounding
# rectangle of the projected outline (calibrated). edge_length: mean rectangle side, only
# for near-square, well-filled outlines (aspect <= 1.25, rectangularity >= 0.86), i.e. a cube
# seen roughly face-on; NaN otherwise (tilted cubes project as hexagons, not squares).
EDGE_MAX_ASPECT=1.25;EDGE_MIN_RECT=.86
def rectangle_metrics(p,area):
    if len(p)<3:return np.nan,np.nan,np.nan,np.nan
    (_,_),(a,b),_=cv2.minAreaRect(np.asarray(p,np.float32));L,W=max(a,b),min(a,b)
    if W<=0:return float(L),float(W),np.nan,np.nan
    rect=min(1.,area/(L*W));edge=(L+W)/2 if L/W<=EDGE_MAX_ASPECT and rect>=EDGE_MIN_RECT else np.nan
    return float(L),float(W),float(rect),float(edge)
def measurements(labels,img,cal,manual=(),only_ids=None):
    rows=[]
    for r in measure.regionprops(labels,intensity_image=img):
        if only_ids is not None and r.label not in only_ids:continue
        a=float(r.area)*cal.x*cal.y; p,per,n=contour_points(r,cal)
        hull=p; hp=per; fmax=fmin=0.
        if len(p)>=3:
            try:
                hull=p[spatial.ConvexHull(p).vertices]; hp=float(np.linalg.norm(np.roll(hull,-1,axis=0)-hull,axis=1).sum()); fmax=float(spatial.distance.pdist(hull).max())
                e=np.roll(hull,-1,axis=0)-hull; normal=np.c_[-e[:,1],e[:,0]]/np.maximum(np.linalg.norm(e,axis=1)[:,None],1e-12); fmin=float(np.ptp(hull@normal.T,axis=0).min())
            except (ValueError,spatial.QhullError): pass
        coords=r.coords.astype(float); phys=coords[:,::-1]*[cal.x,cal.y]; centered=phys-phys.mean(axis=0); cov=centered.T@centered/max(len(coords),1)+np.diag([cal.x**2,cal.y**2])/12
        ev,vec=np.linalg.eigh(cov); minor,major=4*np.sqrt(np.maximum(ev,1e-12)); elong=major/minor; orient=float(np.degrees(np.arctan2(-vec[1,1],vec[0,1]))%180)
        circ=min(1.,4*np.pi*a/max(per,1e-9)**2); sol=float(r.solidity); rl,rw,rect,edge=rectangle_metrics(p,a); rr=ndi.distance_transform_edt(np.pad(r.image,1),sampling=(cal.y,cal.x))[1:-1,1:-1]
        rows.append(dict(id=int(r.label),x_px=r.centroid[1],y_px=r.centroid[0],x=r.centroid[1]*cal.x,y=r.centroid[0]*cal.y,area=a,ecd=2*np.sqrt(a/np.pi),feret_max=fmax,feret_min=fmin,major_axis=major,minor_axis=minor,perimeter=per,aspect_ratio=fmax/max(fmin,1e-12),elongation=elong,circularity=circ,solidity=sol,convexity=min(1.,hp/max(per,1e-12)),eccentricity=np.sqrt(max(0,1-(minor/major)**2)),orientation_deg=orient,polygon_vertices=n,mean_intensity=float(img[r.slice][r.image].mean()),shape=shape_name(circ,elong,sol,n),extent=r.extent,hole_fraction=1-r.area/max(1,r.area_filled),local_width=2*rr.max(),nearest_center=np.nan,rect_length=rl,rect_width=rw,rectangularity=rect,edge_length=edge,manual=int(r.label) in manual,unit=cal.unit))
    df=pd.DataFrame(rows,columns=COLUMNS)
    if len(df)>1: df['nearest_center']=spatial.cKDTree(df[['x','y']]).query(df[['x','y']],k=2)[0][:,1]
    return df

def line_array(lines,source='line detector'):
    """Return N x 4 endpoint rows for OpenCV or Hough outputs.

    OpenCV commonly returns N x 1 x 4, but flat N x 4 and one-line
    variants must not be indexed as if they had a singleton axis.
    Hough returns N x 2 x 2 endpoint pairs. Empty results are normal.
    """
    if lines is None:return np.empty((0,4),dtype=float)
    a=np.asarray(lines,dtype=float)
    if a.size==0:return np.empty((0,4),dtype=float)
    if a.ndim==1 and a.size==4 or a.ndim>=2 and (a.shape[-1]==4 or a.shape[-2:]==(2,2)):
        a=a.reshape(-1,4)
    else:raise ValueError(f'{source}: unexpected line endpoint array shape {a.shape}')
    return a[np.isfinite(a).all(axis=1)]


def grayscale_line_array(result):
    # OpenCV Python detect() normally returns (lines, widths, precision, nfa).
    # Some wrappers return the array directly; never discard its first row.
    lines=result[0] if isinstance(result,tuple) else result
    return line_array(lines,'Grayscale line detector')


def _legacy_rod_candidates(w,mask,s,cal,roi=None):
    """Visible straight segments, not reconstructed hidden primary particles."""
    # Hough line proposals on the foreground skeleton and intensity ridge edges.
    sk=morphology.skeletonize(mask)
    # probabilistic Hough is deterministic with a seeded RNG where supported.
    kwargs=dict(threshold=max(8,s.min_rod_length//3),line_length=s.min_rod_length,line_gap=s.rod_gap)
    try: lines=transform.probabilistic_hough_line(sk,**kwargs,rng=0)
    except TypeError: lines=transform.probabilistic_hough_line(sk,**kwargs,seed=0)
    dt=ndi.distance_transform_edt(mask,sampling=(cal.y,cal.x)); proposals=[]
    for x0,y0,x1,y1 in np.rint(line_array(lines,'Skeleton line detector')).astype(int):
        if not (0<=x0<mask.shape[1] and 0<=x1<mask.shape[1] and 0<=y0<mask.shape[0] and 0<=y1<mask.shape[0]):continue
        dx=x1-x0;dy=y1-y0; L=np.hypot(dx*cal.x,dy*cal.y)
        if L<=0: continue
        rr,cc=draw.line(y0,x0,y1,x1); vals=dt[rr,cc]; supported=vals>0
        if supported.mean()<.75: continue
        width=2*float(np.median(vals[supported])); angle=float(np.degrees(np.arctan2(-dy*cal.y,dx*cal.x))%180)
        if L<2.5*width or width>2*s.rod_width*max(cal.x,cal.y): continue
        proposals.append(dict(x0=x0,y0=y0,x1=x1,y1=y1,length=float(L),width=width,angle=angle,status='unverified',source='skeleton Hough',confidence='review required',width_source='approximate median distance transform diameter'))
    proposals.sort(key=lambda p:-p['length']); kept=[]
    for p in proposals:
        a=np.array([p['x0'],p['y0']],float); b=np.array([p['x1'],p['y1']],float); d=b-a; l=np.linalg.norm(d); u=d/l; duplicate=False
        for q in kept:
            da=min(abs(p['angle']-q['angle']),180-abs(p['angle']-q['angle']))
            if da>12: continue
            c=np.array([q['x0'],q['y0']],float); e=np.array([q['x1'],q['y1']],float); proj=np.array([(c-a)@u,(e-a)@u]); overlap=max(0,min(l,proj.max())-max(0,proj.min())); v=(c+e)/2-a; perp=abs(u[0]*v[1]-u[1]*v[0])
            if perp<s.rod_width and overlap>.55*min(l,np.linalg.norm(e-c)): duplicate=True; break
        if not duplicate: kept.append(p)
    # Only isolated, elongated, compact components qualify for automatic acceptance.
    # Hough lines through overlapping components remain review proposals.
    reliable=[]
    # The slider adjusts the isolated-component gate, never accepts crossing Hough lines.
    strict=s.rod_strictness/100.;min_sol=.85+.10*strict;min_ar=2.8+strict;max_cv=.36-.20*strict
    roi_border=None if roi is None else roi&~ndi.binary_erosion(roi,border_value=0)
    for r in measure.regionprops(measure.label(mask)):
        y0,x0,y1,x1=r.bbox
        if y0==0 or x0==0 or y1==mask.shape[0] or x1==mask.shape[1]:continue
        if roi_border is not None and roi_border[r.coords[:,0],r.coords[:,1]].any():continue
        if r.area<30 or r.solidity<min_sol or r.axis_major_length/max(r.axis_minor_length,1)<min_ar:continue
        xy=r.coords[:,::-1].astype(float);c=xy.mean(axis=0);_,_,vh=np.linalg.svd(xy-c,full_matrices=False);u=vh[0];v=np.array([-u[1],u[0]]);along=(xy-c)@u;cross=(xy-c)@v
        lo,hi=along.min(),along.max();span=hi-lo
        if span<s.min_rod_length:continue
        widths=[]
        for f in np.linspace(.2,.8,7):
            near=cross[np.abs(along-(lo+f*span))<=1.5]
            if len(near)>1:widths.append((near.max()-near.min()+1)*np.hypot(v[0]*cal.x,v[1]*cal.y))
        if len(widths)<6 or np.std(widths)/max(np.mean(widths),1e-9)>max_cv:continue
        a=c+lo*u;b=c+hi*u;delta=(b-a)*[cal.x,cal.y];length=float(np.linalg.norm(delta));width=float(np.mean(widths))
        if length/width<min_ar:continue
        reliable.append(dict(x0=float(a[0]),y0=float(a[1]),x1=float(b[0]),y1=float(b[1]),length=length,width=width,angle=float(np.degrees(np.arctan2(-delta[1],delta[0]))%180),status='accepted',source='automatic isolated compact rod',confidence='high (geometric heuristic)',width_source='7 transverse sections'))
    # Remove duplicate Hough proposals inside automatically accepted components.
    def duplicate(p,q):
        a=np.array([q['x0'],q['y0']]);b=np.array([q['x1'],q['y1']]);d=b-a
        pts=np.array([[p['x0'],p['y0']],[p['x1'],p['y1']]])
        t=np.clip((pts-a)@d/max(d@d,1e-9),0,1)
        return np.max(np.linalg.norm(pts-a-t[:,None]*d,axis=1))<=max(3,q['width']/min(cal.x,cal.y)*.6)
    return reliable+[p for p in kept if not any(duplicate(p,q) for q in reliable)]


def rod_geometry(l,cal):
    """Projected oriented rectangle in source-image pixels (not a traced contour)."""
    a=np.array([l['x0'],l['y0']],float);b=np.array([l['x1'],l['y1']],float)
    scale=np.array([cal.x,cal.y],float);d=(b-a)*scale;length=np.linalg.norm(d);width=l.get('width',np.nan)
    if length<=0 or not np.isfinite(width) or width<=0:return None
    offset=np.array([-d[1],d[0]])/length*width/2/scale
    return np.array([a+offset,b+offset,b-offset,a-offset])


def rod_duplicate(a,b,cal,overlap_fraction=.62):
    """Require overlapping projected axes AND similar lateral center; preserve parallel neighbors."""
    p,q=np.array([[a['x0'],a['y0']],[a['x1'],a['y1']]],float);r,t=np.array([[b['x0'],b['y0']],[b['x1'],b['y1']]],float)
    d=q-p;e=t-r;L=np.linalg.norm(d);M=np.linalg.norm(e)
    if min(L,M)<1:return False
    u=d/L;v=e/M
    if abs(u@v)<np.cos(np.deg2rad(10)):return False
    n=np.array([-u[1],u[0]]);proj=(np.array([r,t])-p)@u
    overlap=max(0,min(L,proj.max())-max(0,proj.min()))
    if overlap<overlap_fraction*min(L,M):return False
    wa=a.get('width',np.nan);wb=b.get('width',np.nan)
    if not (np.isfinite(wa) and np.isfinite(wb) and min(wa,wb)>0):tol=1.5
    else:tol=max(1.1,min(wa,wb)/np.hypot(n[0]*cal.x,n[1]*cal.y)*.30)
    # Compare the two centers at the shared longitudinal midpoint, not a distant endpoint.
    at=(max(0,proj.min())+min(L,proj.max()))/2
    delta=(r-p)@n+(at-proj[0])/(proj[1]-proj[0]+1e-12)*((t-r)@n)
    return abs(delta)<=tol


def rod_candidates(w,mask,s,cal,roi=None,raw=None,search_roi=None):
    """Hybrid, multi-scale *visible* rod proposals; only isolated verified-by-geometry shapes auto-accept.
    Original grayscale edges complement foreground skeletons. No hidden ends are asserted.
    """
    from copy import copy
    mask=np.asarray(mask,bool);h,nx=mask.shape
    raw=np.asarray(raw if raw is not None else w,np.float32)
    if raw.shape!=mask.shape:raise ValueError('Rod grayscale and mask dimensions differ.')
    if s.polarity=='Dark':raw=1-raw
    if not mask.any():return []
    if search_roi is not None:
        search_roi=np.asarray(search_roi,bool)
        if search_roi.shape!=mask.shape:raise ValueError('Search area shape mismatch.')
    scale=float(np.clip(nx/1024,.45,4.));sense=float(s.rod_sensitivity)/100
    adapt=scale if s.rod_adaptive else 1.;minlen=max(4.,float(s.min_rod_length)*adapt);maxwidth=max(3.,float(s.rod_width)*adapt);dt=ndi.distance_transform_edt(mask).astype(np.float32)
    smooth=ndi.gaussian_filter(raw,max(.5,.65*scale));candidates=[]
    def sample(arr,xy):return ndi.map_coordinates(arr,[xy[...,1],xy[...,0]],order=1,mode='constant',cval=0,prefilter=False)
    def band_ok(length):
        return s.rod_small if length<25*scale else s.rod_medium if length<65*scale else s.rod_large
    def proposal(a,b,width_px=None,source='skeleton',refine=True):
        a=np.asarray(a,float);b=np.asarray(b,float);d=b-a;L=np.linalg.norm(d)
        if L<max(4,minlen*.65):return None
        u=d/L;n=np.array([-u[1],u[0]]);center=(a+b)/2
        if search_roi is not None:
            x,y=np.rint(center).astype(int)
            if not (0<=x<nx and 0<=y<h and search_roi[y,x]):return None
        pts=a+np.linspace(.08,.92,13)[:,None]*d;dd=sample(dt,pts);inside=dd>.20
        if inside.mean()<(.80-.16*sense) or not inside.any():return None
        if width_px is None:width_px=2*float(np.median(dd[inside]))
        if not np.isfinite(width_px) or width_px<1.7 or width_px>maxwidth*1.65:return None
        if L<max(minlen*.70,1.8*width_px):return None
        # Estimate local width using the contiguous foreground span crossing the centerline.
        offs=np.arange(-max(3,math.ceil(width_px*1.4)),max(3,math.ceil(width_px*1.4))+1,dtype=float)
        spans=[];centers=[]
        for point in a+np.linspace(.15,.85,9)[:,None]*d:
            vals=sample(dt,point+offs[:,None]*n)>.35;mid=len(offs)//2
            if not vals[mid]:continue
            i=j=mid
            while i>0 and vals[i-1]:i-=1
            while j<len(offs)-1 and vals[j+1]:j+=1
            span=j-i+1
            if i>0 and j<len(offs)-1 and .50*width_px<=span<=1.65*width_px:
                spans.append(span);centers.append((offs[i]+offs[j])/2)
        if spans:
            med=float(np.median(spans))
            if source!='parallel grayscale edges' or .65*width_px<=med<=1.35*width_px:
                width_px=med
                shift=float(np.clip(np.median(centers),-.35*width_px,.35*width_px));a+=shift*n;b+=shift*n
        # Grow visible ends only while the center and transverse samples remain supported.
        # This is deliberately capped; connected/occluded ends stay review proposals.
        if refine:
            for side in (0,1):
                end=a.copy() if side==0 else b.copy();direction=(-u if side==0 else u)
                steps=min(int(max(2,width_px*1.7)),int(max(2,L*.5)),32*max(1,int(scale)))
                for k in range(1,steps+1):
                    p=end+k*direction
                    if not (1<=p[0]<nx-2 and 1<=p[1]<h-2):break
                    cross=p+np.array([-.28,0,.28])[:,None]*width_px*n
                    if sample(dt,cross).min()<.45:break
                    if float(sample(dt,p[None,:])[0])>width_px*1.25:break
                    if side==0:a=p
                    else:b=p
        d=b-a;L=np.linalg.norm(d)
        if L<minlen or L<width_px*(2.0-.3*sense) or not band_ok(L):return None
        # Confirm centerline and central strip have foreground support after refinement.
        pts=a+np.linspace(0,1,max(9,min(100,int(L))))[:,None]*d
        support=float(np.mean(sample(dt,pts)>.25))
        strip=float(np.mean(sample(dt,pts[:,None,:]+np.array([-.25,0,.25])[None,:,None]*width_px*n)>.25))
        if support<.80-.12*sense or strip<.76-.10*sense:return None
        delta=d*np.array([cal.x,cal.y]);length=float(np.linalg.norm(delta))
        # Width measured perpendicular in physical space; anisotropic pixels supported.
        un=delta/length;physical_normal=np.array([-un[1],un[0]])
        width=abs(float((n*np.array([cal.x,cal.y]))@physical_normal))*width_px
        if width<=0:return None
        q=dict(x0=float(a[0]),y0=float(a[1]),x1=float(b[0]),y1=float(b[1]),length=length,width=width,angle=float(np.degrees(np.arctan2(-delta[1],delta[0]))%180),status='unverified',source=source,confidence='review required',width_source='transverse foreground sections' if spans else 'paired edge separation' if source=='parallel grayscale edges' else 'approximate distance transform',foreground_support=support,strip_support=strip)
        q['proposal_score']=float(.5*support+.3*strip+.12*(source=='parallel grayscale edges')+.08*min(1,len(spans)/7))
        return q
    # Keep the existing conservative isolated-component gate; do not let extra proposals auto-accept.
    base=copy(s);base.min_rod_length=max(4,round(minlen));base.rod_width=max(2,round(maxwidth/2));base.rod_gap=max(1,round(s.rod_gap))
    isolated=[p for p in _legacy_rod_candidates(w,mask,base,cal,roi) if p['status']=='accepted']
    reliable=[]
    for p in isolated:
        L=np.hypot(p['x1']-p['x0'],p['y1']-p['y0'])
        cx=int(round((p['x0']+p['x1'])/2));cy=int(round((p['y0']+p['y1'])/2))
        if band_ok(L) and (search_roi is None or search_roi[cy,cx]):p['proposal_score']=1.;reliable.append(p)
    if s.rod_skeleton:
        sk=morphology.skeletonize(mask)
        lengths=[]
        if s.rod_small:lengths.append(max(4,round(minlen*.7)))
        if s.rod_medium:lengths.append(max(6,round(23*scale)))
        if s.rod_large:lengths.append(max(10,round(50*scale)))
        for length in sorted(set(lengths)):
            kwargs=dict(threshold=max(4,round(length*(.45-.25*sense))),line_length=length,line_gap=max(1,round(min(s.rod_gap,length*.25))))
            try:lines=transform.probabilistic_hough_line(sk,**kwargs,rng=0)
            except TypeError:lines=transform.probabilistic_hough_line(sk,**kwargs,seed=0)
            for x0,y0,x1,y1 in line_array(lines,'Multi-scale skeleton detector'):
                q=proposal((x0,y0),(x1,y1),source='multi-scale skeleton')
                if q:candidates.append(q)
    if s.rod_edges:
        # Detect actual grayscale edges at more than one smoothing scale, then pair opposite lateral edges.
        lsd=cv2.createLineSegmentDetector(cv2.LSD_REFINE_STD)
        edges=[]
        for sigma in sorted(set([max(.45,.55*scale),max(.8,1.35*scale)])):
            u8=np.uint8(np.clip(ndi.gaussian_filter(raw,sigma)*255,0,255));lines=grayscale_line_array(lsd.detect(u8))
            for x0,y0,x1,y1 in lines:
                a=np.array([x0,y0]);b=np.array([x1,y1]);d=b-a;L=np.linalg.norm(d)
                if L<max(5,minlen*.55) or L>max(h,nx):continue
                u=d/L;n=np.array([-u[1],u[0]]);p=a+np.linspace(.1,.9,7)[:,None]*d
                # Keep only edges close to measured foreground and with a consistent contrast sign.
                offset=max(1.2,1.5*scale);left=sample(smooth,p+offset*n);right=sample(smooth,p-offset*n);contrast=float(np.median(left-right))
                if abs(contrast)<.025-.013*sense:continue
                if max(np.mean(sample(dt,p+offset*n)>.15),np.mean(sample(dt,p-offset*n)>.15))<.57:continue
                if contrast<0:a,b=b,a;u=-u;n=-n
                edges.append((a,b,u,n,L,abs(contrast)))
        edges=sorted(edges,key=lambda e:-(e[4]*e[5]))[:1800]
        if edges:
            starts=np.array([e[0] for e in edges]);ends=np.array([e[1] for e in edges]);dirs=np.array([e[2] for e in edges]);lens=np.array([e[4] for e in edges]);norms=np.array([e[3] for e in edges])
            for i,(a,b,u,n,L,contrast) in enumerate(edges):
                # Oppositely directed normals: both bright sides face the proposed rod interior.
                parallel=(dirs@u)<-np.cos(np.deg2rad(8+5*sense));off=(starts-a)@n;off2=(ends-a)@n;widths=(off+off2)/2
                p0=(starts-a)@u;p1=(ends-a)@u;lo=np.maximum(0,np.minimum(p0,p1));hi=np.minimum(L,np.maximum(p0,p1));over=hi-lo
                valid=parallel&(widths>=max(1.8,1.5*scale))&(widths<=maxwidth)&(np.abs(off-off2)<np.maximum(2.,widths*.40))&(over>=np.maximum(max(4,minlen*.55),.48*np.minimum(L,lens)))&(over>=1.65*widths)
                ids=np.flatnonzero(valid)
                if not len(ids):continue
                scores=over[ids]/np.maximum(widths[ids],1)+.3*np.array([edges[j][5] for j in ids]);ids=ids[np.argsort(-scores)[:3]]
                for j in ids:
                    if j<=i:continue
                    width=float(widths[j]);aa=a+lo[j]*u+width/2*n;bb=a+hi[j]*u+width/2*n
                    q=proposal(aa,bb,width,'parallel grayscale edges')
                    if q:candidates.append(q)
    def consolidate(seq):
        # Favor long, well-supported candidates with a modest edge-evidence bonus.
        out=list(reliable)
        def key(p):return -(p['length']*(.7+.3*p.get('proposal_score',.8)))
        for p in sorted(seq,key=key):
            if not any(rod_duplicate(p,q,cal) for q in out):out.append(p)
            if len(out)>=900:break
        return out
    kept=consolidate(candidates)
    if s.rod_reconnect and s.rod_connection>0:
        # Join only nearly collinear visible fragments with comparable width and image support.
        # Joined hypotheses are explicitly unverified (not reconstructed hidden rods).
        extra=[];pending=[p for p in kept if p['status']=='unverified'];gap_fraction=s.rod_connection/100
        for i,p in enumerate(pending):
            a,b=np.array([[p['x0'],p['y0']],[p['x1'],p['y1']]],float);u=(b-a)/np.linalg.norm(b-a);n=np.array([-u[1],u[0]]);lp=np.linalg.norm(b-a);wp=p['width']/np.hypot(n[0]*cal.x,n[1]*cal.y)
            best=None;bestgap=np.inf
            for q in pending[i+1:]:
                c,e=np.array([[q['x0'],q['y0']],[q['x1'],q['y1']]],float);lq=np.linalg.norm(e-c)
                if abs(u@(e-c)/lq)<np.cos(np.deg2rad(6+5*gap_fraction)):continue
                if not .65<=q['width']/p['width']<=1.55:continue
                proj=(np.array([c,e])-a)@u;order=np.argsort(proj);lo,hi=proj[order];perp=np.max(np.abs((np.array([c,e])-a)@n))
                if perp>max(1.3,.32*wp):continue
                gap=max(lo-lp,-hi,0)
                if gap<.5 or gap>min(max(2,s.rod_gap)*(0.5+gap_fraction),wp*(.7+gap_fraction)) or gap>=bestgap:continue
                st,en=(b,np.array([c,e])[order[0]]) if lo>=lp else (np.array([c,e])[order[1]],a)
                bridge=st+np.linspace(0,1,max(5,round(gap)+2))[:,None]*(en-st)
                if np.mean(sample(dt,bridge)>.2)<.65:continue
                if np.median(sample(smooth,bridge))<min(np.median(sample(smooth,np.array([a,b]))),np.median(sample(smooth,np.array([c,e]))))-.14:continue
                aa=a+min(0,lo)*u;bb=a+max(lp,hi)*u
                cand=proposal(aa,bb,wp,'aligned fragments — inferred join',refine=False)
                if cand:cand['inferred_join']=True;best=cand;bestgap=gap
            if best:extra.append(best)
        # Keep alternatives only if not redundant with a stronger already found geometry.
        if extra:kept=consolidate([p for p in kept if p['status']!='accepted']+extra)
    for p in kept:
        geom=rod_geometry(p,cal)
        edge=geom is not None and (np.any(geom[:,0]<.5) or np.any(geom[:,0]>=nx-1.5) or np.any(geom[:,1]<.5) or np.any(geom[:,1]>=h-1.5))
        if geom is not None and roi is not None:
            corners=np.rint(geom).astype(int);corners[:,0]=np.clip(corners[:,0],0,nx-1);corners[:,1]=np.clip(corners[:,1],0,h-1);edge=edge or not np.all(roi[corners[:,1],corners[:,0]])
        if edge:p['edge_cut']=True;p['status']='unverified';p['confidence']='possible image-edge truncation'
    return kept


def append_missed_rods(it,proposals):
    """Preserve all existing statuses, edited endpoints, and width measurements."""
    out=[]
    for p in proposals:
        if any(rod_duplicate(p,q,it.cal) for q in it.lines+out):continue
        p=dict(p);p['status']='unverified';p['source']='additional search | '+p['source'];p['reviewed_by_user']=False;out.append(p)
    return out


def rod_metric(opt):
    return {'Rod lengths':'length','Rod widths':'width','Rod aspect ratios':'aspect_ratio','Rod orientation':'angle'}.get(opt.get('kind'),'length')

def rod_value(l,key):
    return l['length']/l['width'] if key=='aspect_ratio' and np.isfinite(l['width']) and l['width']>0 else l.get(key,np.nan)

def batch_rod_matches(it, limits, unit, exclude_edge=True, deduplicate=True, skip_inferred=True):
    """Pending visible segments only; range limits are inclusive, zero disables a bound."""
    factor=1000. if unit=='µm' else 1.
    limits=[float(v or 0) for v in limits]
    if any(not np.isfinite(v) or v<0 for v in limits):raise ValueError('Limits must be finite, non-negative numbers.')
    lo,hi,wlo,whi,ar=limits
    if (hi and lo>hi) or (whi and wlo>whi):raise ValueError('Minimum cannot exceed maximum.')
    h,w=it.img.shape
    def duplicate(a,b):return rod_duplicate(a,b,it.cal)
    kept=[l for l in it.lines if l['status']=='accepted']; ids=[]
    roi_edge=None if it.roi is None else it.roi&~ndi.binary_erosion(it.roi,border_value=0)
    for j,l in sorted(enumerate(it.lines),key=lambda p:-p[1]['length']):
        if l['status']!='unverified' or (skip_inferred and l.get('inferred_join')):continue
        length=l['length']/factor; width=l['width']/factor
        if not np.isfinite(length) or length<=0 or length<lo or (hi and length>hi):continue
        if (wlo or whi or ar) and (not np.isfinite(width) or width<=0):continue
        if wlo and width<wlo or whi and width>whi or ar and length/width<ar:continue
        if exclude_edge:
            if l.get('edge_cut'):continue
            margin=max(2,l['width']/min(it.cal.x,it.cal.y)/2) if np.isfinite(l['width']) else 2
            pts=[(l['x0'],l['y0']),(l['x1'],l['y1'])]
            if any(x<margin or y<margin or x>=w-margin or y>=h-margin for x,y in pts):continue
            if roi_edge is not None:
                rr,cc=draw.line(round(pts[0][1]),round(pts[0][0]),round(pts[1][1]),round(pts[1][0]))
                if not it.roi[rr,cc].all() or roi_edge[rr,cc].any():continue
        if deduplicate and any(duplicate(l,q) for q in kept):continue
        ids.append(j);kept.append(l)
    return sorted(ids)

def rod_mode(it):
    return it is not None and (it.applied or {}).get('mode',it.settings.mode)=='Rods / needles'

TEM_MODES=('TEM dark particles','TEM ring / core-rim')
TEM_METRICS=['inner_contrast_diameter','apparent_rim_thickness','inner_contrast','inner_radius_px']
SPIKE_METRICS=['body_diameter','overall_diameter','spike_height','spike_width','spike_count','spike_spacing','radial_roughness']
TEM_LABELS={'ecd':'Outer particle diameter','inner_contrast_diameter':'Inner contrast diameter','apparent_rim_thickness':'Apparent rim thickness','overall_diameter':'Overall envelope diameter','body_diameter':'Main body diameter','spike_height':'Spike height','spike_width':'Spike width (half prominence)','spike_count':'Visible spike candidates / sphere','spike_spacing':'Estimated spike spacing','radial_roughness':'Radial roughness'}
def tem_radial_profile(it,row):
    # Sample concentric physical circles (ellipses in pixel coordinates if pixel pitches differ).
    R=float(row.ecd)/2;rx=R/it.cal.x;ry=R/it.cal.y;cx=float(row.x_px);cy=float(row.y_px)
    a=it.img; padx=int(np.ceil(rx*1.1))+5;pady=int(np.ceil(ry*1.1))+5
    x0=max(0,int(cx)-padx);x1=min(a.shape[1],int(cx)+padx+1);y0=max(0,int(cy)-pady);y1=min(a.shape[0],int(cy)+pady+1)
    q=ndi.gaussian_filter(a[y0:y1,x0:x1],(max(1.,ry*.012),max(1.,rx*.012)));t=np.linspace(0,2*np.pi,180,endpoint=False);f=np.linspace(0,1,201)
    xx=cx-x0+rx*f[:,None]*np.cos(t);yy=cy-y0+ry*f[:,None]*np.sin(t)
    v=ndi.map_coordinates(q,[yy,xx],order=1,mode='nearest');prof=ndi.gaussian_filter1d(np.median(v,axis=1),2)
    return f,prof,v

def tem_inner_metrics(it, row):
    # Contrast-defined interface only. A projected TEM image cannot establish a hollow interior.
    r=float(row.ecd)/(2*np.sqrt(it.cal.x*it.cal.y))
    if r<12 or row.solidity<.85 or row.elongation>1.35:return [np.nan]*4
    f,prof,v=tem_radial_profile(it,row)
    polarity=(it.applied or {}).get('tem_inner_polarity',it.settings.tem_inner_polarity)
    if polarity=='Dark center' or (polarity=='Both' and abs(np.median(prof[10:50])-np.max(prof[90:171]))>abs(np.median(prof[10:50])-np.min(prof[90:171]))):prof=-prof;v=-v
    center=float(np.median(prof[10:50])); band=np.arange(90,171); j=int(band[np.argmin(prof[band])]); rim=float(prof[j]); contrast=center-rim
    minimum=float((it.applied or {}).get('tem_inner_contrast',it.settings.tem_inner_contrast))
    if contrast<minimum:return [np.nan,np.nan,contrast,np.nan]
    # First sustained center-to-rim half-height crossing after the central plateau.
    level=center-(center-rim)*float((it.applied or {}).get('tem_core_level',it.settings.tem_core_level)); cand=np.flatnonzero((prof[30:j]<level)&(prof[31:j+1]<level))+30
    if not len(cand):return [np.nan,np.nan,contrast,np.nan]
    k=int(cand[0]); prev=prof[k-1]; cur=prof[k]; frac=(prev-level)/max(prev-cur,1e-9); pos=(k-1+np.clip(frac,0,1))/200
    if not .18<=pos<=.80:return [np.nan,np.nan,contrast,np.nan]
    # Require the contrast transition in most angular directions, not just a few texture features.
    core=np.median(v[10:50],axis=0); ring=np.median(v[max(k+8,j-8):min(190,j+9)],axis=0)
    if np.mean(core-ring>minimum*.5)<.70:return [np.nan,np.nan,contrast,np.nan]
    inner=2*r*pos*np.sqrt(it.cal.x*it.cal.y); return [inner,(row.ecd-inner)/2,contrast,r*pos]

def enrich_core(it,settings=None):
    """Keep label IDs, masks, calibration, exclusions and manual edits intact."""
    if it.labels is None or it.applied is None:raise ValueError('Analyse outer particles first.')
    q=settings or it.settings
    it.applied={**it.applied,'mode':RING,'tem_inner_contrast':q.tem_inner_contrast,'tem_core_level':q.tem_core_level,'tem_inner_polarity':q.tem_inner_polarity}
    it.settings=Settings(**{k:v for k,v in it.applied.items() if k in Settings.__dataclass_fields__})
    measure_item(it)
    it.history.append({'event':'Measure inner contrast on existing outer labels','time':time.time()})
    return it


def spike_geometry(it,row):
    # Cached results for repeated plots / review; reporting copies use their own calibration key.
    a=it.applied or asdict(it.settings);key=('spikes',id(it.labels),int(row.id),it.cal.x,it.cal.y,a.get('spike_sensitivity',50),a.get('spike_smoothing',50))
    if key not in it.cache:it.cache[key]=_spike_geometry(it,row)
    return it.cache[key]

def _spike_geometry(it,row):
    """Projected radial protrusions, only where a real exterior is visible.
    A smooth low-percentile radial baseline is an operational body estimate.
    """
    from scipy.signal import find_peaks,peak_widths
    if row.touches_edge or row.elongation>1.6 or row.solidity<.65:return None
    cx,cy=float(row.x_px),float(row.y_px);R=float(row.ecd)/2
    px=min(it.cal.x,it.cal.y);rp=R/px
    if rp<12:return None
    n=720;angles=np.arange(n)*2*np.pi/n;step=px*.5;rs=np.arange(0,R*1.55+step,step)
    xx=cx+rs[:,None]*np.cos(angles)/it.cal.x;yy=cy+rs[:,None]*np.sin(angles)/it.cal.y
    # Local arrays avoid a full image allocation for each object.
    x0=max(0,int(xx.min())-2);x1=min(it.img.shape[1],int(xx.max())+3);y0=max(0,int(yy.min())-2);y1=min(it.img.shape[0],int(yy.max())+3)
    lab=it.labels[y0:y1,x0:x1];im=it.img[y0:y1,x0:x1];coords=[yy-y0,xx-x0]
    ids=ndi.map_coordinates(lab,coords,order=0,mode='constant',cval=-1,prefilter=False)
    own=ids==int(row.id);first=np.argmax(~own,axis=0);valid=own[0]&(~own[-1]);outer=rs[first]
    # Do not measure watershed cuts or adjacent particles as protrusions.
    near=np.clip(first[None,:]+np.arange(1, max(4,int(.09*rp)))[:,None],0,len(rs)-1)
    valid &= np.all(np.take_along_axis(ids,near,axis=0)==0,axis=0)
    if valid.sum()<n*.20:return None
    # Refine around coarse edge with local grayscale transition. Do not extend through neighbours.
    v=ndi.map_coordinates(ndi.gaussian_filter(im,max(.7,rp*.006)),coords,order=1,mode='nearest')
    # Look beyond the coarse body mask for the last sustained dark-to-background transition.
    # Background is estimated from outer clear rays; neighboring foreground invalidates that arc.
    rel=rs[:,None]/np.maximum(outer[None,:],step);far=(rel>=1.35)&(rel<=1.52)
    other=(ids!=0)&(ids!=int(row.id));valid &= ~np.any(other&(rel>1.0)&(rel<1.48),axis=0)
    bgvals=v[far&valid[None,:]]
    if len(bgvals)<20 or valid.sum()<n*.20:return None
    bg=float(np.median(bgvals));core=float(np.median(v[(rel>.65)&(rel<.85)&valid[None,:]]));contrast=bg-core
    if contrast<.05:return None
    threshold=bg-.24*contrast
    # Require several consecutive dark samples, then a bright exterior; suppress isolated noise.
    dark=ndi.uniform_filter1d((v<threshold).astype(float),size=5,axis=0)>.79
    candidate=dark&(rel>=.88)&(rel<=1.34)
    j=np.max(np.where(candidate,np.arange(len(rs))[:,None],-1),axis=0)
    j=np.clip(j,0,len(rs)-1);valid &= np.any(candidate,axis=0)&(rel[j,np.arange(n)]<1.33)
    # A far ray that stays dark is an overlapping/occluded direction.
    far_mean=np.sum(v*far,axis=0)/np.maximum(far.sum(axis=0),1);valid &= (far.sum(axis=0)>2)&(far_mean>threshold)
    if valid.sum()<n*.20:return None
    outer=rs[j]
    good=np.flatnonzero(valid);interp=np.interp(np.arange(n),np.r_[good-n,good,good+n],np.tile(outer[good],3))
    smooth=ndi.gaussian_filter1d(interp,1.5,mode='wrap');a=it.applied or asdict(it.settings)
    window=int(35+float(a.get('spike_smoothing',50))*.7)|1
    base=ndi.gaussian_filter1d(ndi.percentile_filter(smooth,25,size=window,mode='wrap'),window/6,mode='wrap')
    residual=smooth-base;threshold=max(2*px,R*(.055-.00035*float(a.get('spike_sensitivity',50))))
    trip=np.tile(residual,3);peaks,props=find_peaks(trip,prominence=threshold,distance=max(3,int(n*px/(2*np.pi*R)*3)))
    widths=peak_widths(trip,peaks,rel_height=.5)[0];records=[]
    for j,w in zip(peaks,widths):
        if not n<=j<2*n:continue
        k=j-n;half=max(2,int(np.ceil(w/2)))
        if not valid[(np.arange(k-half,k+half+1)%n)].all():continue
        h=float(residual[k]);width=float(w*2*np.pi*base[k]/n)
        if h<threshold or width<2*px or h>R*.35 or width>R*.6:continue
        records.append(dict(angle=float(angles[k]),height=h,width=width,base=float(base[k]),tip=float(smooth[k])))
    hs=[r['height'] for r in records];ws=[r['width'] for r in records]
    spacing=2*np.pi*np.median(base[valid])/len(records)*valid.mean() if len(records)>1 else np.nan
    # Require majority visible perimeter for an estimated whole-particle envelope.
    metrics=[2*np.median(base[valid]) if valid.mean()>=.65 else np.nan,2*np.sqrt(np.mean(smooth**2)) if valid.mean()>=.65 else np.nan,np.mean(hs) if hs else np.nan,np.mean(ws) if ws else np.nan,len(records),spacing,float(np.std(residual[valid]))]
    return metrics,records,(cx,cy,angles,base,smooth,valid)


def textured_settings(it,mode):
    q=tem_sphere_settings(it);q.mode=mode;q.holes=-1;q.low_ratio=1.;q.min_solidity=.72
    # Estimate radius after coarse smoothing and hole filling, avoiding texture maxima.
    h,w=it.img.shape;f=min(1.,768/max(h,w));small=cv2.resize(it.img,None,fx=f,fy=f,interpolation=cv2.INTER_AREA) if f<1 else it.img
    a=ndi.gaussian_filter(small,2.8);m=ndi.binary_fill_holes(a<filters.threshold_otsu(a));d=ndi.distance_transform_edt(m)
    peaks=feature.peak_local_max(d,min_distance=7,threshold_abs=5,exclude_border=False)
    if len(peaks):
        r=float(np.percentile(d[tuple(peaks.T)],60))/f;r=np.clip(r,8,min(h,w)/5)
        q.smooth=float(np.clip(r*(.065 if mode==SPIKED else .035),2,18));q.seed_spacing=max(4,int(r*.8));q.seed_depth=max(2.,r*.12);q.min_area=max(20,int(np.pi*r*r*.18));q.closing=max(2,min(12,int(r*.04)));q.opening=max(1,min(5,int(r*.018)))
    q.threshold='Otsu'
    if mode==RING and q.ring_assisted:q.min_area=20;q.min_solidity=.78;q.split=True
    return q


def morphology_mode(it):
    return (it.applied or {}).get('mode') if it is not None else None

def platelet_dimensions(it):
    # Feret comes from contour calipers; length and width are projected extents along the principal axis.
    regions={r.label:r for r in measure.regionprops(it.labels)}
    for idx,row in it.df.iterrows():
        r=regions[int(row.id)];coords=r.coords[:,::-1]*[it.cal.x,it.cal.y];theta=np.radians(row.orientation_deg)
        axis=np.array([np.cos(theta),-np.sin(theta)]);normal=np.array([-axis[1],axis[0]])
        l=float(np.ptp(coords@axis)+np.abs(axis)@[it.cal.x,it.cal.y]);w=float(np.ptp(coords@normal)+np.abs(normal)@[it.cal.x,it.cal.y])
        short=normal
        if w>l:l,w=w,l;short=axis;it.df.loc[idx,'orientation_deg']=(row.orientation_deg+90)%180
        it.df.loc[idx,['platelet_length','platelet_width','aspect_ratio']]=[l,w,l/max(w,1e-12)]
        # Pixel width along the physical short axis, for explicitly pixel-based review filters.
        it.df.loc[idx,'platelet_width_px']=w*np.linalg.norm(short/[it.cal.x,it.cal.y])
    for k in ('platelet_length','platelet_width'):
        if k not in it.df:it.df[k]=pd.Series(dtype=float)
    minimum=float((it.applied or {}).get('platelet_min_aspect',1.5))
    it.df['filter_rejected'] |= (it.df.aspect_ratio<minimum)&~it.df.manual.astype(bool)
    apply_size_filter(it)

def measure_network(it):
    from morphology_studio import network_from_mask
    a=it.applied or asdict(it.settings)
    # Paths and branch IDs remain invariant on recalibration; length/width filters use pixel units.
    min_void=max(1,int(np.ceil(a.get('min_area',30)/(it.cal.x*it.cal.y if a.get('area_unit')=='nm²' else 1))))
    result=network_from_mask(it.mask,it.cal.x,it.cal.y,it.roi,min_area=min_void,min_branch=0.)
    dist_px=ndi.distance_transform_edt(np.pad(it.mask,1))[1:-1,1:-1]
    roi=it.roi if it.roi is not None else np.ones(it.img.shape,bool);border=roi&~ndi.binary_erosion(roi,border_value=0)
    labels=np.zeros(it.img.shape,np.int32);rows=[]
    for r,path in zip(result['rows'].itertuples(),result['paths']):
        yy,xx=path.T;pid=int(r.ID);missing=labels[yy,xx]==0;labels[yy[missing],xx[missing]]=pid
        lp=float(np.linalg.norm(np.diff(path,axis=0),axis=1).sum());wp=float(np.median(2*dist_px[yy,xx]));edge=bool(border[yy,xx].any())
        rejected=(lp<a.get('network_min_branch_px',5) or wp<a.get('network_min_width_px',0) or (a.get('network_max_width_px',0)>0 and wp>a['network_max_width_px']))
        rows.append(dict(id=pid,x_px=float(r.X),y_px=float(r.Y),x=r.X*it.cal.x,y=r.Y*it.cal.y,shape='Network branch',manual=False,unit=it.cal.unit,branch_length=float(r.Length),fibril_width=float(r.Width),tortuosity=float(r.Tortuosity),orientation_deg=float(r.Orientation_deg),branch_length_px=lp,fibril_width_px=wp,touches_edge=edge,filter_rejected=bool(rejected),size_rejected=False))
    d=empty_measurements().reindex(columns=list(dict.fromkeys([*empty_measurements().columns,'branch_length','fibril_width','tortuosity','branch_length_px','fibril_width_px'])))
    if rows:
        raw=pd.DataFrame(rows);d=raw.reindex(columns=d.columns)
    it.df=d;it.labels=labels;it.markers=result['junction'];it.edge=np.zeros_like(labels)
    it.cache['native_network']=result
    # Keep a canonical summary independent of branch inclusion filters.
    it.cache['network_summary']={k:float(result[k]) for k in ('coverage','junction_density','junction_count','total_skeleton_length')}
    it.cache['network_voids']=result['voids']
    if a.get('exclude_edge') and not a.get('network_review_initialized'):
        it.excluded.update(edge_review_ids(it));a['network_review_initialized']=True
    it.excluded.intersection_update(set(d.id))
    apply_size_filter(it)

def measure_item(it, affected=None):
    if morphology_mode(it)==FIBRILLAR and it.mask is not None:
        if affected is None or 'native_network' not in it.cache:measure_network(it)
        return

    for key in list(it.cache):
        if isinstance(key,tuple) and key and key[0]=='spikes':it.cache.pop(key,None)
    if it.labels is None:it.df=empty_measurements()
    elif affected is not None and morphology_mode(it)!=PLATELET and set(COLUMNS).issubset(it.df.columns):
        # Recalculate geometry only for edited labels; update all centroid-neighbour distances.
        part=measurements(it.labels,it.img,it.cal,it.manual,affected)
        it.df=pd.concat([it.df.loc[~it.df.id.isin(affected),COLUMNS],part],ignore_index=True).sort_values('id').reset_index(drop=True)
    else:it.df=measurements(it.labels,it.img,it.cal,it.manual)
    if len(it.df):
        a=it.applied or asdict(it.settings);roi=it.roi if it.roi is not None else np.ones(it.img.shape,bool)
        border=roi&~ndi.binary_erosion(roi,border_value=0);ids=np.unique(it.labels[border]);ids=ids[ids>0]
        it.df['touches_edge']=it.df.id.isin(ids)
        amin=it.df.area/(it.cal.x*it.cal.y) if a['area_unit']=='px²' else it.df.area
        it.df['filter_rejected']=(it.df.solidity<a['min_solidity'])|((it.df.aspect_ratio>a['max_aspect'])&(a['max_aspect']>0))|(amin<a['min_area'])|((amin>a['max_area'])&(a['max_area']>0))
        apply_size_filter(it)
        it.df['manual']=it.df.id.isin(it.manual)
        for c in TEM_METRICS+SPIKE_METRICS:it.df[c]=np.nan
        if a.get('mode')=='TEM ring / core-rim':
            for idx,row in it.df.iterrows():it.df.loc[idx,TEM_METRICS]=tem_inner_metrics(it,row)
        if a.get('mode')==SPIKED:
            for idx,row in it.df.iterrows():
                result=spike_geometry(it,row)
                if result is not None:it.df.loc[idx,SPIKE_METRICS]=result[0]
        it.df['nearest_center']=np.nan
        if len(it.df)>1:it.df['nearest_center']=spatial.cKDTree(it.df[['x','y']]).query(it.df[['x','y']],k=2)[0][:,1]
        if morphology_mode(it)==PLATELET:platelet_dimensions(it)
        if morphology_mode(it)==MIXED:
            from sem_mixed import classify,descriptor
            classes={r.label:classify(r) for r in measure.regionprops(it.labels)}
            it.df['morphology']=it.df.id.map(classes).fillna('Unresolved')
            it.df['shape']=it.df['morphology']
            examples=np.asarray(a.get('mixed_examples',[]),float)
            if examples.ndim==2 and examples.shape[1]==3 and len(examples):
                def match(r):
                    d=np.asarray(descriptor(r));return float(np.min(np.linalg.norm((np.log(np.maximum(examples,1e-6))-np.log(np.maximum(d,1e-6))),axis=1)))
                scores={r.label:match(r) for r in measure.regionprops(it.labels)}
                it.df['example_distance']=it.df.id.map(scores)
            else:it.df['example_distance']=np.nan
            # Keep each morphology's measurements distinct; no inferred 3D dimensions.
            it.df['mixed_length']=it.df.feret_max.where(it.df.morphology=='Elongated')
            it.df['mixed_width']=it.df.feret_min.where(it.df.morphology=='Elongated')
            it.df['granular_diameter']=it.df.ecd.where(it.df.morphology=='Granular')
            it.df['faceted_projected_width']=it.df.feret_min.where(it.df.morphology=='Faceted')
            it.df['aggregate_diameter']=it.df.ecd.where(it.df.morphology=='Unresolved')
        if it.vision_scores:it.df['vision_score']=it.df.id.map(it.vision_scores).astype(float)
        if 'edge_length' in it.df:
            it.df['faces']=1;it.df['edge_length_3d']=it.df['edge_length'];it.df['edge_method']=np.where(it.df['edge_length'].notna(),'1 face: face-on square','')
            for pid in [k for k in list(it.facets) if k in set(it.df.id)]:
                e,how,n=facet_edge_3d(it,pid)
                if how=='faces changed' or n<2:continue   # e.g. after Undo: back to one outline
                idx=it.df.index[it.df.id==pid]
                it.df.loc[idx,'faces']=n;it.df.loc[idx,'edge_length_3d']=e;it.df.loc[idx,'edge_method']=how
    else:
        it.df=empty_measurements()
        if morphology_mode(it)==PLATELET:
            for k in ('platelet_length','platelet_width'):it.df[k]=pd.Series(dtype=float)

def apply_size_filter(it):
    if it.df.empty:return
    a=it.applied or asdict(it.settings)
    lo=float(a.get('min_size',0));hi=float(a.get('max_size',0));unit=a.get('size_unit','nm')
    if morphology_mode(it)==FIBRILLAR:
        it.df['size_rejected']=False;return
    if morphology_mode(it)==PLATELET and 'platelet_width' in it.df:
        # Size filter for this mode means projected width, not equivalent-circle diameter.
        if unit=='px':v=it.df.platelet_width_px
        elif it.cal.unit=='nm':v=it.df.platelet_width/(1000 if unit=='µm' else 1)
        else:it.df['size_rejected']=False;return
    elif unit=='px':v=2*np.sqrt(it.df.area/(it.cal.x*it.cal.y*np.pi))
    elif it.cal.unit=='nm':v=it.df.ecd/(1000 if unit=='µm' else 1)
    else:
        # Never interpret uncalibrated pixels as nanometers.
        it.df['size_rejected']=False
        return
    it.df['size_rejected']=(v<lo)|((v>hi)&(hi>0))

def accepted(it):
    d=it.active
    if d.empty:return empty_measurements()
    d=(d.loc[~d['filter_rejected'].fillna(False).astype(bool)] if 'filter_rejected' in d else d).copy()
    if 'size_rejected' in d:d=d.loc[~d['size_rejected'].fillna(False).astype(bool)].copy()
    if len(d):
        if it.inner_excluded and 'inner_contrast_diameter' in d:d.loc[d.id.isin(it.inner_excluded),['inner_contrast_diameter','apparent_rim_thickness','inner_radius_px']]=np.nan
        if it.spike_excluded and (it.applied or {}).get('mode')==SPIKED:
            for idx,row in d.iterrows():
                if not any(pid==row.id for pid,j in it.spike_excluded):continue
                g=spike_geometry(it,row)
                if g:
                    keep=[z for j,z in enumerate(g[1],1) if (int(row.id),j) not in it.spike_excluded]
                    d.loc[idx,'spike_count']=len(keep);d.loc[idx,'spike_height']=np.mean([z['height'] for z in keep]) if keep else np.nan;d.loc[idx,'spike_width']=np.mean([z['width'] for z in keep]) if keep else np.nan
        d['nearest_center']=np.nan
        if len(d)>1:d['nearest_center']=spatial.cKDTree(d[['x','y']]).query(d[['x','y']],k=2)[0][:,1]
    return d

def retain_edge_regions(it):
    """Migrate previously discarded edge IDs to selectable, initially excluded labels.
    Supports old project archives with separate edge arrays. No change to the binary mask.
    """
    if it.labels is None or it.edge is None or not it.edge.any():return
    lost=(it.edge>0)&(it.labels==0)
    # New projects already retain edge pixels; don't recreate objects manually erased later.
    if (it.applied or {}).get('edge_review_labels'):return
    if lost.any():
        old=it.edge[lost];ids=np.unique(old);first=int(it.labels.max())+1
        it.labels[lost]=first+np.searchsorted(ids,old)
        it.excluded.update(range(first,first+len(ids)))
    if it.applied is not None:it.applied['edge_review_labels']=True


def edge_review_ids(it):
    if it.df.empty or 'touches_edge' not in it.df:return []
    return [int(v) for v in it.df.loc[it.df.touches_edge,'id']]


def has_review_edits(it):
    default=set(edge_review_ids(it)) if (it.applied or {}).get('exclude_edge') else set()
    return bool(it.manual or it.inner_excluded or it.spike_excluded or it.excluded!=default or it.profiles or any(l.get('reviewed_by_user') or l.get('source','').startswith('manual') for l in it.lines))


def review_particles(it,ids,include):
    """Toggle exclusion in a single undoable transaction; never bypass size/shape filters."""
    if it.labels is None or it.df.empty:return False
    ids=set(map(int,ids))&set(it.df['id'])
    exc=set(it.excluded)
    if include:exc.difference_update(ids)
    else:exc.update(ids)
    if exc==it.excluded and not (ids&it.pending_review):return False
    record_edit(it,it.labels.copy(),('accept ' if include else 'exclude ')+f'{len(ids)} selected regions',exc,pending=it.pending_review-ids)
    return True


def run_analysis(it,progress=None):
    report=progress or (lambda *args:None)
    if it.settings.mode==FIBRILLAR:
        s=it.settings;validate(s);roi=it.roi if it.roi is not None else np.ones(it.img.shape,bool)
        if not roi.any():raise ValueError('Empty ROI.')
        if s.area_unit=='nm²' and it.cal.unit!='nm':raise ValueError('Calibrate image before using nm² area limits.')
        report(5,'Preprocessing network');it.work=prepare(it.img,s,it.cache);mask,t=foreground_mask(it.work,s,roi)
        components=measure.label(mask,connectivity=2);areas=np.bincount(components.ravel())*(it.cal.x*it.cal.y if s.area_unit=='nm²' else 1.);keep=areas>=s.min_area
        if s.max_area:keep &= areas<=s.max_area
        keep[0]=False;it.mask=keep[components];it.manual.clear();it.excluded.clear();it.pending_review.clear();it.inner_excluded.clear();it.spike_excluded.clear();it.undo.clear();it.cache.pop('region_redo',None);it.cache.pop('rod_undo',None);it.lines=[]
        it.applied=asdict(s)|{'threshold_actual':t,'crop':it.crop,'calibration':asdict(it.cal)}
        report(50,'Tracing projected network and branch widths');measure_network(it);it.history.append({'event':'network skeleton','settings':it.applied,'time':time.time()});it.warnings=quality(it);report(100,'Complete');return it
    result=analyse_array(it.img,it.settings,it.cal,it.roi,it.cache,report)
    it.labels,it.work,it.mask,it.markers,it.edge,t=result
    it.manual.clear();it.excluded.clear();it.pending_review.clear();it.inner_excluded.clear();it.spike_excluded.clear();it.undo.clear();it.cache.pop('region_redo',None);it.cache.pop('rod_undo',None);it.lines=[];it.applied=asdict(it.settings)|{'threshold_actual':t,'ring_detector_used':bool(it.settings.mode==RING and it.settings.ring_assisted and it.settings.split),'crop':it.crop,'calibration':asdict(it.cal)}
    retain_edge_regions(it)
    report(75,'Measuring regions / rods')
    if it.settings.mode=='Rods / needles': it.lines=rod_candidates(it.work,it.mask,it.settings,it.cal,it.roi,raw=it.img)
    it.history.append({'event':'segment','settings':it.applied,'time':time.time()});measure_item(it)
    if it.settings.mode==MIXED:it.excluded.update(map(int,it.df.id));it.pending_review.update(map(int,it.df.id))
    it.warnings=quality(it)
    report(100,"Complete")
    return it

def quality(it):
    out=[]; mode=(it.applied or {}).get('mode',it.settings.mode)
    if it.cal.unit=='px': out.append('Uncalibrated: only pixel measurements.')
    elif not it.cal.verified: out.append('Metadata/manual calibration not independently verified.')
    if it.crop<it.raw.shape[0]: out.append('Crop proposed: verify displayed boundary before publication.')
    if mode==FIBRILLAR:
        out.append('Projected skeleton branches and median distance-transform widths; not primary particle sizes. Branch exclusions affect branch distributions, not mask coverage, junctions or voids. Review mask and ROI. No intrinsic porosity or 3D thickness.')
        if it.applied and any(it.applied.get(k)!=v for k,v in asdict(it.settings).items()):out.append('Pending settings differ from applied analysis.')
        if len(accepted(it))<30:out.append('Small branch count: statistics are descriptive only.')
        return out
    if mode==MIXED:out.append('Experimental mixed morphology: all automatic proposals require review. Cyan elongated, lime faceted, green granular, yellow unresolved. Do not accept unresolved outlines as primary particles. Use morphology-specific metrics.')
    if mode==PLATELET:out.append('Projected lath outlines and principal-axis extents, not 3D platelet thickness. Reject merged or obscured outlines; manual polygon correction is possible.')
    if mode in PORE_MODES and it.roi is None: out.append('Draw a surface ROI: exterior background is not a pore.')
    if mode in PORE_MODES:
        out.append('Visible dark surface features only; pits, shadows and interparticle gaps can be false positives. Verify cyan surface ROI and accepted outlines. Not BET or 3D porosity.')
        if mode==VISIBLE_PORES:
            out.append(f'Default nominal sampling floor: ~5 pixels ({5*math.sqrt(it.cal.x*it.cal.y):.3g} {it.cal.unit}); actual resolution may be worse. Compare magnifications separately.')
            if it.cal.unit=='nm' and max(it.cal.x,it.cal.y)>10:out.append('Coarse sampling: overview only for smaller pores. Acquire higher-magnification surface images for quantitative measurements.')
    if mode==NANO_AGG:out.append('Connected projected foreground groups; operational agglomerates, not independent 3D aggregates.')
    if mode==NANO:out.append('Visible projected nanoparticle candidates only; inspect boundaries and reject occluded or merged crystals. Search range is a marker guide, not a size filter.')
    if mode=='Crowded rounded particles':out.append('Crowded-particle preset: inspect merged and split regions; hidden boundaries are not reconstructed.')
    if mode in ('Porous aggregates','Rods / needles'): out.append('Connected objects may be aggregates; hidden boundaries cannot be recovered.')
    if mode=='Rods / needles':out.append('Region particle size describes connected foreground components, NOT primary rods. Use reviewed Rod lengths instead.')
    if it.applied and any(it.applied.get(k)!=v for k,v in asdict(it.settings).items()):out.append('Pending settings differ from last segmentation; results use applied settings.')
    if len(it.df)>10 and len(accepted(it))>0 and mode not in (*PORE_MODES,*MORPH_METRICS,'Rods / needles','Porous aggregates'):
        d=accepted(it).ecd
        if d.quantile(.9)>5*max(d.median(),1e-9):out.append('Broad size range: inspect labels for small fragments or merged particles; for dark TEM spheres use TEM dark particles.')
    if mode==SPIKED:out.append('Projected protrusion candidates only; coarse label is a body locator. Envelope/body estimates require 65% visible perimeter. Review individually; no 3D reconstruction.')
    if mode in TEM_MODES:out.append('TEM projected envelope only. Exclude burned-in annotations using a polygon; verify scale and outlines.')
    if mode==RING and (it.applied or {}).get('ring_detector_used'):out.append('Ring-assisted outlines are projected estimates; check overlapping and edge-cut particles. Particles with no visible center may be missed.')
    if mode=='TEM ring / core-rim':out.append('Inner dashed circle = radial grayscale contrast-level candidate; apparent rim thickness is not proof of shell thickness or hollow structure. NaN means no reliable candidate.')
    if mode=='Grains': out.append('Contrast-defined regions are not necessarily crystallographic grains.')
    if mode=='Contrast regions': out.append('Grayscale contrast alone does not establish chemical phase.')
    if it.labels is not None:
        if 'size_rejected' in it.df and it.df.size_rejected.any():out.append(f'{int(it.df.size_rejected.sum())} regions outside particle size limits (gray outlines).')
        if (it.applied or {}).get('size_unit','nm')!='px' and it.cal.unit=='px' and ((it.applied or {}).get('min_size',0) or (it.applied or {}).get('max_size',0)):out.append('Physical size filters inactive until calibration is available.')
        if len(accepted(it))<30: out.append('Small count: distribution statistics are descriptive only.')
        if edge_review_ids(it):
            nedge=len(set(edge_review_ids(it))&set(accepted(it).id));out.append('Edge/ROI-cut regions may be incomplete. Use Review edge / excluded; keep partial regions excluded for size distributions.'+(f' {nedge} partial regions included by user/settings.' if nedge else ''))
        if len(it.df) and (it.df.ecd/min(it.cal.x,it.cal.y)<5).any(): out.append('Some objects are below 5 pixels in diameter; shape descriptors unreliable.')
        if len(it.df) and mode not in (*PORE_MODES,*MORPH_METRICS,'Rods / needles','Porous aggregates',NANO_AGG,'Grains','Contrast regions') and (it.df.solidity<.85).mean()>=.3:
            out.append(f'{int((it.df.solidity<.85).sum())} of {len(it.df)} outlines are strongly concave (solidity < 0.85): probably agglomerates, not single particles. Do not report their size. For aggregated samples, click clearly visible particles with Smart (MobileSAM) and report those, e.g. edge length for cubes.')
        if 'edge_length' in it.df and len(accepted(it)) and accepted(it).edge_length.notna().any():
            d=accepted(it);out.append(f'Edge length measured for {int(d.edge_length.notna().sum())} of {len(d)} accepted particles (near-square, face-on outlines only).')
    return out

# -------- Corrections, reproducibility, and quantitative plotting --------
def record_edit(it,new,description,excluded=None,manual=None,pending=None):
    it.cache.pop('region_redo',None)
    old=it.labels
    if old is None: raise ValueError('Analyse first.')
    new=np.asarray(new,dtype=np.int32)
    if new.shape!=old.shape: raise ValueError('Label shape mismatch.')
    if morphology_mode(it)==FIBRILLAR and not np.array_equal(new,old):raise ValueError('Network branches are skeleton paths. Change the ROI or threshold and reanalyse; do not paint, split or merge branch labels.')
    delta=np.flatnonzero(old.ravel()!=new.ravel())
    affected=set(old.ravel()[delta])|set(new.ravel()[delta]);affected.discard(0)
    if manual is not None:affected |= set(manual)^set(it.manual)
    # compressed changed indices only; bound total history to 64 MiB.
    import zlib
    b=io.BytesIO(); np.savez(b,index=delta.astype(np.int64),value=old.ravel()[delta]); blob=zlib.compress(b.getvalue(),3)
    it.undo.append((blob,set(it.excluded),set(it.manual),description,set(it.inner_excluded),set(it.spike_excluded),set(it.pending_review)));
    while len(it.undo)>50 or (len(it.undo)>1 and sum(len(x[0]) for x in it.undo)>64*1024**2): it.undo.pop(0)
    it.labels=new
    if affected:
        it.inner_excluded.difference_update(affected);it.spike_excluded={v for v in it.spike_excluded if v[0] not in affected}
    if excluded is not None: it.excluded=set(excluded)
    if manual is not None: it.manual=set(manual)
    if pending is not None:it.pending_review=set(pending)
    it.pending_review.intersection_update(it.excluded)
    it.revision+=1
    if len(delta) and (it.applied or {}).get('exclude_edge'):
        roi=it.roi if it.roi is not None else np.ones(it.img.shape,bool);border=roi&~ndi.binary_erosion(roi,border_value=0);it.excluded.update((set(np.unique(new[border]))-{0})&affected)
    it.history.append({'event':description,'time':time.time(),'pixels_changed':len(delta)})
    measure_item(it,affected)
    it.pending_review.intersection_update(set(it.df.id))

def undo_edit(it):
    if not it.undo: return False
    import zlib
    blob,exc,manual,desc,inner,spikes,pending=it.undo.pop()
    previous_pending=set(it.pending_review);it.pending_review=pending;it.revision+=1
    if desc.startswith('region exclusion:') and blob==b'':
        it.cache.setdefault('region_redo',[]).append((set(exc),set(it.excluded),desc,it.labels,previous_pending))
        it.excluded=exc;it.history.append({'event':'undo '+desc,'time':time.time()});return True
    it.cache.pop('region_redo',None)
    with np.load(io.BytesIO(zlib.decompress(blob)),allow_pickle=False) as a:
        affected=set(it.labels.ravel()[a['index']])|set(a['value'])|(manual^it.manual);affected.discard(0);it.labels.ravel()[a['index']]=a['value']
    it.excluded=exc;it.manual=manual;it.inner_excluded=inner;it.spike_excluded=spikes;it.history.append({'event':'undo '+desc,'time':time.time()});measure_item(it,affected);
    if morphology_mode(it)!=FIBRILLAR:it.mask=it.labels>0
    return True

def toggle_particle(it,pid):
    if pid<=0:return
    exc=set(it.excluded);exc.symmetric_difference_update({pid});record_edit(it,it.labels.copy(),f'toggle exclusion {pid}',exc)

def merge_particles(it,a,b):
    if min(a,b)<=0 or a==b:return
    # disconnected merge would fabricate a single object; allow only adjacent labels.
    if not np.any(ndi.binary_dilation(it.labels==a)&(it.labels==b)):raise ValueError('Merge only touching labels. Use polygon correction for a gap.')
    lab=it.labels.copy();lab[lab==b]=a;record_edit(it,lab,f'merge {a}, {b}',it.excluded-{a,b},it.manual|{a})

def polygon_mask(shape,points):
    if len(points)<3: raise ValueError('At least three vertices required.')
    xy=np.asarray(points); rr,cc=draw.polygon(xy[:,1],xy[:,0],shape);m=np.zeros(shape,bool);m[rr,cc]=True;return m

def region_candidates(it, points, shape='Polygon', membership='Center inside', action='Exclude', criterion='All', threshold=None, radius=12):
    """Select existing IDs only; centroid polygon path avoids full-size masks."""
    if it.labels is None or rod_mode(it):raise ValueError('Analyse particle regions first (not rod segments).')
    xy=np.asarray(points,dtype=float)
    if xy.ndim!=2 or xy.shape[1]!=2 or not np.isfinite(xy).all():raise ValueError('Invalid region coordinates')
    if shape=='Rectangle':
        if len(xy)<2:raise ValueError('Drag a rectangle first')
        (x0,y0),(x1,y1)=np.min(xy,axis=0),np.max(xy,axis=0);xy=np.array([(x0,y0),(x1,y0),(x1,y1),(x0,y1)])
    if shape!='Brush' and len(xy)<3:raise ValueError('Draw at least three vertices')
    if shape=='Brush' and not 0<radius<=500:raise ValueError('Brush radius must be 1–500 pixels')
    d=it.df
    if d.empty:return []
    if membership=='Center inside' and shape!='Brush':
        from matplotlib.path import Path as MplPath
        inside=MplPath(np.vstack([xy,xy[0]]),closed=True).contains_points(d[['x_px','y_px']].to_numpy(),radius=1e-8)
    else:
        # Allocate only a bounding-box mask, not a second full-resolution label map.
        pad=radius+2 if shape=='Brush' else 2;h,w=it.labels.shape
        x0,y0=np.maximum(np.floor(xy.min(axis=0)-pad).astype(int),0);x1,y1=np.minimum(np.ceil(xy.max(axis=0)+pad).astype(int)+1,[w,h])
        if x1<=x0 or y1<=y0:return []
        mask=np.zeros((y1-y0,x1-x0),np.uint8);local=xy-[x0,y0]
        if shape=='Brush':
            pts=np.rint(local).astype(np.int32)
            if len(pts)>1:cv2.polylines(mask,[pts],False,1,max(1,int(round(2*radius))))
            for point in (pts[0],pts[-1]):cv2.circle(mask,tuple(point),max(1,int(round(radius))),1,-1)
        else:
            rr,cc=draw.polygon(local[:,1],local[:,0],mask.shape);mask[rr,cc]=1
        if membership=='Center inside':
            centers=np.rint(d[['x_px','y_px']].to_numpy()-[x0,y0]).astype(int);x,y=centers.T
            valid=(x>=0)&(x<mask.shape[1])&(y>=0)&(y<mask.shape[0]);inside=np.zeros(len(d),bool);inside[valid]=mask[y[valid],x[valid]]>0
        else:
            ids,counts=np.unique(it.labels[y0:y1,x0:x1][mask.astype(bool)],return_counts=True);hits=dict(zip(ids,counts))
            if membership=='Entire particle inside':inside=np.array([hits.get(i,0)>=round(a/(it.cal.x*it.cal.y)) for i,a in zip(d.id,d.area)])
            else:inside=d.id.isin(ids).to_numpy()
    # Exclusion targets accepted measurements; restore only manual/edge exclusion flags.
    eligible=set(accepted(it).id) if action=='Exclude' else set(it.excluded)
    keep=inside & d.id.isin(eligible).to_numpy()
    if criterion!='All':
        t=float(threshold)
        if not np.isfinite(t) or t<=0:raise ValueError('Enter a positive diameter')
        keep &= (d.ecd.to_numpy()<t if criterion=='Smaller than' else d.ecd.to_numpy()>t)
    return [int(i) for i in d.id[keep]]

def apply_region_edit(it,ids,action='Exclude',redo=False):
    ids=set(map(int,ids)) & set(it.df.id);old=set(it.excluded)
    new=old|ids if action=='Exclude' else old-ids
    if new==old and not (ids&it.pending_review):return False
    if not redo:it.cache.pop('region_redo',None)
    desc=f'region exclusion: {action.lower()} {len(old^new)} particles'
    it.undo.append((b'',old,set(it.manual),desc,set(it.inner_excluded),set(it.spike_excluded),set(it.pending_review)))
    if len(it.undo)>50:it.undo.pop(0)
    it.excluded=new;it.pending_review.difference_update(ids);it.revision+=1;it.history.append({'event':desc,'ids':sorted(old^new),'time':time.time(),'pixels_changed':0})
    return True

def redo_region_edit(it):
    stack=it.cache.get('region_redo',[])
    if not stack:return False
    old,new,desc,labels,pending=stack[-1]
    if it.labels is not labels or it.excluded!=old:
        stack.clear();return False
    stack.pop();it.undo.append((b'',set(old),set(it.manual),desc,set(it.inner_excluded),set(it.spike_excluded),set(it.pending_review)))
    it.excluded=set(new);it.pending_review=set(pending);it.revision+=1;it.history.append({'event':'redo '+desc,'time':time.time(),'pixels_changed':0});return True

def import_ai_masks84(it,masks,x0,y0,source,scores=None):
    """Import (mask,x,y) proposals as pending labels. scores: optional Vision review scores."""
    if not masks:return 0
    if rod_mode(it) or morphology_mode(it)==FIBRILLAR:raise ValueError('Particle-region mode required.')
    if it.labels is None:
        if it.settings.mode!=MIXED:it.settings.mode='Generic particles'
        it.applied=asdict(it.settings);it.labels=np.zeros(it.img.shape,np.int32);it.work=it.img.copy();it.mask=np.zeros(it.img.shape,bool)
    if rod_mode(it) or morphology_mode(it)==FIBRILLAR:raise ValueError('Particle-region mode required.')
    lab=it.labels.copy();ids=set();pid=int(lab.max());h,w=lab.shape
    pending_scores={}
    for index,candidate in enumerate(masks):
        m,dx,dy=candidate if isinstance(candidate,tuple) else (candidate,0,0)
        x,y=x0+dx,y0+dy;m=np.asarray(m,bool);hh,ww=m.shape
        if y<0 or x<0 or y+hh>h or x+ww>w or not m.any():continue
        patch=lab[y:y+hh,x:x+ww]
        if np.any(patch[m]) or (it.roi is not None and not np.all(it.roi[y:y+hh,x:x+ww][m])):continue
        pid+=1;patch[m]=pid;ids.add(pid)
        if scores is not None and index<len(scores) and scores[index] is not None:pending_scores[pid]=float(scores[index])
    if ids:
        it.vision_scores.update(pending_scores)
        record_edit(it,lab,'AI proposals '+source,excluded=it.excluded|ids,pending=it.pending_review|ids);it.mask=it.labels>0
    return len(ids)

def register_polygon(it,points):
    return register_manual_mask(it,polygon_mask(it.img.shape,points),'polygon')

def register_manual_mask(it,m,source='outline'):
    m=np.asarray(m,bool).copy()
    if m.shape!=it.img.shape:raise ValueError('Mask shape mismatch.')
    if it.roi is not None:m &= it.roi
    if not m.any():raise ValueError('Polygon is outside the analysis area.')
    if it.labels is None:
        if it.settings.mode!=MIXED:it.settings.mode='Generic particles'
        it.applied=asdict(it.settings);it.labels=np.zeros(it.img.shape,np.int32);it.work=it.img.copy();it.mask=np.zeros(it.img.shape,bool)
    if rod_mode(it) or morphology_mode(it)==FIBRILLAR:raise ValueError('Use a particle-region mode for manual polygons.')
    original=int(m.sum());overlap=int(np.count_nonzero(m&(it.labels>0)));m &= it.labels==0
    # Preserve all previously registered labels, including unreviewed ones.
    # Keep one connected region, not disconnected fragments of an overlapping trace.
    if overlap:
        cc=measure.label(m,connectivity=2);sizes=np.bincount(cc.ravel());sizes[0]=0
        if len(sizes)>1 and sizes.max()>0:m=cc==int(sizes.argmax())
    kept=int(m.sum());removed=original-kept
    if kept<5 or (overlap and kept/original<.2):
        it.cache['manual_notice']='No new particle: outline is already occupied or too little independent area remains. Existing particles unchanged.'
        return 0
    pid=int(it.labels.max())+1;lab=it.labels.copy();lab[m]=pid
    substantial=removed/original>=.20
    record_edit(it,lab,'manual '+source+' '+str(pid),manual=it.manual|{pid},excluded=it.excluded|({pid} if substantial else set()),pending=it.pending_review|({pid} if substantial else set()));it.mask=it.labels>0
    if removed:
        it.history[-1].update(overlap_pixels=overlap,trimmed_pixels=removed,original_pixels=original,review_required=substantial)
        it.cache['manual_notice']=f'Overlap corrected: {removed/original:.1%} of new outline trimmed; existing particles unchanged.'+(' New outline excluded pending review.' if substantial else '')
    return pid

def remove_particle_stroke(it,points,radius):
    """Remove whole touched regions, including unreviewed proposals; one undo per stroke."""
    if it.labels is None:return 0
    if rod_mode(it) or morphology_mode(it)==FIBRILLAR:raise ValueError('Use particle-region mode for the removal brush.')
    if not np.isfinite(radius) or not 1<=radius<=200:raise ValueError('Brush radius must be 1–200 pixels.')
    xy=np.asarray(points,float);h,w=it.labels.shape
    x0,y0=np.maximum(np.floor(xy.min(axis=0)-radius-2).astype(int),0);x1,y1=np.minimum(np.ceil(xy.max(axis=0)+radius+2).astype(int)+1,[w,h])
    if x1<=x0 or y1<=y0:return 0
    m=np.zeros((y1-y0,x1-x0),np.uint8);pts=np.rint(xy-[x0,y0]).astype(np.int32)
    if len(pts)>1:cv2.polylines(m,[pts],False,1,max(1,int(round(2*radius))))
    for q in (pts[0],pts[-1]):cv2.circle(m,tuple(q),int(round(radius)),1,-1)
    ids=set(map(int,np.unique(it.labels[y0:y1,x0:x1][m>0])))-{0}
    if not ids:return 0
    lab=it.labels.copy();lab[np.isin(lab,list(ids))]=0
    record_edit(it,lab,f'remove brush: {len(ids)} whole particles',excluded=it.excluded-ids,manual=it.manual-ids);it.mask=it.labels>0
    return len(ids)

def smart_candidate(it,p,radius=45):
    x,y=map(lambda z:int(round(z)),p);h,w=it.img.shape
    if not (0<=x<w and 0<=y<h):raise ValueError('Click inside the retained image.')
    r=max(8,min(150,int(radius)));x0=max(0,x-r);x1=min(w,x+r+1);y0=max(0,y-r);y1=min(h,y+r+1)
    a=ndi.gaussian_filter(it.img[y0:y1,x0:x1],.8);yy,xx=np.ogrid[y0:y1,x0:x1];v=a[y-y0,x-x0]
    allowed=(abs(a-v)<=.12)&((xx-x)**2+(yy-y)**2<=r*r)
    if it.labels is not None:allowed &= it.labels[y0:y1,x0:x1]==0
    if it.roi is not None:allowed &= it.roi[y0:y1,x0:x1]
    seed=np.zeros(a.shape,bool);seed[y-y0,x-x0]=True
    m=np.zeros((h,w),bool);m[y0:y1,x0:x1]=ndi.binary_propagation(seed&allowed,mask=allowed)
    if m.sum()<5:raise ValueError('No reliable local outline. Try polygon or freehand.')
    return m

def manual_shape(p0,p1,kind,width=None):
    a,b=np.asarray(p0,float),np.asarray(p1,float);d=b-a;length=np.linalg.norm(d)
    if length<2:raise ValueError('Draw a larger shape.')
    if kind=='rectangle':
        n=np.array([-d[1],d[0]])/length*float(width)/2
        return [a+n,b+n,b-n,a-n]
    if kind=='ellipse':
        center=(a+b)/2;r=np.abs(b-a)/2
        if min(r)<1:raise ValueError('Draw a wider ellipse.')
        t=np.linspace(0,2*np.pi,80,endpoint=False)
        return center+np.column_stack((r[0]*np.cos(t),r[1]*np.sin(t)))
    raise ValueError('Unknown shape.')

def paint_mask(it,m,pid=None,erase=False):
    m=m&(it.roi if it.roi is not None else True);lab=it.labels.copy(); affected=set(np.unique(lab[m]))-{0}
    if erase:
        lab[m]=0; manual=it.manual|affected
        # Relabel disconnected pieces explicitly after erasing.
        for a in affected:
            cc=measure.label(lab==a); n=int(cc.max())
            if n>1:
                for b in range(2,n+1):
                    new_id=int(lab.max())+1;lab[cc==b]=new_id;manual.add(new_id)
        record_edit(it,lab,'erase / reshape',manual=manual);return
    if pid is None:pid=int(lab.max())+1
    # Add/brush into empty area only, so neighbouring accepted labels are preserved.
    lab[m&(lab==0)]=pid
    if np.array_equal(lab,it.labels):return
    record_edit(it,lab,f'manual outline {pid}',manual=it.manual|{pid})

def split_particle(it,p0,p1):
    lab=it.labels.copy();h,w=lab.shape
    rr,cc=draw.line(int(p0[1]),int(p0[0]),int(p1[1]),int(p1[0]));valid=(rr>=0)&(rr<h)&(cc>=0)&(cc<w);rr=rr[valid];cc=cc[valid]
    ids=set(lab[rr,cc])-{0};manual=set(it.manual);changed=False
    for pid in ids:
        m=lab==pid;m[rr,cc]=False;parts=measure.label(m,connectivity=1)
        if parts.max()<2:continue
        # Use markers from the line-cut components and reassign cut pixels by watershed.
        reg=lab==pid; ds=ndi.distance_transform_edt(reg); new=segmentation.watershed(-ds,parts,mask=reg)
        lab[reg]=0;lab[new==1]=pid;manual.add(pid)
        for k in range(2,int(new.max())+1):
            nid=int(lab.max())+1;lab[new==k]=nid;manual.add(nid)
        changed=True
    if changed:record_edit(it,lab,'manual split',manual=manual)
    else:raise ValueError('Line did not split an object. Draw completely across it.')

def line_record(it,p0,p1,status='accepted',source='manual visible segment'):
    dx=(p1[0]-p0[0])*it.cal.x;dy=(p1[1]-p0[1])*it.cal.y
    return dict(x0=float(p0[0]),y0=float(p0[1]),x1=float(p1[0]),y1=float(p1[1]),length=float(np.hypot(dx,dy)),width=np.nan,angle=float(np.degrees(np.arctan2(-dy,dx))%180),status=status,source=source,confidence='manual' if source.startswith('manual') else 'review required',width_source='not measured')

def profile_record(it,p0,p1):
    a=line_record(it,p0,p1);v=measure.profile_line(it.img,(p0[1],p0[0]),(p1[1],p1[0]),linewidth=1,order=1,mode='nearest');d=np.linspace(0,a['length'],len(v));return {'line':a,'distance':d.tolist(),'intensity':v.tolist()}

def fft_data(it):
    x0,y0,x1,y1=it.fft_roi or [0,0,it.img.shape[1],it.img.shape[0]]
    a=it.img[y0:y1,x0:x1].astype(float)
    if min(a.shape)<8:raise ValueError('FFT ROI too small (minimum 8×8).')
    f=np.fft.fftshift(np.fft.fft2((a-a.mean())*np.outer(np.hanning(a.shape[0]),np.hanning(a.shape[1])))); fx=np.fft.fftshift(np.fft.fftfreq(a.shape[1],d=it.cal.x));fy=np.fft.fftshift(np.fft.fftfreq(a.shape[0],d=it.cal.y));return f,fx,fy

def fft_spot(it,x,y):
    f,fx,fy=fft_data(it);ix=int(np.argmin(abs(fx-x)));iy=int(np.argmin(abs(fy-y)));g=np.hypot(fx[ix],fy[iy]);
    if g==0:raise ValueError('DC centre does not give a lattice spacing.')
    return dict(fx=float(fx[ix]),fy=float(fy[iy]),spacing=float(1/g),unit=it.cal.unit,angle=float(np.degrees(np.arctan2(-fy[iy],fx[ix]))%180))

def statistics(values):
    a=np.asarray(values,float);a=a[np.isfinite(a)]
    if not len(a):return {'n':0}
    d10,d50,d90=np.percentile(a,[10,50,90]);sd=float(a.std(ddof=1)) if len(a)>1 else np.nan
    return dict(n=len(a),mean=float(a.mean()),sd=sd,median=float(d50),min=float(a.min()),max=float(a.max()),D10=float(d10),D50=float(d50),D90=float(d90),span=float((d90-d10)/d50) if d50>0 else np.nan,cv_percent=float(100*sd/a.mean()) if a.mean()!=0 else np.nan)

def fit_distribution(a,kind):
    a=np.asarray(a,float);a=a[np.isfinite(a)]
    if kind=='None' or len(a)<5 or np.ptp(a)==0:return None
    d={'Normal':stats.norm,'Log-normal':stats.lognorm,'Weibull':stats.weibull_min,'Gamma':stats.gamma}[kind]
    if kind!='Normal' and np.any(a<=0):return None
    try:
        p=d.fit(a,**({} if kind=='Normal' else {'floc':0}));ll=float(d.logpdf(a,*p).sum());ks=float(stats.kstest(a,d.cdf,args=p).statistic);k=len(p)-(kind!='Normal');return d,p,dict(model=kind,parameters=list(map(float,p)),AIC=2*k-2*ll,BIC=k*np.log(len(a))-2*ll,KS_distance=ks)
    except Exception:return None

def cluster_ci(frames,col,seed=0):
    # Resample fields, not particles. At least 3 independent fields recommended.
    vals=[np.asarray(d[col].dropna(),float) for d in frames if col in d and len(d[col].dropna())]
    if len(vals)<3:return None
    rng=np.random.default_rng(seed); means=[];sums=np.array([v.sum() for v in vals]);counts=np.array([len(v) for v in vals])
    for _ in range(1000):i=rng.integers(0,len(vals),len(vals));means.append(sums[i].sum()/counts[i].sum())
    return np.percentile(means,[2.5,97.5]).tolist()

TEM_PRIMARY={RING:('ecd','inner_contrast_diameter','apparent_rim_thickness'),SPIKED:('body_diameter','overall_diameter','spike_height','spike_width')}
TEM_COLORS={'ecd':'#22ff70','inner_contrast_diameter':'#ffcf40','apparent_rim_thickness':'#e78c42','body_diameter':'#00bcd4','overall_diameter':'#22ff70','spike_height':'#ffda38','spike_width':'#b49bea'}
TEM_ALL='All distributions'
TEM_SHORT={'ecd':'Outer diameter','inner_contrast_diameter':'Inner diameter','apparent_rim_thickness':'Apparent rim','body_diameter':'Body diameter','overall_diameter':'Overall diameter','spike_height':'Spike height','spike_width':'Spike width'}

def tem_text_color(key,opt):
    from matplotlib.colors import to_rgb,to_hex
    return to_hex(tuple(.55*x for x in to_rgb(tem_color(key,opt))))

def tem_values(it,key):
    if key in ('spike_height','spike_width'):return [v for _,_,v in spike_values(it,key)]
    return accepted(it)[key].to_numpy(float)

def tem_color(metric,opt):
    return opt.get('outline_color','#22ff70') if metric=='ecd' else TEM_COLORS.get(metric,opt['color'])

def tem_plot_options(it,opt):
    mode=(it.applied or {}).get('mode')
    return [{**opt,'kind':'Histogram','metric':k,'title':'','xmin':'','xmax':'','ymin':'','ymax':''} for k in TEM_PRIMARY.get(mode,())]

PLOT_DEFAULTS={'kind':'Histogram','metric':'ecd','bins':0,'fit':'None','weight':'Count','color':'#2677a9','fit_color':'#b44037','alpha':.72,'font':11.,'width':7.,'height':4.8,'dpi':300,'logx':False,'legend':True,'export_all_metrics':True,'scale_bar':0.,'show_calibration':True,'result_unit':'Automatic','scale_color':'white','scale_position':'Bottom right','scale_thickness':3.,'outline_color':'#22ff70','outline_width':1.1,'rod_style':'Rectangles','rod_fill':0.06,'ids':False,'id_font':8.,'id_color':'#ffff55','title':'','xmin':'','xmax':'','ymin':'','ymax':''}
PLOT_KINDS=['Histogram','ECDF','Box plot','Violin','Shape counts','Aspect vs circularity','Orientation','Dispersion','Rod lengths','Rod widths','Rod aspect ratios','Rod orientation','Rod length + width','Line profiles','FFT radial profile','TEM radial profiles']
MIXED_METRICS=('mixed_length','mixed_width','granular_diameter','faceted_projected_width','aggregate_diameter')
METRICS=list(MIXED_METRICS)+['ecd','edge_length_3d','edge_length','rect_length','rect_width','rectangularity','feret_max','feret_min','major_axis','minor_axis','area','perimeter','aspect_ratio','elongation','circularity','solidity','convexity','eccentricity','orientation_deg','extent','hole_fraction','local_width','nearest_center','mean_intensity','inner_contrast_diameter','apparent_rim_thickness','inner_contrast']+SPIKE_METRICS+['platelet_length','platelet_width','branch_length','fibril_width','tortuosity']

def compatible_items(items,current,scope):
    if current is None:return []
    if scope=='Current image': return [current]
    return [it for it in items if it.include and it.cal.unit==current.cal.unit and (it.applied or {}).get('mode',it.settings.mode)==(current.applied or {}).get('mode',current.settings.mode) and (scope!='Current sample' or it.sample==current.sample)]

def group_label(it):
    return f'{it.sample} | {it.name} ({it.cal.x:.5g} {it.cal.unit}/px)' if is_pore_item(it) else it.sample

def grouped_frames(items):
    out={}
    for it in items:
        d=accepted(it)
        if len(d):
            if morphology_mode(it)==MIXED and 'morphology' in d:
                for name,part in d.groupby('morphology'):out.setdefault(group_label(it)+' | '+name,[]).append(part)
            else:out.setdefault(group_label(it),[]).append(d)
    return {k:pd.concat(v,ignore_index=True) for k,v in out.items()}

def histogram_edges(a,n=0):
    a=np.asarray(a,float);a=a[np.isfinite(a)]
    if not len(a):return np.linspace(0,1,2)
    lo,hi=float(a.min()),float(a.max())
    if hi==lo:
        delta=max(abs(lo)*.03,1e-6);return np.linspace(lo-delta,hi+delta,2)
    if n:return np.linspace(lo,hi,max(1,min(500,int(n)))+1)
    q1,q3=np.percentile(a,[25,75]);h=2*(q3-q1)*len(a)**(-1/3)
    n=int(np.clip(np.ceil((hi-lo)/h),5,120)) if h>0 else int(np.clip(np.ceil(np.sqrt(len(a))),2,120))
    return np.linspace(lo,hi,n+1)

LENGTH_COLUMNS=(*MIXED_METRICS,'x','y','ecd','edge_length_3d','edge_length','rect_length','rect_width','feret_max','feret_min','major_axis','minor_axis','perimeter','local_width','nearest_center','inner_contrast_diameter','apparent_rim_thickness','body_diameter','overall_diameter','spike_height','spike_width','spike_spacing','radial_roughness','platelet_length','platelet_width','branch_length','fibril_width')
def physical_unit(value,unit,opt,power=1):
    choice=opt.get('result_unit','Automatic')
    if unit not in ('nm','nm²'):return unit,1.
    power=2 if unit=='nm²' else power
    micron=choice=='µm' or (choice=='Automatic' and np.isfinite(value) and abs(value)>=1000**power)
    return ('µm²' if power==2 else 'µm',1000.**(-power)) if micron else (unit,1.)


def physical_text(value,unit,opt,digits=4):
    if not np.isfinite(value):return '—'
    display,factor=physical_unit(value,unit,opt)
    return f'{value*factor:.{digits}g} {display}'.strip()


def spike_values(it,key):
    out=[]
    for r in accepted(it).itertuples():
        g=spike_geometry(it,r)
        if g:
            out.extend((r.id,j+1,p[key.split('_',1)[1]]) for j,p in enumerate(g[1]) if (int(r.id),j+1) not in it.spike_excluded)
    return out

def distribution_unit(items,opt,metric=None):
    """Select a common physical unit using the median of accepted values, not image size."""
    native=items[0].cal.unit if items else 'px'
    if native!='nm':return native
    choice=opt.get('result_unit','Automatic')
    if choice!='Automatic':return choice if choice in ('nm','µm') else 'nm'
    kind=opt.get('kind','Histogram');vals=[]
    if metric is None:
        metric=rod_metric(opt) if items and all(rod_mode(i) for i in items) else opt.get('metric','ecd')
        if kind=='Dispersion':metric='nearest_center'
        if kind=='Line profiles':metric='profile_distance'
    for it in items:
        if it.cal.unit!='nm':continue
        if metric=='profile_distance':vals.extend(float(np.asarray(r['distance'])[-1]) for r in it.profiles if len(r['distance']))
        elif rod_mode(it):vals.extend(rod_value(l,metric) for l in it.lines if l['status']=='accepted')
        else:
            d=accepted(it)
            if metric in ('spike_height','spike_width') and (it.applied or {}).get('mode')==SPIKED:vals.extend(v for _,_,v in spike_values(it,metric))
            elif metric in d:vals.extend(d[metric].to_numpy(float))
    vals=np.asarray(vals,float);vals=vals[np.isfinite(vals)]
    if metric not in (*LENGTH_COLUMNS,'length','width','area','profile_distance'):return 'nm'
    threshold=1e6 if metric=='area' else 1000
    return 'µm' if len(vals) and np.median(vals)>=threshold else 'nm'


def reporting_items(items,opt):
    """Non-mutating physical-unit views; never rescale segmentation or original calibration."""
    from copy import copy
    out=[];display_unit=distribution_unit(items,opt)
    for it in items:
        if it.cal.unit!='nm' or display_unit!='µm':out.append(it);continue
        v=copy(it);v.cal=Calibration(it.cal.x/1000,it.cal.y/1000,'µm',it.cal.source,it.cal.verified,it.cal.bar);v.df=it.df.copy()
        for col in LENGTH_COLUMNS:
            if col in v.df:v.df[col]=v.df[col]/1000
        if 'area' in v.df:v.df['area']=v.df['area']/1e6
        if 'unit' in v.df:v.df['unit']='µm'
        v.lines=[{**l,**{k:l[k]/1000 for k in ('length','width') if k in l}} for l in it.lines]
        v.profiles=[{**p,'distance':np.asarray(p['distance'])/1000} for p in it.profiles]
        out.append(v)
    return out

def calibration_overlay(ax,it,opt):
    if not opt.get('show_calibration',True):return
    import matplotlib.patheffects as pe
    h,w=it.raw.shape;c=it.cal
    if c.unit!='nm' or not all(np.isfinite(z) and z>0 for z in (c.x,c.y)):
        ax.text(.98,.98,'UNCALIBRATED — draw scale line',transform=ax.transAxes,ha='right',va='top',color='white',fontsize=9,bbox=dict(facecolor='#35142e',alpha=.9,edgecolor='none'));return
    bar=c.bar
    if bar is not None and len(bar)==4 and all(np.isfinite(bar)):
        x,y,u,v=bar;kind='Detected bar — metadata estimate; verify' if not c.verified and ('FEI' in c.source or 'Zeiss' in c.source) else 'Manual calibration confirmed' if c.verified else 'Unverified calibration reference'
    else:
        target=w*.23*c.x;power=10**math.floor(math.log10(target));n=max(a*power for a in (.1,.2,.5,1,2,5) if a*power<=target);x=w*.05;u=x+n/c.x;y=v=max(2,it.crop*.10);kind='Calculated reference — not original bar'
    nm=math.hypot((u-x)*c.x,(v-y)*c.y);px=math.hypot(u-x,v-y)
    text=physical_text(nm,'nm',opt)
    ax.plot([x,u],[y,v],color='#ff35dc',lw=1,ls='--',marker='|',ms=6,zorder=99,path_effects=[pe.withStroke(linewidth=1.8,foreground='black')])
    mid=(x+u)/2;ha='left' if mid<w*.23 else 'right' if mid>w*.77 else 'center'
    ax.annotate(f'{text} ({px:.1f} px)\n{kind}',(mid,(y+v)/2),xytext=(0,9),textcoords='offset points',ha=ha,va='bottom',color='white',fontsize=8,zorder=100,bbox=dict(facecolor='#35142e',alpha=.88,edgecolor='none',pad=3))

def draw_plot(ax,items,opt):
    mode=morphology_mode(items[0]) if items else None
    if mode in MORPH_METRICS and all(morphology_mode(it)==mode for it in items) and opt['metric'] not in MORPH_METRICS[mode]:opt={**opt,'metric':MORPH_METRICS[mode][0]}
    items=reporting_items(items,opt)
    kind=opt['kind']; col=opt['metric'];
    mode=morphology_mode(items[0]) if items else None
    if mode in MORPH_METRICS and all(morphology_mode(it)==mode for it in items):
        if col not in MORPH_METRICS[mode]:col=MORPH_METRICS[mode][0]
        if kind not in ('Histogram','ECDF','Box plot','Violin','Orientation'):kind='Histogram'
        if mode==FIBRILLAR and opt['weight']=='Area':opt={**opt,'weight':'Count'}
    groups=grouped_frames(items); colors=[opt['color']]+['#dc8344','#319b79','#9d6bc2','#d35e85','#a49a42']; unit=items[0].cal.unit if items else 'px';fitinfo=[]
    if items and all((it.applied or {}).get('mode') in TEM_PRIMARY for it in items):
        colors=[tem_color(col,opt)]+colors[1:]
    if col in ('spike_height','spike_width') and items and all((it.applied or {}).get('mode')==SPIKED for it in items):
        groups={}
        for it in items:groups.setdefault(it.sample,[]).extend(v for _,_,v in spike_values(it,col))
        groups={k:pd.DataFrame({col:v}) for k,v in groups.items()}
        opt={**opt,'weight':'Count' if opt['weight']=='Area' else opt['weight']}
    if kind in ('Rod lengths','Rod widths','Rod aspect ratios','Rod orientation','Rod length + width') and items and not any(rod_mode(it) for it in items):kind='Histogram'
    if items and all(rod_mode(it) for it in items) and kind not in ('Line profiles','FFT radial profile'):
        col=rod_metric(opt);colors=[ROD_WIDTH_COLOR if col=='width' else ROD_LENGTH_COLOR if col=='length' else opt['color']]+colors[1:];gg={};opt={**opt,'weight':'Count' if opt['weight']=='Area' else opt['weight']}
        for it in items:gg.setdefault(it.sample,[]).extend(rod_value(l,col) for l in it.lines if l['status']=='accepted' and np.isfinite(rod_value(l,col)))
        groups={k:pd.DataFrame({col:v}) for k,v in gg.items()};kind='Histogram'
        if not any(gg.values()):ax.text(.5,.5,'No accepted measurements — review orange rods',ha='center',va='center',transform=ax.transAxes)
    if kind=='Line profiles':
        for it in items:
            for j,p in enumerate(it.profiles):ax.plot(p['distance'],p['intensity'],label=f'{it.sample} {j+1}')
        ax.set(xlabel=f'Distance ({unit})',ylabel='Intensity (normalized)')
    elif kind=='TEM radial profiles':
        for i,it in enumerate(items):
            if (it.applied or {}).get('mode') not in TEM_MODES:continue
            profs=[];c=colors[i%len(colors)]
            for r in accepted(it).itertuples():
                if r.solidity<.85 or r.elongation>1.35:continue
                f,p,_=tem_radial_profile(it,r);profs.append(p);ax.plot(f,p,color=c,alpha=.20,lw=.8)
                if np.isfinite(r.inner_contrast_diameter):ax.axvline(r.inner_contrast_diameter/r.ecd,color=c,alpha=.15,ls='--',lw=.7)
            if profs:ax.plot(f,np.median(profs,axis=0),color=c,lw=2,label=f'{it.sample} (median, n={len(profs)})')
        ax.set(xlabel='Normalized radius (r / equivalent outer radius)',ylabel='Median normalized grayscale intensity')
    elif kind=='FFT radial profile':
        for it in items:
            if it.settings.mode!='HRTEM FFT':continue
            f,fx,fy=fft_data(it);r=np.hypot(fx[None,:],fy[:,None]);edges=np.linspace(0,r.max(),120);j=np.clip(np.digitize(r.ravel(),edges)-1,0,len(edges)-2);cnt=np.bincount(j,minlength=len(edges)-1);y=np.bincount(j,weights=np.abs(f).ravel()**2,minlength=len(edges)-1)/np.maximum(cnt,1);ax.plot((edges[1:]+edges[:-1])/2,y,label=it.sample)
        ax.set(xlabel=f'Spatial frequency (1/{unit})',ylabel='Mean FFT power')
    elif kind in ('Histogram','ECDF','Box plot','Violin'):
        g={k:d[col].dropna().to_numpy(float) for k,d in groups.items() if col in d and len(d[col].dropna())}
        if not g and not ax.texts:ax.text(.5,.5,'No resolved measurements for this metric',ha='center',va='center',transform=ax.transAxes,wrap=True)
        if g:
            arr=np.concatenate(list(g.values()));edges=histogram_edges(arr,opt['bins']);
            for i,(name,a) in enumerate(g.items()):
                c=colors[i%len(colors)];d=groups[name]; weights=None
                if opt['weight']=='Area' and col in d and 'area' in d:weights=d.loc[d[col].notna(),'area'].to_numpy(float)
                if kind=='Histogram':
                    if opt['weight']=='Percent':weights=np.ones(len(a))*100/len(a)
                    elif opt['weight']=='Area' and weights is not None:weights=weights*100/max(weights.sum(),1e-12)
                    ax.hist(a,bins=edges,weights=weights,alpha=opt['alpha'] if len(g)==1 else min(.48,opt['alpha']),color=c,edgecolor='white',label=name)
                    f=fit_distribution(a,opt['fit']) if opt['weight']!='Area' else None
                    if f:
                        dist,p,fi=f;xx=np.linspace(edges[0],edges[-1],400);factor=(100 if opt['weight']=='Percent' else len(a))*np.diff(edges)[0];ax.plot(xx,dist.pdf(xx,*p)*factor,color=opt['fit_color'] if len(g)==1 else c,ls='--',label=opt['fit']);fitinfo.append({'sample':name,**fi})
                elif kind=='ECDF':
                    order=np.argsort(a);y=np.arange(1,len(a)+1)/len(a) if weights is None else np.cumsum(weights[order])/weights.sum();ax.step(a[order],100*y,where='post',label=name,color=c)
            if kind=='Box plot':
                ax.boxplot(list(g.values()),showmeans=True);ax.set_xticks(range(1,len(g)+1),list(g),rotation=15)
            if kind=='Violin':
                for i,(name,a) in enumerate(g.items(),1):
                    if len(a)>1 and np.ptp(a)>0:ax.violinplot(a,positions=[i],showmedians=True)
                    else:ax.scatter([i],[a[0]],color=colors[(i-1)%len(colors)])
                ax.set_xticks(range(1,len(g)+1),list(g),rotation=15)
        suffix=f' ({unit}²)' if col=='area' else f' ({unit})' if col in (*LENGTH_COLUMNS,'length','width') else ' (°)' if col in ('orientation_deg','angle') else ''
        label=(TEM_SHORT.get(col,TEM_LABELS[col])+suffix if col in TEM_LABELS and items and all((it.applied or {}).get('mode') in TEM_PRIMARY for it in items) else (('Visible pore size' if items and all(is_pore_item(it) for it in items) else 'Particle size') if col=='ecd' else col.replace('_',' ').title())+suffix)
        if mode in MORPH_METRICS:label=MORPH_LABELS.get(col,col)+suffix
        if kind in ('Box plot','Violin'):ax.set_ylabel(label)
        else:ax.set(xlabel=label,ylabel='Cumulative (%)' if kind=='ECDF' else 'Area (%)' if opt['weight']=='Area' else 'Number (%)' if opt['weight']=='Percent' else 'Count')
    elif kind=='Shape counts':
        shapes=sorted(set().union(*(set(d['shape']) for d in groups.values()))) if groups else []; n=max(1,len(groups))
        for i,(name,d) in enumerate(groups.items()):ax.bar(np.arange(len(shapes))+i*.8/n,d['shape'].value_counts().reindex(shapes,fill_value=0),width=.8/n,color=colors[i%len(colors)],label=name)
        ax.set_xticks(np.arange(len(shapes))+.4*(n-1)/n,shapes,rotation=35,ha='right');ax.set_ylabel('Count')
    elif kind=='Aspect vs circularity':
        for i,(name,d) in enumerate(groups.items()):ax.scatter(d.aspect_ratio,d.circularity,s=15,alpha=opt['alpha'],color=colors[i%len(colors)],label=name)
        ax.set(xlabel='Aspect ratio',ylabel='Circularity')
    elif kind=='Orientation':
        for i,(name,d) in enumerate(groups.items()):ax.hist(d.orientation_deg,bins=np.linspace(0,180,19),alpha=.5,color=colors[i%len(colors)],label=name)
        ax.set(xlabel='Axial orientation (°)',ylabel='Count')
    elif kind=='Dispersion':
        for i,(name,d) in enumerate(groups.items()):
            a=np.sort(d.nearest_center.dropna());ax.step(a,np.arange(1,len(a)+1)/max(len(a),1)*100,where='post',label=name,color=colors[i%len(colors)])
        ax.set(xlabel=f'Nearest centroid distance ({unit})',ylabel='Cumulative (%)')
    ax.tick_params(labelsize=opt['font']);ax.xaxis.label.set_size(opt['font']);ax.yaxis.label.set_size(opt['font']);ax.set_title(opt['title'],fontsize=opt['font']+1)
    if opt['logx'] and kind not in ('Box plot','Violin','Shape counts','Orientation'):ax.set_xscale('log')
    for dim in ('x','y'):
        lo,hi=opt[dim+'min'],opt[dim+'max'];setter=ax.set_xlim if dim=='x' else ax.set_ylim
        if lo!='' or hi!='':setter(left=float(lo) if lo!='' else None,right=float(hi) if hi!='' else None) if dim=='x' else setter(bottom=float(lo) if lo!='' else None,top=float(hi) if hi!='' else None)
    if opt['legend'] and ax.get_legend_handles_labels()[0]:ax.legend(loc='best',fontsize=max(7,opt['font']-2))
    return fitinfo

def draw_rod_shape(ax,l,cal,opt,color,selected=False,force=False,ls=None):
    from matplotlib.patches import Polygon
    from matplotlib.colors import to_rgba
    width=max(2.2,opt.get('outline_width',1.1)*2) if selected else opt.get('outline_width',1.1)
    style=opt.get('rod_style','Rectangles');geom=rod_geometry(l,cal)
    dash=ls or ('--' if l.get('inferred_join') or l.get('edge_cut') else '-')
    if geom is not None and l.get('status')=='accepted' and style!='Centerlines':
        ax.add_patch(Polygon(geom,closed=True,facecolor=to_rgba('#ffdf00' if selected else ROD_LENGTH_COLOR,.18 if selected else opt.get('rod_fill',.06)),edgecolor='none',zorder=5))
        if selected:ax.add_patch(Polygon(geom,closed=True,fill=False,edgecolor='yellow',linewidth=width+2,zorder=7))
        for i in range(4):
            a,b=geom[i],geom[(i+1)%4];ax.plot([a[0],b[0]],[a[1],b[1]],color=ROD_LENGTH_COLOR if i%2==0 else ROD_WIDTH_COLOR,lw=width,ls=dash,zorder=8)
        return
    if geom is not None and style!='Centerlines':
        ax.add_patch(Polygon(geom,closed=True,facecolor=to_rgba(color,.20 if selected else opt.get('rod_fill',.06)),edgecolor=color,linewidth=width,linestyle=dash,zorder=8 if selected else 5))
    if geom is None or style in ('Centerlines','Outline + centerline','Outline + dimensions') or force:
        ax.plot([l['x0'],l['x1']],[l['y0'],l['y1']],c=color,lw=width,ls='--' if geom is not None and style!='Centerlines' else dash,zorder=9 if selected else 6)
    if style=='Outline + dimensions' and geom is not None and selected:
        a,b=(geom[0]+geom[1])/2,(geom[2]+geom[3])/2;ax.plot([a[0],b[0]],[a[1],b[1]],c='#ffcf40',lw=1.4,zorder=10)


def draw_micrograph(ax,it,view='Overlay',opt=None,points=None,selected=None):
    opt=opt or PLOT_DEFAULTS; ax.set_axis_off();img=it.img
    # Keep the original canvas and pixel coordinates; analysis arrays only cover retained rows.
    full_view=view=='Full original'
    if full_view:view='Overlay'
    if view=='FFT':
        f,fx,fy=fft_data(it); dx=fx[1]-fx[0];dy=fy[1]-fy[0];ax.set_axis_on();ax.imshow(np.log1p(abs(f)),cmap='gray',origin='lower',extent=(fx[0]-dx/2,fx[-1]+dx/2,fy[0]-dy/2,fy[-1]+dy/2));ax.set(xlabel=f'1/{it.cal.unit}',ylabel=f'1/{it.cal.unit}')
        for p in it.fft_spots:ax.plot(p['fx'],p['fy'],'r+');ax.annotate(physical_text(p['spacing'],p['unit'],opt,3),(p['fx'],p['fy']),color='orange',fontsize=9)
        return
    a=img if view in ('Original','Overlay','Labels','Rod segments') or it.work is None else it.work if view=='Processed' else it.mask if view=='Mask' else img
    ax.imshow(it.raw,cmap='gray',vmin=0,vmax=1,interpolation='nearest')
    if view=='Labels' and it.labels is not None:ax.imshow(it.labels,cmap='nipy_spectral',interpolation='nearest')
    elif view not in ('Original','Overlay','Rod segments'):ax.imshow(a,cmap='gray',vmin=0,vmax=1,interpolation='nearest')
    if view=='Markers' and it.markers is not None:
        yy,xx=np.nonzero(it.markers);ax.scatter(xx,yy,s=12,c='orange')
    if full_view and it.crop<it.raw.shape[0]:ax.axhline(it.crop-.5,color='cyan',lw=.8,ls='--')
    if view=='Overlay' and morphology_mode(it)==FIBRILLAR and it.mask is not None:
        from matplotlib.collections import LineCollection
        res=it.cache.get('native_network',{});paths=res.get('paths',[]);keep=set(accepted(it).id)
        segs=[path[:,::-1] for path in paths];colors=['#ffdf00' if j==selected else opt['outline_color'] if j in keep else '#888888' for j in range(1,len(paths)+1)]
        if segs:ax.add_collection(LineCollection(segs,colors=colors,linewidths=[2.5 if j==selected else opt['outline_width'] for j in range(1,len(paths)+1)],zorder=8))
        for r in measure.regionprops(measure.label(res.get('junction',np.zeros(it.img.shape,bool)),connectivity=2)):
            ax.plot(r.centroid[1],r.centroid[0],'o',c='#ffd343',ms=3,zorder=9)
        if opt.get('ids'):
            for r in it.df.loc[it.df.id.isin(keep)].itertuples():ax.text(r.x_px,r.y_px,str(r.id),fontsize=opt.get('id_font',8),color=opt.get('id_color','#ffff55'),ha='center',zorder=13)
    if view=='Overlay' and it.labels is not None and not rod_mode(it) and morphology_mode(it)!=FIBRILLAR:
        # draw label contours at native image coordinates, including inner boundaries.
        from matplotlib.collections import LineCollection
        colors=[];segs=[];widths=[];styles=[];keep=set(accepted(it)['id']); exc=set(it.df.get('id',[]))-keep;edge_ids=set(edge_review_ids(it))
        mixed_classes=dict(zip(it.df.id,it.df.morphology)) if morphology_mode(it)==MIXED and 'morphology' in it.df else {}
        for r in measure.regionprops(it.labels):
            c='yellow' if r.label==selected else '#ff9d2e' if r.label in exc and r.label in edge_ids else 'gray' if r.label in exc else 'cyan' if r.label in it.manual else opt['outline_color'];
            if morphology_mode(it)==MIXED and r.label!=selected and r.label not in exc:
                c=MIXED_COLORS.get(mixed_classes.get(r.label,'Unresolved'),'gray')
            if r.label in it.pending_review and r.label!=selected:c='#ffdf00'
            if (it.applied or {}).get('mode')==SPIKED and r.label in keep and r.label!=selected:c='#a5d1a9'
            for q in measure.find_contours(np.pad(r.image,1),.5):segs.append(np.c_[q[:,1]-1+r.bbox[1],q[:,0]-1+r.bbox[0]]);colors.append(c);widths.append(max(2.8,opt['outline_width']*2.5) if r.label==selected else opt['outline_width']);styles.append('--' if r.label in edge_ids or r.label in it.pending_review or (morphology_mode(it)==MIXED and r.label in exc) else '-')
        if segs:ax.add_collection(LineCollection(segs,colors=colors,linewidths=widths,linestyles=styles))
        if (it.applied or {}).get('mode')=='TEM ring / core-rim':
            from matplotlib.patches import Ellipse
            for r in accepted(it).itertuples():
                if np.isfinite(r.inner_contrast_diameter):
                    ax.add_patch(Ellipse((r.x_px,r.y_px),r.inner_contrast_diameter/it.cal.x,r.inner_contrast_diameter/it.cal.y,fill=False,edgecolor=TEM_COLORS['inner_contrast_diameter'],linestyle='--',linewidth=opt['outline_width']))
                    ax.plot([r.x_px+r.inner_contrast_diameter/(2*it.cal.x),r.x_px+r.ecd/(2*it.cal.x)],[r.y_px,r.y_px],color=TEM_COLORS['apparent_rim_thickness'],lw=1.5)
        if (it.applied or {}).get('mode')==SPIKED:
            for r in accepted(it).itertuples():
                g=spike_geometry(it,r)
                if not g:continue
                _,sp,(cx,cy,a,base,outer,valid)=g
                ax.plot(cx+np.where(valid,base,np.nan)*np.cos(a)/it.cal.x,cy+np.where(valid,base,np.nan)*np.sin(a)/it.cal.y,color='#00bcd4',ls='--',lw=1)
                ax.plot(cx+np.where(valid,outer,np.nan)*np.cos(a)/it.cal.x,cy+np.where(valid,outer,np.nan)*np.sin(a)/it.cal.y,color='#22ff70',lw=1.1)
                for j,z in enumerate(sp,1):
                    if (int(r.id),j) in it.spike_excluded:continue
                    a=z['angle'];p=np.array([np.cos(a)/it.cal.x,np.sin(a)/it.cal.y])
                    ax.plot(cx+np.array([z['base'],z['tip']])*p[0],cy+np.array([z['base'],z['tip']])*p[1],color=TEM_COLORS['spike_height'],lw=1.2)
                    ang=np.linspace(a-z['width']/(2*z['base']),a+z['width']/(2*z['base']),9);rad=z['base']
                    ax.plot(cx+rad*np.cos(ang)/it.cal.x,cy+rad*np.sin(ang)/it.cal.y,color=TEM_COLORS['spike_width'],lw=1.1)
        if opt['ids']:
            from matplotlib import patheffects
            for r in (accepted(it) if is_pore_item(it) else it.df).itertuples():
                ax.text(r.x_px,r.y_px,str(r.id),color=opt.get('id_color','#ffff55'),fontsize=opt.get('id_font',8),ha='center',va='center',clip_on=True,zorder=13,path_effects=[patheffects.withStroke(linewidth=1.5,foreground='black')])
    # Selected region stays visible in all real-space views, including the clean original.
    if selected and it.labels is not None and not rod_mode(it):
        from matplotlib.colors import ListedColormap
        hit=it.labels==selected
        if hit.any():
            ax.imshow(np.ma.masked_where(~hit,hit.astype(float)),cmap=ListedColormap(['#ffd400']),vmin=0,vmax=1,alpha=.27,interpolation='nearest',zorder=10)
            for q in measure.find_contours(np.pad(hit,1),.5):ax.plot(q[:,1]-1,q[:,0]-1,color='#ffdf00',lw=2.8,zorder=11)
            r=it.df.loc[it.df['id']==selected] if 'id' in it.df else empty_measurements()
            if len(r) and not opt.get('review_ids_only',False):
                row=r.iloc[0];mode=morphology_mode(it);target='Branch' if mode==FIBRILLAR else 'Platelet' if mode==PLATELET else 'Pore' if is_pore_item(it) else 'Particle';size=physical_text(row.branch_length if mode==FIBRILLAR else row.platelet_length if mode==PLATELET else row.ecd,it.cal.unit,opt)
                if mode in MORPH_METRICS:size='L='+size+' | W='+physical_text(row.fibril_width if mode==FIBRILLAR else row.platelet_width,it.cal.unit,opt)
                ax.annotate(f'{target} {selected} | {size}',(row.x_px,row.y_px),ha='center',color='white',fontsize=9,zorder=12,bbox=dict(facecolor='#26364e',edgecolor='#ffdf00',alpha=.9,pad=3))
    if it.roi is not None:
        for q in measure.find_contours(np.pad(it.roi,1),.5):ax.plot(q[:,1]-1,q[:,0]-1,c='cyan',lw=.8,ls='--')
    if view in ('Overlay','Rod segments') or (view=='Original' and not rod_mode(it)):
        for j,l in enumerate(it.lines,1):
            if l['status']=='rejected' and not (rod_mode(it) and (view=='Rod segments' or j==selected)):continue
            c='yellow' if rod_mode(it) and j==selected else '#22ff70' if l['status']=='accepted' else 'gray' if l['status']=='rejected' else 'orange'
            if rod_mode(it):
                draw_rod_shape(ax,l,it.cal,opt,c,j==selected)
                if opt.get('ids'):ax.text((l['x0']+l['x1'])/2,(l['y0']+l['y1'])/2,str(j),color=c,ha='center',fontsize=8,zorder=12)
            else:
                ax.plot([l['x0'],l['x1']],[l['y0'],l['y1']],c=c,lw=1.3)
                ax.text((l['x0']+l['x1'])/2,(l['y0']+l['y1'])/2,physical_text(l['length'],it.cal.unit,opt),color='white',fontsize=8,bbox=dict(facecolor='#26364e',alpha=.8,edgecolor='none'))
        if rod_mode(it) and selected and 1<=selected<=len(it.lines):
            l=it.lines[selected-1];ax.annotate(f'Rod {selected} | L={physical_text(l["length"],it.cal.unit,opt)}'+(f' | W={physical_text(l["width"],it.cal.unit,opt)}' if np.isfinite(l['width']) else '')+(' | inferred join' if l.get('inferred_join') else ''),((l['x0']+l['x1'])/2,(l['y0']+l['y1'])/2),color='white',fontsize=10,xytext=(5,8),textcoords='offset points',zorder=15,bbox=dict(facecolor='#26364e',edgecolor='yellow',alpha=.9))
            if l.get('width_points') and l.get('status')!='accepted':
                a,b=l['width_points'];ax.plot([a[0],b[0]],[a[1],b[1]],color='#ffcf40',lw=1.3)
        for p in it.profiles:
            l=p['line'];ax.plot([l['x0'],l['x1']],[l['y0'],l['y1']],c='magenta',lw=1.2)
    if points:
        xy=np.asarray(points);ax.plot(xy[:,0],xy[:,1],'o-',color='cyan',ms=3,lw=1)
    if it.fft_roi and view!='FFT':
        from matplotlib.patches import Rectangle
        x,y,x1,y1=it.fft_roi;ax.add_patch(Rectangle((x,y),x1-x,y1-y,fill=False,color='cyan',ls='--'))
    if it.cal.unit=='nm' and opt['scale_bar']>0 and view in ('Original','Overlay'):
        length=opt['scale_bar']/it.cal.x; h,w=img.shape
        if length<w*.9:
            x=w*.95-length if 'right' in opt['scale_position'] else w*.05;y=h*.93 if 'Bottom' in opt['scale_position'] else h*.11;c=opt['scale_color'];ax.plot([x,x+length],[y,y],c=c,lw=opt['scale_thickness'],solid_capstyle='butt');n=opt['scale_bar'];text=f'{n/1000:g} µm' if n>=1000 else f'{n:g} nm';ax.text(x+length/2,y-h*.035,text,ha='center',color=c,fontsize=opt['font'],bbox=dict(facecolor='black' if c!='black' else 'white',alpha=.5,pad=2,edgecolor='none'))
    calibration_overlay(ax,it,opt)
    ax.set_xlim(-.5,img.shape[1]-.5);ax.set_ylim(it.raw.shape[0]-.5,-.5)

def image_summary(it):
    d=accepted(it);a=int(it.roi.sum()) if it.roi is not None else it.img.size;area=a*it.cal.x*it.cal.y
    # For pore mode report total segmented visible area (including border features) separately from size counts.
    coverage=float(it.mask.sum()/a*100) if it.mask is not None else np.nan
    mode=morphology_mode(it)
    if mode==MIXED:
        return dict(image=it.name,sample=it.sample,mode=mode,unit=it.cal.unit,calibration=asdict(it.cal),crop_rows_retained=it.crop,roi_area=area,accepted_count=len(d),detected_count=len(it.df),border_regions=len(edge_review_ids(it)),accepted_edge_regions=len(set(edge_review_ids(it))&set(d.get('id',[]))),rod_candidates=sum(l['status']=='unverified' for l in it.lines),rod_accepted=sum(l['status']=='accepted' for l in it.lines),projected_mask_fraction_percent=coverage,measurement_target='reviewed projected outlines by morphology',ecd=statistics([]),morphology_statistics={k:statistics(d[k] if k in d else []) for k in MIXED_METRICS},warnings=quality(it),settings=it.applied)
    if mode in MORPH_METRICS:
        net=it.cache.get('network_summary',{}) if mode==FIBRILLAR else {};voids=it.cache.get('network_voids',pd.DataFrame())
        return dict(image=it.name,sample=it.sample,measurement_target='projected skeleton branches' if mode==FIBRILLAR else 'projected platelet outlines',mode=mode,unit=it.cal.unit,calibration=asdict(it.cal),crop_rows_retained=it.crop,roi_area=area,accepted_count=len(d),detected_count=len(it.df),border_regions=len(edge_review_ids(it)),accepted_edge_regions=len(set(edge_review_ids(it))&set(d.id)),projected_mask_fraction_percent=coverage,accepted_area_fraction_percent=None if mode==FIBRILLAR else float(d.area.sum()/area*100),number_density=None if mode==FIBRILLAR else float(len(d)/area),ecd=statistics([]) if mode==FIBRILLAR else statistics(d.ecd),rod_candidates=0,rod_accepted=0,morphology_statistics={k:statistics(d[k] if k in d else []) for k in MORPH_METRICS[mode]},network_summary=net,closed_void_count=len(voids),closed_void_diameter=statistics(voids['Diameter'] if 'Diameter' in voids else []),warnings=quality(it),settings=it.applied)
    if rod_mode(it):
        lines=[l for l in it.lines if l['status']=='accepted'];return dict(image=it.name,sample=it.sample,measurement_target='visible rod segments, not reconstructed complete rods',mode='Rods / needles',unit=it.cal.unit,calibration=asdict(it.cal),crop_rows_retained=it.crop,roi_area=area,accepted_count=len(lines),detected_count=len(it.lines),projected_mask_fraction_percent=coverage,rod_candidates=sum(l['status']=='unverified' for l in it.lines),rod_accepted=len(lines),rod_statistics={k:statistics([rod_value(l,k) for l in lines]) for k in ('length','width','aspect_ratio','angle')},warnings=quality(it),settings=it.applied)
    return dict(image=it.name,sample=it.sample,measurement_target='connected components (not individual rods)' if (it.applied or {}).get('mode')=='Rods / needles' else 'candidate visible surface pore openings' if is_pore_item(it) else 'visible projected regions',mode=(it.applied or {}).get('mode',it.settings.mode),unit=it.cal.unit,calibration=asdict(it.cal),crop_rows_retained=it.crop,roi_area=area,accepted_count=len(d),detected_count=len(it.df),border_regions=len(edge_review_ids(it)),accepted_edge_regions=len(set(edge_review_ids(it))&set(d.get('id',[]))),projected_mask_fraction_percent=coverage,accepted_area_fraction_percent=float(d.area.sum()/area*100) if len(d) else 0.,number_density=float(len(d)/area),ecd=statistics(d.ecd if len(d) else []),rod_candidates=len([l for l in it.lines if l['status']=='unverified']),rod_accepted=len([l for l in it.lines if l['status']=='accepted']),warnings=quality(it),settings=it.applied)

def json_default(o):
    if isinstance(o,np.generic):return o.item()
    if isinstance(o,set):return sorted(o)
    if isinstance(o,Path):return str(o)
    raise TypeError(str(type(o)))

def save_project(path,items,opt):
    path=Path(path);tmp=path.with_suffix(path.suffix+'.tmp');manifest={'version':1,'plot':opt,'items':[]}
    with zipfile.ZipFile(tmp,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=3) as z:
        for i,it in enumerate(items):
            arrays={'raw':it.raw}
            for k in ('roi','labels','work','mask','markers','edge'):
                v=getattr(it,k)
                if v is not None:arrays[k]=v
            b=io.BytesIO();np.savez(b,**arrays);z.writestr(f'{i}.npz',b.getvalue())
            row={k:getattr(it,k) for k in ('path','crop','sample','include','applied','history','lines','profiles','fft_spots','fft_roi','vision_guidance')};row.update(cal=asdict(it.cal),settings=asdict(it.settings),excluded=sorted(it.excluded),pending_review=sorted(it.pending_review),manual=sorted(it.manual),inner_excluded=sorted(it.inner_excluded),spike_excluded=sorted(it.spike_excluded),raw_sha256=hashlib.sha256(it.raw.tobytes()).hexdigest(),vision_scores={str(k):v for k,v in it.vision_scores.items()},facets={str(k):v for k,v in it.facets.items()});manifest['items'].append(row)
        z.writestr('manifest.json',json.dumps(manifest,default=json_default,indent=2))
    tmp.replace(path)

def load_project(path):
    out=[]
    with zipfile.ZipFile(path) as z:
        m=json.loads(z.read('manifest.json'))
        if m.get('version')!=1:raise ValueError('Unsupported project version')
        for i,row in enumerate(m['items']):
            with np.load(io.BytesIO(z.read(f'{i}.npz')),allow_pickle=False) as data:
                raw=data['raw'];
                if hashlib.sha256(raw.tobytes()).hexdigest()!=row['raw_sha256']:raise ValueError('Project image checksum mismatch')
                it=Item(row['path'],raw,Calibration(**row['cal']),row['crop'],Settings(**row['settings']))
                for k in ('sample','include','applied','history','lines','profiles','fft_spots','fft_roi'):setattr(it,k,row[k])
                it.vision_guidance=row.get('vision_guidance','')
                it.vision_scores={int(k):float(v) for k,v in row.get('vision_scores',{}).items()}
                it.facets={int(k):v for k,v in row.get('facets',{}).items()}
                for k in ('roi','labels','work','mask','markers','edge'):
                    if k in data:setattr(it,k,data[k])
                if it.applied is not None:
                    for k in ('tem_inner_contrast','tem_core_level','ring_assisted','ring_diameter_px','ring_tolerance','ring_sensitivity','min_size','max_size','size_unit','platelet_min_aspect','network_min_branch_px','network_min_width_px','network_max_width_px'):it.applied.setdefault(k,getattr(Settings(),k) if k in ('min_size','max_size','size_unit') else getattr(it.settings,k))
                it.manual=set(row['manual']);it.excluded=set(row['excluded']);it.pending_review=set(row.get('pending_review',[]));it.inner_excluded=set(row.get('inner_excluded',[]));it.spike_excluded={tuple(x) for x in row.get('spike_excluded',[])};retain_edge_regions(it)
                if it.cal.bar is None:it.cal.bar=locate_scale_bar(it.raw,it.crop,it.cal)
                measure_item(it);out.append(it)
    return out,{**PLOT_DEFAULTS,**m['plot']}

TRAINING_README="""AiSight reference / training set (v96)

Each image has three files:
  NAME.tif         micrograph (16-bit grayscale, instrument footer removed, cropped to the ROI box if one was drawn)
  NAME_masks.tif   16-bit label image: 0 = background, 1..N = one ACCEPTED particle each
  NAME.json        calibration, polarity, source file and the number of particles

IMPORTANT: everything not outlined is treated as background. Only export images or ROIs
in which every visible particle has been accepted or drawn, otherwise the missing ones
teach a model (or the scorer) that particles are background.

1. Score AiSight Vision on your own data:
     python vision_eval.py --folder "THIS FOLDER"
   (prints F1, boundary IoU, merges/splits and size error for every method and quality)

2. Train a Cellpose model on it (in a separate Python environment with cellpose installed):
     Cellpose 3:  python -m cellpose --train --dir "THIS FOLDER" --pretrained_model cyto3 --mask_filter _masks --chan 0 --chan2 0 --n_epochs 100
     Cellpose 4:  python -m cellpose --train --dir "THIS FOLDER" --pretrained_model cpsam --mask_filter _masks --n_epochs 100
   Check "python -m cellpose --help" for your version. Then choose Cellpose in
   Vision > External local models and enter the trained model file as the model.
   Keep a few images aside (not used for training) and score the trained model on them.
"""

def export_reference_set(folder,items):
    """Write accepted outlines as image + _masks label pairs for scoring and model training."""
    import re
    folder=Path(folder);folder.mkdir(parents=True,exist_ok=True);written=[]
    for n,it in enumerate(items,1):
        if it.labels is None or rod_mode(it) or morphology_mode(it)==FIBRILLAR:continue
        ids=set(map(int,accepted(it).id))
        if not ids:continue
        lab=np.where(np.isin(it.labels,list(ids)),it.labels,0)
        lab=segmentation.relabel_sequential(lab)[0].astype(np.uint16)
        img=it.img
        if it.roi is not None and it.roi.any():
            yy,xx=np.nonzero(it.roi);y0,y1,x0,x1=yy.min(),yy.max()+1,xx.min(),xx.max()+1
            lab=lab[y0:y1,x0:x1];img=img[y0:y1,x0:x1]
        stem=re.sub(r'[^A-Za-z0-9._-]+','_',(it.sample or Path(it.name).stem))[:60]+f'_{n:02d}'
        tifffile.imwrite(folder/(stem+'.tif'),np.round(np.clip(img,0,1)*65535).astype(np.uint16))
        tifffile.imwrite(folder/(stem+'_masks.tif'),lab)
        meta=dict(cal=[float(it.cal.x),float(it.cal.y),it.cal.unit],polarity=(it.applied or {}).get('polarity',it.settings.polarity),source=it.path,particles=int(lab.max()),roi_cropped=it.roi is not None)
        (folder/(stem+'.json')).write_text(json.dumps(meta,indent=2),encoding='utf-8');written.append(stem)
    if written:(folder/'README_TRAINING.txt').write_text(TRAINING_README,encoding='utf-8')
    return written

# ---------- v101: multi-face (3D) particles, e.g. cubes seen with 2-3 faces ----------
def mask_polygon(m):
    """Simplified outer polygon of a mask as [[x,y],...] (pixel coordinates)."""
    cs,_=cv2.findContours(np.asarray(m,np.uint8),cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_NONE)
    if not cs:return []
    c=max(cs,key=cv2.contourArea);c=cv2.approxPolyDP(c,max(.8,.008*cv2.arcLength(c,True)),True)
    return c.reshape(-1,2).astype(float).tolist()

def _face_corners(m):
    cs,_=cv2.findContours(np.asarray(m,np.uint8),cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_NONE)
    if not cs:return 0
    c=max(cs,key=cv2.contourArea);return len(cv2.approxPolyDP(c,.05*cv2.arcLength(c,True),True))

def contact_length(a,b,cal):
    """Calibrated length of the shared boundary (crease) between two touching masks."""
    k=np.ones((3,3),bool);band=(ndi.binary_dilation(a,k)&b)|(ndi.binary_dilation(b,k)&a)
    ys,xs=np.nonzero(band)
    if len(xs)<3:return 0.,band
    p=np.c_[xs*cal.x,ys*cal.y];p=p-p.mean(axis=0)
    ev,vec=np.linalg.eigh(p.T@p);proj=p@vec[:,-1]
    return float(np.ptp(proj)+min(cal.x,cal.y)),band

def crease_length(a,b,cal):
    """Calibrated length of the crease between two faces that touch along a line. The
    crease line is followed in both directions while face a lies on one side and face b on
    the other, so snapped / rounded corners do not shorten the measured edge."""
    k=np.ones((3,3),bool);band=(ndi.binary_dilation(a,k)&b)|(ndi.binary_dilation(b,k)&a)
    ys,xs=np.nonzero(band)
    if len(xs)<3:return 0.
    c=np.array([xs.mean(),ys.mean()]);p=np.c_[xs,ys]-c
    ev,vec=np.linalg.eigh(p.T@p);d=vec[:,-1];nrm=np.array([-d[1],d[0]])
    h,w=a.shape;off=2.5
    def ok(t):
        q=c+t*d
        for sgn in (1,-1):
            u=q+sgn*off*nrm;v_=q-sgn*off*nrm
            ux,uy,vx,vy=int(round(u[0])),int(round(u[1])),int(round(v_[0])),int(round(v_[1]))
            if 0<=ux<w and 0<=vx<w and 0<=uy<h and 0<=vy<h and a[uy,ux] and b[vy,vx]:return True
        return False
    ends=[]
    for sgn in (1,-1):
        t=0.;miss=0;last=0.
        while abs(t)<max(h,w):
            t+=sgn*.5
            if ok(t):last=t;miss=0
            else:
                miss+=1
                if miss>6:break
        ends.append(last)
    L=abs(ends[0]-ends[1])
    if L<1:return 0.
    sx=abs(d[0])*cal.x;sy=abs(d[1])*cal.y
    return float(L*np.hypot(sx,sy)/max(np.hypot(d[0],d[1]),1e-9))

def faces_belong_together(img,a,b,cal):
    """Two traced outlines = faces of ONE particle? Shared long crease, face-like shapes,
    convex union, and a bright/sharp crease rather than a dark gap between particles."""
    if not (a.any() and b.any()):return False,'empty'
    L,band=contact_length(a,b,cal)
    def short_side(m):
        ys,xs=np.nonzero(m);(_,_),(p,q),_=cv2.minAreaRect(np.c_[xs*cal.x,ys*cal.y].astype(np.float32));return min(p,q)
    if L<.35*min(short_side(a),short_side(b)):return False,f'shared edge too short ({L:.3g} {cal.unit})'
    if not (3<=_face_corners(a)<=8 and 3<=_face_corners(b)<=8):return False,'outline not face-like'
    u=a|b;sol=float(measure.regionprops(u.astype(np.uint8))[0].solidity)
    if sol<.78:return False,f'outlines together are not convex (solidity {sol:.2f})'
    v=ndi.gaussian_filter(np.asarray(img,np.float32),1.)
    crease=float(np.median(v[band]));inside=min(float(np.median(v[a&~band])),float(np.median(v[b&~band])))
    spread=float(np.std(v[u]))+1e-6
    if crease<inside-.8*spread:return False,'dark gap between outlines'
    return True,f'shared edge {L:.4g} {cal.unit}, convex union'

def facet_edge_3d(it,pid):
    """3D edge length of a multi-face particle from its face creases.
    2 faces: the cube is turned about the shared edge, which appears at ~full length.
    3 faces: the three creases meet at the visible corner; for a near-orthographic view
    L1^2 + L2^2 + L3^2 = 2 a^2 for the projected edges of a cube, so a = sqrt(sum/2)."""
    faces=it.facets.get(pid) or []
    if len(faces)<2:return np.nan,'',len(faces) or 1
    lab=it.labels==pid;masks=[polygon_mask(it.img.shape,f)&lab for f in faces if len(f)>=3]
    if len(masks)<2:return np.nan,'',1
    if abs(sum(int(m.sum()) for m in masks)-int(lab.sum()))>.2*max(1,int(lab.sum())):return np.nan,'faces changed',len(masks)
    # Rasterised polygons leave 1-2 px gaps along the creases: give every particle pixel to
    # its nearest face so neighbouring faces touch exactly along the crease.
    ys,xs=np.nonzero(lab);y0,y1,x0,x1=ys.min(),ys.max()+1,xs.min(),xs.max()+1
    d=np.stack([ndi.distance_transform_edt(~m[y0:y1,x0:x1]) for m in masks]);near=np.argmin(d,axis=0)
    sub=lab[y0:y1,x0:x1];masks=[np.zeros(lab.shape,bool) for _ in masks]
    for k,m in enumerate(masks):m[y0:y1,x0:x1]=sub&(near==k)
    lengths=[]
    for i in range(len(masks)):
        for j in range(i+1,len(masks)):
            L=crease_length(masks[i],masks[j],it.cal)
            if L>0:lengths.append(L)
    if len(masks)==2 and lengths:return lengths[0],'2 faces: shared edge',2
    if len(masks)>=3 and len(lengths)>=3:
        top=sorted(lengths)[-3:];return float(np.sqrt(sum(x*x for x in top)/2)),'3 faces: sqrt((L1²+L2²+L3²)/2)',3
    return (max(lengths) if lengths else np.nan),'faces: longest shared edge',len(masks)

def merge_face(it,keep,new,source='face merge'):
    """Merge outline `new` into particle `keep` as an additional face (undoable)."""
    faces=list(it.facets.get(keep) or [mask_polygon(it.labels==keep)])
    faces.append(mask_polygon(it.labels==new))
    lab=it.labels.copy();lab[lab==new]=keep
    record_edit(it,lab,f'{source}: particle {new} added as face {len(faces)} of particle {keep}',excluded=it.excluded-{new},manual=(it.manual-{new})|{keep},pending=it.pending_review-{new,keep})
    it.facets[keep]=faces;it.facets.pop(new,None);it.mask=it.labels>0
    measure_item(it,{keep,new})
    return len(faces)

def save_numbered_overlay(path,it,opt):
    from matplotlib.figure import Figure
    if it.labels is None or not is_pore_item(it):raise ValueError('Analyse a pore image first.')
    f=Figure(figsize=(opt['width'],opt['width']*it.raw.shape[0]/it.raw.shape[1]))
    try:
        draw_micrograph(f.add_axes([0,0,1,1]),it,'Overlay',{**opt,'ids':True})
        f.savefig(path,dpi=int(opt['dpi']),facecolor='white')
    finally:f.clear()


def append_pore_origin_tables(ws,d,it=None):
    """Append readable columns after the unchanged legacy columns; never move graph inputs."""
    if d.empty or not d['mode'].isin(PORE_MODES).any():return
    n=len(d.columns);pores=d['mode'].isin(PORE_MODES)
    groups=['sample','image','analysis_id','unit','mode','metric']
    bins=d.groupby(groups,sort=False,dropna=False).cumcount()+1
    units=list(d.loc[pores,'metric_unit'].unique());metrics=list(d.loc[pores,'metric'].unique())
    unit=str(units[0]) if len(units)==1 else 'See metric_unit'
    title='Estimated pore diameter (bin center)' if metrics==['Visible pore size'] else 'Pore metric (bin center)'
    def vals(series):return [v if yes else float('nan') for v,yes in zip(series,pores)]
    ws.cols=max(ws.cols,n+4+(3 if it is not None else 0))
    ws.from_list(n+1,vals(bins),lname='Bin number',comments='Histogram interval index, not an individual pore ID',axis='N')
    ws.from_list(n+2,vals(d.bin_center),lname=title,units=unit,comments='Center of interval; exact limits in bin_left and bin_right',axis='X')
    ws.from_list(n+3,vals(d['count']),lname='Number of pores in size range',units='pores',comments='Number of accepted pores in this interval',axis='Y')
    if it is not None:
        view=reporting_items([it],{'result_unit':str(d.unit.iloc[0]),'kind':'Histogram','metric':'ecd'})[0]
        r=accepted(view).sort_values('id')
        ws.from_list(n+5,r.id.astype(int).tolist(),lname='Pore ID (overlay label)',comments='Stable measured region ID; not a histogram bin',axis='N')
        ws.from_list(n+6,r.ecd.tolist(),lname='Individual estimated pore diameter',units=view.cal.unit,comments='Equivalent circular diameter of visible 2D opening; accepted pores only',axis='N')


def export_results(folder,items,opt):
    from matplotlib.figure import Figure
    folder=Path(folder);folder.mkdir(parents=True,exist_ok=True);frames=[];summaries=[];rodrows=[];profiles=[];ffts=[];radials=[];errors=[]
    def attempt(name,fn):
        try:fn()
        except Exception as e:errors.append(f'{name}: {e}')
    for i,it in enumerate(items):
        stem=f'{i+1:02d}_{Path(it.name).stem}';d=it.df.copy()
        if len(d) and not rod_mode(it):d=d.assign(image=it.name,sample=it.sample,mode=(it.applied or {}).get('mode',it.settings.mode),accepted=d.id.isin(accepted(it).id),excluded_by_hand=d.id.isin(it.excluded-set(edge_review_ids(it))),excluded_by_review=d.id.isin(it.excluded));d['inner_included']=d.id.isin(accepted(it).loc[accepted(it).inner_contrast_diameter.notna(),'id']);d['nearest_center_all_regions']=d['nearest_center'];d['nearest_center']=d.id.map(accepted(it).set_index('id')['nearest_center']);frames.append(d)
        if (it.applied or {}).get('mode') in TEM_MODES:
            for r in accepted(it).itertuples():
                if r.solidity<.85 or r.elongation>1.35:continue
                f,pr,_=tem_radial_profile(it,r);radials.extend(dict(image=it.name,particle_id=r.id,unit=it.cal.unit,normalized_radius=x,radius=x*r.ecd/2,intensity=y) for x,y in zip(f,pr))
        if (it.applied or {}).get('mode')==SPIKED:
            records=[]
            for row in accepted(it).itertuples():
                g=spike_geometry(it,row)
                if g:records.extend(dict(particle_id=row.id,spike_id=j+1,unit=it.cal.unit,included=(int(row.id),j+1) not in it.spike_excluded,**r) for j,r in enumerate(g[1]))
            pd.DataFrame(records).to_csv(folder/(stem+'_spikes.csv'),index=False)
        summaries.append(image_summary(it));rodrows.extend(dict(image=it.name,sample=it.sample,unit=it.cal.unit,aspect_ratio=rod_value(l,'aspect_ratio'),**l) for l in it.lines);ffts.extend(dict(image=it.name,**p) for p in it.fft_spots)
        for j,p in enumerate(it.profiles):profiles.extend(dict(image=it.name,profile=j+1,unit=it.cal.unit,distance=x,intensity=y) for x,y in zip(p['distance'],p['intensity']))
        if it.labels is not None:
            if not rod_mode(it):attempt(stem+'_accepted_mask',lambda:tifffile.imwrite(folder/(stem+'_accepted_mask.tif'),np.isin(it.labels,accepted(it).id).astype(np.uint8)*255))
            attempt(stem+'_labels',lambda:tifffile.imwrite(folder/(stem+'_labels.tif'),it.labels.astype(np.int32)))
            attempt(stem+'_mask',lambda:tifffile.imwrite(folder/(stem+'_mask.tif'),it.mask.astype(np.uint8)*255))
        def micro():
            f=Figure(figsize=(opt['width'],opt['width']*it.raw.shape[0]/it.raw.shape[1]));ax=f.add_axes([0,0,1,1]);draw_micrograph(ax,it,'Overlay',opt);f.savefig(folder/(stem+'_overlay.png'),dpi=int(opt['dpi']),facecolor='white');f.savefig(folder/(stem+'_overlay.tif'),dpi=int(opt['dpi']),facecolor='white')
        attempt(stem+'_overlay',micro)
        if is_pore_item(it) and it.labels is not None:
            for ext in ('png','tif'):
                attempt(stem+'_numbered_overlay.'+ext,lambda ext=ext:save_numbered_overlay(folder/(stem+'_numbered_overlay.'+ext),it,opt))
            attempt(stem+'_pore_ids.csv',lambda:accepted(it)[['id','ecd']].rename(columns={'id':'Pore ID','ecd':f'Estimated pore diameter ({it.cal.unit})'}).to_csv(folder/(stem+'_pore_ids.csv'),index=False))
        if it.lines:
            def rodfig():
                f=Figure(figsize=(opt['width'],opt['width']*it.raw.shape[0]/it.raw.shape[1]));draw_micrograph(f.add_axes([0,0,1,1]),it,'Rod segments',opt);f.savefig(folder/(stem+'_visible_segments.png'),dpi=int(opt['dpi']))
            attempt(stem+'_visible_segments',rodfig)
    particles=pd.concat(frames,ignore_index=True) if frames else pd.DataFrame(columns=COLUMNS+['image','sample','accepted','excluded_by_hand'])
    attempt('particles.csv',lambda:particles.to_csv(folder/'particles.csv',index=False));attempt('accepted.csv',lambda:particles[particles['accepted'].astype(bool)].to_csv(folder/'accepted.csv',index=False));attempt('rejected.csv',lambda:particles[~particles['accepted'].astype(bool)].to_csv(folder/'rejected.csv',index=False))
    if 'mode' in particles:
        attempt('visible_pores.csv',lambda:particles[particles['mode'].isin(PORE_MODES)].to_csv(folder/'visible_pores.csv',index=False))
    net_items=[it for it in items if morphology_mode(it)==FIBRILLAR]
    if net_items:
        attempt('network_summary.csv',lambda:network_summary_frame(net_items).to_csv(folder/'network_summary.csv',index=False))
        attempt('network_voids.csv',lambda:network_void_frame(net_items).to_csv(folder/'network_voids.csv',index=False))
    if 'mode' in particles:
        for mode,filename in ((PLATELET,'platelets.csv'),(FIBRILLAR,'network_branches.csv')):
            if (particles['mode']==mode).any():attempt(filename,lambda mode=mode,filename=filename:particles.loc[particles['mode']==mode].dropna(axis=1,how='all').to_csv(folder/filename,index=False))
    attempt('manual_lengths.csv',lambda:pd.DataFrame([r for r in rodrows if r.get('source')=='manual visible segment']).to_csv(folder/'manual_lengths.csv',index=False));attempt('rods.csv',lambda:pd.DataFrame(rodrows).to_csv(folder/'rod_segments.csv',index=False));attempt('accepted_rods.csv',lambda:pd.DataFrame([r for r in rodrows if r['status']=='accepted']).to_csv(folder/'accepted_rods.csv',index=False));attempt('profiles.csv',lambda:pd.DataFrame(profiles).to_csv(folder/'line_profiles.csv',index=False));attempt('fft_spots.csv',lambda:pd.DataFrame(ffts).to_csv(folder/'fft_spots.csv',index=False))
    attempt('TEM radial profiles.csv',lambda:pd.DataFrame(radials,columns=['image','particle_id','unit','normalized_radius','radius','intensity']).to_csv(folder/'tem_radial_profiles.csv',index=False))
    # Statistics and plots separated by unit and mode to prevent invalid pooling.
    scopes={};
    for index,it in enumerate(items):scopes.setdefault((it.cal.unit,(it.applied or {}).get('mode',it.settings.mode),index if is_pore_item(it) else -1),[]).append(it)
    fits=[];hrows=[];statsrows=[]
    for k,((unit,mode,pore_index),native_its) in enumerate(scopes.items(),1):
        col=rod_metric(opt) if mode=='Rods / needles' else opt['metric'];col=MORPH_METRICS[mode][0] if mode in MORPH_METRICS and col not in MORPH_METRICS[mode] else col;unit=distribution_unit(native_its,opt,col);its=reporting_items(native_its,{**opt,'result_unit':unit});groups=grouped_frames(its);
        if mode=='Rods / needles':
            col=rod_metric(opt);groups={}
            for it in its:
                vals=[rod_value(l,col) for l in it.lines if l['status']=='accepted'];groups.setdefault(it.sample,[]).extend(v for v in vals if np.isfinite(v))
            groups={name:pd.DataFrame({col:vals}) for name,vals in groups.items() if vals}
        allv=np.concatenate([d[col].dropna().to_numpy() for d in groups.values() if col in d]) if groups and any(col in d for d in groups.values()) else np.array([]);edges=histogram_edges(allv,opt['bins'])
        for sample,d in groups.items():
            if col not in d:continue
            v=d[col].dropna().to_numpy();cnt,_=np.histogram(v,bins=edges);
            name=its[0].sample if pore_index>=0 else sample;image=its[0].name if pore_index>=0 else '';metric=('Visible pore size' if pore_index>=0 else 'Particle size') if col=='ecd' else col
            hrows.extend(dict(scope=k,unit=unit,mode=mode,sample=name,image=image,metric=metric,start=a,end=b,center=(a+b)/2,count=c,percent=100*c/max(1,len(v))) for a,b,c in zip(edges[:-1],edges[1:],cnt));st=statistics(v);st['cluster_mean_CI95']=None if mode=='Rods / needles' else cluster_ci([accepted(it) for it in its if group_label(it)==sample],col);statsrows.append(dict(scope=k,mode=mode,unit=unit,sample=name,image=image,metric=metric,**st))
        def plot():
            f=Figure(figsize=(opt['width'],opt['height']),layout='constrained');ax=f.add_subplot(111);plotopt={**opt,'kind':'Rod lengths'} if mode=='Rods / needles' and opt['kind']=='Histogram' else opt;fits.extend(dict(scope=k,unit=unit,mode=mode,**v) for v in draw_plot(ax,native_its,{**plotopt,'result_unit':unit}));
            for ext in ('png','svg','pdf'):f.savefig(folder/f'plot_{k}.{ext}',dpi=int(opt['dpi']))
        attempt(f'plot_{k}',plot)
    # Authoritative histogram rows, including individual protrusions and both rod dimensions.
    tables=[];summ=[]
    for _,native_its in scopes.items():
        if not native_its:continue
        for o in export_plot_options(native_its[0],opt,opt.get('export_all_metrics',False)):
            try:tables.append(histogram_export_table(native_its,o))
            except ValueError:continue
    for index,it in enumerate(items):
        if rod_mode(it) or (it.applied or {}).get('mode') in (*TEM_PRIMARY,*MORPH_METRICS):
            for o in export_plot_options(it,opt,True):
                def extra_plot():
                    fig=Figure(figsize=(opt['width'],opt['height']),layout='constrained');draw_plot(fig.add_subplot(111),[it],o);metric=rod_metric(o) if rod_mode(it) else o['metric'];fig.savefig(folder/f'{index+1:02d}_{metric}_histogram.png',dpi=int(opt['dpi']))
                attempt('additional histogram',extra_plot)
    if tables:attempt('histogram.csv',lambda:pd.concat(tables,ignore_index=True).to_csv(folder/'histogram.csv',index=False))
    else:attempt('histogram.csv',lambda:pd.DataFrame(hrows).to_csv(folder/'histogram.csv',index=False))
    for it in items:
        for label,n,mean,sd,median in slide_summary_rows(it,opt):summ.append(dict(image=it.name,sample=it.sample,measurement=label,n=n,mean=mean,sd=sd,median=median))
    attempt('statistics.csv',lambda:pd.DataFrame(statsrows).to_csv(folder/'statistics.csv',index=False));attempt('measurement_summary.csv',lambda:pd.DataFrame(summ).to_csv(folder/'measurement_summary.csv',index=False))
    attempt('summary.json',lambda:(folder/'summary.json').write_text(json.dumps({'images':summaries,'plot':opt,'fits':fits,'statistics':statsrows,'history':[{'image':it.name,'events':it.history} for it in items]},indent=2,default=json_default),encoding='utf-8'))
    attempt('project',lambda:save_project(folder/'analysis.semproj',items,opt))
    if errors: (folder/'EXPORT_ERRORS.txt').write_text('\n'.join(errors),encoding='utf-8');raise RuntimeError('Some exports failed:\n'+'\n'.join(errors))
    return folder

def network_summary_frame(items):
    return pd.DataFrame([dict(image=it.name,sample=it.sample,length_unit=it.cal.unit,area_unit=it.cal.unit+'²',**it.cache.get('network_summary',{}),closed_void_count=len(it.cache.get('network_voids',[])),accepted_branches=len(accepted(it))) for it in items if morphology_mode(it)==FIBRILLAR])

def network_void_frame(items):
    rows=[it.cache.get('network_voids',pd.DataFrame(columns=['ID','Area','Diameter'])).assign(image=it.name,sample=it.sample,length_unit=it.cal.unit,area_unit=it.cal.unit+'²') for it in items if morphology_mode(it)==FIBRILLAR]
    return pd.concat(rows,ignore_index=True) if rows else pd.DataFrame()

def histogram_export_table(items,opt):
    if opt.get('kind')=='Rod length + width':
        parts=[];rods=[it for it in items if rod_mode(it)];others=[it for it in items if not rod_mode(it)]
        for group,kind in ((rods,'Rod lengths'),(rods,'Rod widths'),(others,'Histogram')):
            if group:
                try:parts.append(histogram_export_table(group,{**opt,'kind':kind}))
                except ValueError:pass
        if not parts:raise ValueError('No accepted measurements for selected histogram metrics.')
        return pd.concat(parts,ignore_index=True)
    rows=[];scopes={}
    for index,it in enumerate(items):scopes.setdefault((it.cal.unit,(it.applied or {}).get('mode',it.settings.mode),index if is_pore_item(it) else -1),[]).append(it)
    for (unit,mode,pore_index),its in scopes.items():
        pore_image=its[0].name if pore_index>=0 else ''
        col=rod_metric(opt) if mode=='Rods / needles' else opt['metric'];col=MORPH_METRICS[mode][0] if mode in MORPH_METRICS and col not in MORPH_METRICS[mode] else col;groups={}
        unit=distribution_unit(its,opt,col);its=reporting_items(its,{**opt,'result_unit':unit})
        if mode=='Rods / needles':
            for it in its:groups.setdefault(it.sample,[]).extend((rod_value(l,col),np.nan) for l in it.lines if l['status']=='accepted')
        else:
            if mode==SPIKED and col in ('spike_height','spike_width'):
                for it in its:groups.setdefault(it.sample,[]).extend((v,np.nan) for _,_,v in spike_values(it,col))
            for sample,d in grouped_frames(its).items():
                if mode==SPIKED and col in ('spike_height','spike_width'):continue
                if col in d:groups[its[0].sample if pore_image else sample]=list(zip(d[col],d['area']))
        groups={k:np.asarray(v,float).reshape(-1,2) for k,v in groups.items()};groups={k:v[np.isfinite(v[:,0])] for k,v in groups.items()};groups={k:v for k,v in groups.items() if len(v)}
        if not groups:continue
        edges=histogram_edges(np.concatenate([v[:,0] for v in groups.values()]),opt['bins'])
        for sample,v in groups.items():
            counts=np.histogram(v[:,0],edges)[0];area=np.histogram(v[:,0],edges,weights=v[:,1])[0] if np.isfinite(v[:,1]).all() else np.full(len(counts),np.nan);total=np.sum(area);ap=100*area/total if total>0 else np.full(len(counts),np.nan)
            for a,b,c,aa in zip(edges[:-1],edges[1:],counts,ap):rows.append(dict(sample=sample,image=pore_image,analysis_id=pore_index+1 if pore_index>=0 else 0,scale_x=its[0].cal.x if pore_image else np.nan,scale_y=its[0].cal.y if pore_image else np.nan,unit=unit,metric_unit=unit+'²' if col=='area' else unit if col in LENGTH_COLUMNS or col in ('length','width') else '°' if col in ('orientation_deg','angle') else 'dimensionless',mode=mode,metric=('Visible pore size' if mode in PORE_MODES else 'Particle size') if col=='ecd' else col,bin_left=a,bin_right=b,bin_center=(a+b)/2,count=int(c),number_percent=100*c/len(v),area_percent=aa,n=len(v)))
    if not rows:raise ValueError('No accepted measurements for the selected histogram metric.')
    return pd.DataFrame(rows)

def slide_summary_rows(it,opt):
    """Per-image accepted measurements only; independent display units for each metric."""
    rows=[]
    def add(label,values,unit):
        st=statistics(values);n=st['n'];factor=1.
        # A slide is a human-readable summary, not a numeric data file.
        if unit=='nm' and (opt.get('result_unit')=='µm' or (opt.get('result_unit')=='Automatic' and n and st['median']>=1000)):
            unit='µm';factor=.001
        def fmt(key):
            v=st.get(key,np.nan);return f'{v*factor:.4g}' if np.isfinite(v) else '—'
        rows.append((label+(f' ({unit})' if unit else ''),str(n),fmt('mean'),fmt('sd'),fmt('median')))
    unit=it.cal.unit
    mode=morphology_mode(it)
    if mode in MORPH_METRICS:
        d=accepted(it)
        keys=('platelet_length','platelet_width','aspect_ratio') if mode==PLATELET else ('branch_length','fibril_width','tortuosity')
        for key in keys:add(MORPH_LABELS[key],d[key] if key in d else [],unit if key in LENGTH_COLUMNS else '')
        if mode==FIBRILLAR:
            net=it.cache.get('network_summary',{});voids=it.cache.get('network_voids',pd.DataFrame())
            if net:
                rows.append(('Mask coverage (%)','—',f'{net["coverage"]:.4g}','—','—'));rows.append((f'Junctions / {unit}²','—',f'{net["junction_density"]:.4g}','—','—'))
                add('Closed void diameter',voids['Diameter'] if 'Diameter' in voids else [],unit)
        return rows
    if rod_mode(it):
        lines=[l for l in it.lines if l['status']=='accepted']
        for label,key,u in [('Rod length','length',unit),('Rod width','width',unit),('Aspect ratio','aspect_ratio','')]:add(label,[rod_value(l,key) for l in lines],u)
    elif (it.applied or {}).get('mode',it.settings.mode)=='HRTEM FFT':
        add('Lattice spacing',[r['spacing'] for r in it.fft_spots],unit)
    elif (it.applied or {}).get('mode',it.settings.mode)=='Profile / thickness':
        add('Line length',[float(np.asarray(r['distance'])[-1]) for r in it.profiles if len(r['distance'])],unit)
    else:
        d=accepted(it)
        def vals(key):return d[key] if key in d else []
        if (it.applied or {}).get('mode')!=SPIKED:
            add('Visible pore size' if is_pore_item(it) else 'Outer diameter' if (it.applied or {}).get('mode')==RING else 'Particle size',vals('ecd'),unit)
            add('Max. Feret diameter',vals('feret_max'),unit)
        if is_pore_item(it):
            add('Local width',vals('local_width'),unit)
            area=image_summary(it)['accepted_area_fraction_percent'];rows.append(('Pore area fraction (%)','—',f'{area:.4g}' if it.applied is not None else '—','—','—'))
        elif (it.applied or {}).get('mode')==SPIKED:
            for label,key in [('Main body','body_diameter'),('Overall diameter','overall_diameter')]:add(label,vals(key),unit)
            for label,key in [('Spike height','spike_height'),('Spike width','spike_width')]:add(label,[v for _,_,v in spike_values(it,key)],unit)
        elif (it.applied or {}).get('mode')=='TEM ring / core-rim':
            add('Inner contrast diameter',vals('inner_contrast_diameter'),unit);add('Apparent rim thickness',vals('apparent_rim_thickness'),unit)
        else:add('Aspect ratio',vals('aspect_ratio'),'')
    return rows


def export_plot_options(it,opt,all_metrics=False):
    base={**opt,'kind':'Histogram','title':''}
    mode=(it.applied or {}).get('mode',it.settings.mode)
    if mode==MIXED:return [{**base,'metric':k,**{a:'' for a in ('xmin','xmax','ymin','ymax')}} for k in MIXED_METRICS]
    if mode in MORPH_METRICS:
        keys=MORPH_METRICS[mode] if all_metrics else MORPH_METRICS[mode][:2]
        return [{**base,'metric':k,'weight':'Count' if mode==FIBRILLAR and base['weight']=='Area' else base['weight'],**{a:'' for a in ('xmin','xmax','ymin','ymax')}} for k in keys]
    if rod_mode(it):return [{**base,'kind':k,**{a:'' for a in ('xmin','xmax','ymin','ymax')}} for k in ('Rod lengths','Rod widths')]
    if mode==SPIKED and base['metric'] not in SPIKE_METRICS:base['metric']='overall_diameter'
    if mode not in (SPIKED,RING) and base['metric'] in (*SPIKE_METRICS,*TEM_METRICS):base['metric']='ecd'
    if mode==RING and base['metric'] in SPIKE_METRICS:base['metric']='ecd'
    if mode in TEM_PRIMARY and all_metrics:return [{**base,'kind':'Histogram','metric':k,'title':'','xmin':'','xmax':'','ymin':'','ymax':''} for k in TEM_PRIMARY[mode]]
    return [base]


def origin_histogram_graph(op,ws,d,opt):
    # Native numeric X/Y column graph using the exact bin centers and heights.
    weight=opt.get('weight','Count');key='number_percent' if weight=='Percent' else 'area_percent' if weight=='Area' and d.area_percent.notna().all() else 'count'
    metric=str(d.metric.iloc[0]);unit=str(d.metric_unit.iloc[0]);name=str(d['sample'].iloc[0])+' | '+('Outer diameter' if metric=='Particle size' and str(d['mode'].iloc[0])==RING else TEM_LABELS.get(metric,metric))
    graph=op.new_graph(template='column',lname=name);layer=graph[0]
    plot=layer.add_plot(ws,colx=int(d.columns.get_loc('bin_center')),coly=int(d.columns.get_loc(key)),type='c')
    layer.rescale()
    # Cosmetic API failures must not discard the native graph.
    try:
        from matplotlib.colors import to_rgb
        rgb=tuple(int(round(255*x)) for x in to_rgb(ROD_LENGTH_COLOR if metric=='length' else ROD_WIDTH_COLOR if metric=='width' else tem_color('ecd' if metric=='Particle size' else metric,opt) if str(d['mode'].iloc[0]) in TEM_PRIMARY else opt['color']))
        plot.color='#%02x%02x%02x'%rgb
    except Exception:pass
    try:
        plot.transparency=100*(1-opt.get('alpha',.72))
    except Exception:pass
    try:
        layer.axis('x').title=('Outer particle diameter' if metric=='Particle size' and str(d['mode'].iloc[0])==RING else TEM_LABELS.get(metric,metric.replace('_',' ').title()))+' ('+unit+')';layer.axis('y').title={'count':'Count','number_percent':'Number (%)','area_percent':'Area (%)'}[key]
    except Exception:pass
    return graph


def export_overlay_pptx(path,items,opt):
    from pptx import Presentation
    from pptx.util import Inches,Pt
    from matplotlib.figure import Figure
    from pptx.dml.color import RGBColor
    from pptx.enum.text import PP_ALIGN
    prs=Presentation();prs.slide_width=Inches(13.333);prs.slide_height=Inches(7.5)
    navy=RGBColor(25,40,62);muted=RGBColor(82,98,118)
    def text(slide,x,y,w,h,value,size,bold=False,color=navy):
        shape=slide.shapes.add_textbox(Inches(x),Inches(y),Inches(w),Inches(h));tf=shape.text_frame;tf.word_wrap=True;p=tf.paragraphs[0];p.text=value;p.font.size=Pt(size);p.font.bold=bold;p.font.color.rgb=color
        return shape
    for it in items:
        slide=prs.slides.add_slide(prs.slide_layouts[6]);text(slide,.35,.15,12.65,.62,it.sample,23,True)
        mode=(it.applied or {}).get('mode',it.settings.mode)
        text(slide,.35,.78,12.65,.65,f'{it.name} | {mode} | {it.cal.x:.5g} × {it.cal.y:.5g} {it.cal.unit}/px' + (' | Not analysed' if it.applied is None and not it.fft_spots and not it.profiles else ''),12,color=muted)
        h,w=it.raw.shape;ratio=w/h;dw=min(7.45,5.48*ratio);dh=dw/ratio;f=Figure(figsize=(dw,dh));draw_micrograph(f.add_axes([0,0,1,1]),it,'Rod segments' if rod_mode(it) else 'Overlay',{**opt,'ids':True} if is_pore_item(it) else opt);buf=io.BytesIO();f.savefig(buf,format='png',dpi=int(opt['dpi']),facecolor='white');buf.seek(0);slide.shapes.add_picture(buf,Inches(.38+(7.45-dw)/2),Inches(1.52+(5.48-dh)/2),width=Inches(dw),height=Inches(dh));f.clear()
        options=export_plot_options(it,opt,opt.get('export_all_metrics',False));
        if mode in TEM_PRIMARY and len(options)>1:
            mainkeys=('inner_contrast_diameter','apparent_rim_thickness') if mode==RING else ('body_diameter','spike_height');extra=[o for o in options if o['metric'] not in mainkeys];options=[o for o in options if o['metric'] in mainkeys]
        elif mode in MORPH_METRICS:extra=options[2:];options=options[:2]
        else:extra=options[2:] if rod_mode(it) else options[1:];options=options[:2] if rod_mode(it) else options[:1]
        plot_h=2.45;fig=Figure(figsize=(5.0,plot_h),layout='constrained')
        for j,o in enumerate(options):draw_plot(fig.add_subplot(1,len(options),j+1),[it],{**o,'font':8 if len(options)>1 else 10})
        hist=io.BytesIO();fig.savefig(hist,format='png',dpi=int(opt['dpi']),facecolor='white');hist.seek(0);slide.shapes.add_picture(hist,Inches(8.02),Inches(1.42),width=Inches(4.95),height=Inches(plot_h));fig.clear()
        text(slide,8.02,3.90,4.95,.35,'Accepted measurements',14,True)
        rows=slide_summary_rows(it,opt);cells=[('Measurement','n','Mean','SD','Median')]+rows
        table=slide.shapes.add_table(len(cells),5,Inches(8.02),Inches(4.27),Inches(4.95),Inches(min(.36,2.35/len(cells))*len(cells))).table
        for j,width in enumerate((2.05,.40,.83,.78,.89)):table.columns[j].width=Inches(width)
        for i,row in enumerate(cells):
            for j,value in enumerate(row):
                c=table.cell(i,j);c.text=str(value);c.margin_left=Inches(.055);c.margin_right=Inches(.055);c.margin_top=Inches(.045);c.margin_bottom=Inches(.045);c.fill.solid();c.fill.fore_color.rgb=navy if i==0 else RGBColor(239,243,248) if i%2 else RGBColor(250,251,253)
                par=c.text_frame.paragraphs[0];par.alignment=PP_ALIGN.LEFT if j==0 else PP_ALIGN.RIGHT;par.font.size=Pt(10 if j==0 else 10.5);par.font.bold=i==0;par.font.color.rgb=RGBColor(255,255,255) if i==0 else RGBColor(53,133,196) if rod_mode(it) and i==1 else RGBColor(220,138,55) if rod_mode(it) and i==2 else navy
                if i>0 and mode in TEM_PRIMARY:
                    metric_name=row[0].split(' (')[0];metric_key={'Outer diameter':'ecd','Inner contrast diameter':'inner_contrast_diameter','Apparent rim thickness':'apparent_rim_thickness','Main body':'body_diameter','Overall diameter':'overall_diameter','Spike height':'spike_height','Spike width':'spike_width'}.get(metric_name)
                    if metric_key:par.font.color.rgb=RGBColor.from_string(tem_text_color(metric_key,opt)[1:].upper())
        note='SD = sample standard deviation; — = unavailable. Values are per image, not pooled.'
        if rod_mode(it):note+=' Visible rod projections only; unverified and rejected proposals excluded.'
        elif is_pore_item(it):note+=' Visible surface openings only; not BET porosity.'
        elif mode==RING:note+=' Apparent contrast interfaces, not confirmed shell composition.'
        elif mode==SPIKED:note+=' Visible projected protrusions; not total 3D spike count.'
        elif mode==PLATELET:note+=' Projected outlines; hidden boundaries and 3D thickness not inferred.'
        elif mode==FIBRILLAR:note+=' Skeleton branches; mask-wide coverage and voids are not intrinsic porosity.'
        if not rod_mode(it) and set(edge_review_ids(it))&set(accepted(it).id):note+=' Includes user-accepted partial edge regions.'
        if it.cal.unit=='px':note+=' Uncalibrated: values are in pixels.'
        elif not it.cal.verified:note+=' Calibration requires verification.'
        text(slide,.38,7.03,12.6,.40,note,9,color=muted)
        for o in extra:
            sp=prs.slides.add_slide(prs.slide_layouts[6]);text(sp,.35,.2,12.65,.65,it.sample+' | '+TEM_LABELS.get(o['metric'],o['metric'].replace('_',' ').title()),23,True);g=Figure(figsize=(10,5.5),layout='constrained');draw_plot(g.add_subplot(111),[it],o);buf=io.BytesIO();g.savefig(buf,format='png',dpi=int(opt['dpi']),facecolor='white');buf.seek(0);sp.shapes.add_picture(buf,Inches(1.66),Inches(1.1),width=Inches(10),height=Inches(5.5));text(sp,.38,7.03,12.6,.40,note,9,color=muted)
    prs.save(path)

# -------- Lightweight standalone Tk workspace --------
LAUNCHED_FROM_AISIGHT = False
return_to_launcher = False

def run_gui(paths=()):
    global return_to_launcher
    return_to_launcher = False
    return launch_gui(paths)

def launch_gui(paths=(),project=None,smoke=False,back_smoke=False):
    import tkinter as tk
    from tkinter import ttk,filedialog,messagebox,colorchooser,simpledialog
    from matplotlib.figure import Figure
    from matplotlib.backends.backend_tkagg import FigureCanvasTkAgg,NavigationToolbar2Tk
    from aisight_theme import C, FONTS, apply_theme, build_header, style_text, style_toolbar, set_app_icon
    from origin_export import releases_origin, origin_begin, origin_end
    import tkinter.font as tkfont
    def microscopy_styles(root, size='Standard'):
        """Local ttk appearance; do not modify the shared AiSight theme or plot fonts."""
        st=ttk.Style(root); delta={'Compact':-1,'Standard':0,'Large':1}[size]; family=FONTS['ui'][0]
        def font(n,bold=False):return (family,n+delta,'bold' if bold else 'normal')
        st.configure('.',font=font(11))
        def button(name,bg,fg,border,hover,pressed,n=11,bold=True,pad=(8,5)):
            st.configure(name,font=font(n,bold),padding=pad,background=bg,foreground=fg,borderwidth=1,relief='raised',bordercolor=border,lightcolor='#ffffff' if bg.startswith('#f') else border,darkcolor=border,focuscolor='#5479aa',focusthickness=1)
            st.map(name,background=[('disabled','#eeeeee'),('pressed',pressed),('active',hover)],foreground=[('disabled','#959ca6'),('!disabled',fg)],bordercolor=[('disabled','#d9dde2'),('focus','#5479aa'),('active','#7895b5')],lightcolor=[('disabled','#eeeeee'),('pressed',border),('active',hover)],darkcolor=[('disabled','#d9dde2'),('pressed',border),('active','#7895b5')],relief=[('pressed','sunken'),('!pressed','raised')])
        button('TButton','#f0f4f9','#284970','#b9c8db','#e1eaf5','#c6d8ed',pad=(7,4))
        button('MicroscopyPrimary.TButton','#284970','white','#203b5a','#365b86','#213c5d',12,pad=(9,7))
        button('Accent.TButton','#284970','white','#203b5a','#365b86','#213c5d',12)
        button('MicroscopyExport.TButton','#edf3f9','#284970','#a9bfd7','#dde9f5','#c7d9ed',12,pad=(10,7))
        button('MicroscopyPowerpoint.TButton','#f8f0eb','#805039','#d4b7a4','#f0e0d6','#e6cbb9',12,pad=(10,7))
        button('MicroscopyView.TButton','#f0f4f9','#284970','#b9c8db','#e1eaf5','#c6d8ed')
        button('MicroscopyActiveView.TButton','#dce7f5','#284970','#7294be','#cddff3','#b8cee7')
        button('Header.TButton','#24344d','white','#40536f','#33476a','#263952',10,pad=(9,5))
        button('HeaderAccent.TButton','#284970','white','#52779d','#365b86','#213c5d',10,pad=(9,5))
        st.configure('TLabel',font=font(11));st.configure('Title.TLabel',font=font(13,True));st.configure('CardTitle.TLabel',font=font(12,True));st.configure('Hint.TLabel',font=font(10),foreground='#53667d');st.configure('Status.TLabel',font=font(10));st.configure('Header.TLabel',font=font(16,True));st.configure('HeaderSub.TLabel',font=font(10));st.configure('MicroscopyCal.TLabel',font=font(15,True));st.configure('MicroscopyLegend.TLabel',font=font(11,True));st.configure('MicroscopyDetail.TLabel',font=font(11));st.configure('MicroscopyExportTitle.TLabel',font=font(12,True),foreground='#284970')
        st.configure('TEntry',font=font(11),borderwidth=1,bordercolor='#b3c2d4',lightcolor='#f8fafc',darkcolor='#b3c2d4');st.configure('TCombobox',font=font(11),borderwidth=1,bordercolor='#b3c2d4',lightcolor='#f8fafc',darkcolor='#b3c2d4',arrowcolor='#284970')
        st.configure('TCheckbutton',font=font(11));st.configure('TRadiobutton',font=font(11));st.configure('Teach.TRadiobutton',font=font(12,True))
        st.configure('Treeview',font=font(11),rowheight=max(23,27+3*delta),bordercolor='#b9c8db');st.configure('Treeview.Heading',font=font(10,True),foreground='#34455a',relief='raised',borderwidth=1,bordercolor='#c7d2df',padding=(3,4))
        st.configure('Card.TFrame',bordercolor='#c4d0df',borderwidth=1,relief='solid');st.configure('TLabelframe',bordercolor='#c4d0df',borderwidth=1,relief='solid');st.configure('TLabelframe.Label',font=font(12,True),foreground='#284970')
        from aisight_theme import visible_scale_style
        visible_scale_style(root,'Microscopy.Horizontal.TScale')
        st.configure('TNotebook',bordercolor='#c4d0df',background='#e9edf3');st.configure('TNotebook.Tab',font=font(10,True),padding=(6,5),bordercolor='#b9c8db',background='#f0f4f9');st.map('TNotebook.Tab',background=[('selected','#dce7f5'),('active','#e1eaf5')],foreground=[('selected','#284970'),('!selected','#53667d')])
        root.option_add('*TCombobox*Listbox.font',font(11));root.option_add('*TCombobox.font',font(11));root.option_add('*TEntry.font',font(11))
        for name in ('TkDefaultFont','TkTextFont','TkMenuFont','TkHeadingFont'):tkfont.nametofont(name,root=root).configure(size=11+delta)
    def microscopy_feedback(root):
        # One delayed tooltip per window; class bindings also cover future dialogs.
        pending=[None]; popup=[None]; tip_window={}
        tips={'Analyse current image':'Run the selected analysis on the active image. Reanalysis replaces its previous detections.','Analyse all':'Run analysis for the included images.','Histogram → OriginPro':'Export histogram worksheets to OriginPro and release the connection.','Image + plots + stats → PowerPoint':'Create an independent presentation with micrographs and editable statistics tables.','Detach Origin':'Release the OriginPro automation connection.','Background / teach particles':'Preview background rejection and mark representative foreground and background.','Review edge / excluded regions…':'Inspect excluded regions and restore selected measurements without reanalysis.','Batch review…':'Preview and accept or reject multiple rod proposals together.','Find missed rods…':'Search for additional rods while preserving existing reviews.','Zoom calibration':'Magnify the original scale bar and confirm its physical length.','Labels':'Inspect individual segmented regions. Colors identify objects, not sizes.','Mask':'Inspect foreground versus background before measuring.','Overlay':'Inspect measured boundaries over the micrograph.','Original':'View the original image.','Split merged particle':'Draw across an incorrectly merged region.','Merge fragments':'Select adjacent regions belonging to one particle.','Apply size limits':'Filter measured results without modifying segmentation.','Undo':'Reverse the last supported correction.','Draw ROI':'Click vertices to choose a region of interest. Finish polygon applies it.','Subtract ROI':'Click vertices to exclude an area from the existing analysis region.','Finish polygon':'Apply the polygon currently being drawn.','Expand settings':'Give the settings notebook the full height of the left panel.','Quick filters':'Open size filters, background correction and other mode-specific controls.','Clear ROI':'Remove the selected analysis region; confirm if this would clear existing results.','Analyse current':'Run the current analysis without closing full-height settings.','Show samples':'Restore the sample list and analysis selector.'}
        def hide(e=None):
            if pending[0] is not None:
                try:root.after_cancel(pending[0])
                except tk.TclError:pass
                pending[0]=None
            if popup[0] is not None:
                try:popup[0].withdraw()
                except tk.TclError:pass
                popup[0]=None
        def enter(e):
            hide();w=e.widget
            if w.instate(['disabled']):w.configure(cursor='arrow');return
            w.configure(cursor='hand2');tip=tips.get(str(w.cget('text')))
            if not tip:return
            def show():
                pending[0]=None
                if not w.winfo_exists() or w.instate(['disabled']):return
                # v101: only if the pointer is still on this button; one reused window
                # (withdraw / deiconify) instead of creating and destroying a window each time.
                try:
                    if root.winfo_containing(root.winfo_pointerx(),root.winfo_pointery()) is not w:return
                except (tk.TclError,KeyError):return
                win=tip_window.get('win')
                if win is None or not win.winfo_exists():
                    win=tk.Toplevel(root);win.withdraw();win.wm_overrideredirect(True);win.wm_attributes('-topmost',True)
                    lab=tk.Label(win,justify='left',wraplength=320,bg='#f5f8fc',fg='#26364b',relief='solid',borderwidth=1,padx=8,pady=6);lab.pack()
                    tip_window.update(win=win,label=lab)
                tip_window['label'].configure(text=tip);win.update_idletasks()
                x=min(w.winfo_rootx(),w.winfo_screenwidth()-win.winfo_reqwidth()-8);y=w.winfo_rooty()+w.winfo_height()+4
                if y+win.winfo_reqheight()>w.winfo_screenheight():y=w.winfo_rooty()-win.winfo_reqheight()-4
                win.geometry(f'+{max(0,x)}+{max(0,y)}');win.deiconify();win.lift();popup[0]=win
            pending[0]=root.after(1100,show)
        root.bind_class('TButton','<Enter>',enter,add='+');root.bind_class('TButton','<Leave>',hide,add='+');root.bind_class('TButton','<ButtonPress-1>',hide,add='+')
    class Studio:
        def __init__(self,root):
            self.root=root;root.title('AiSight | SEM / TEM Microscopy Studio');root.geometry(f'{min(1500,root.winfo_screenwidth()-30)}x{min(900,root.winfo_screenheight()-70)}');root.minsize(1100,680)
            self.items=[];self.cur=None;self.opt=PLOT_DEFAULTS.copy();self.busy=False;self.cancel=threading.Event();self.q=queue.Queue();self.points=[];self.start=None;self.drag_artist=None;self.drag_text=None;self.selected=None;self.merge_id=None;self.brush=[];self.refreshing=False;self.jobs=[]
            self.mode=tk.StringVar(value=MODES[0]);self.view=tk.StringVar(value='Overlay');self.tool=tk.StringVar(value='Select');self.scope=tk.StringVar(value='Current image');self.status=tk.StringVar(value='Open TIFF images or a saved analysis project. Choose a preset, then Analyse.');self.live=tk.BooleanVar(value=False);self.pending=None
            self.svars={};self.cvars={};self.pvars={};self.size_labels={};self.sample=tk.StringVar();self.include=tk.BooleanVar(value=True)
            apply_theme(root);set_app_icon(root);microscopy_styles(root);microscopy_feedback(root)
            build_header(root,'SEM / TEM Studio','',
                         actions=[('+ Open images',self.open_images),('Open project',self.open_proj),('Save project',self.save_proj),('Export',self.export_menu),('EDX',lambda: __import__('sem_edx_studio').open_studio(root)),('Help',self.help)],
                         back=self.back if LAUNCHED_FROM_AISIGHT else None)
            # Export actions should be immediately recognizable, without changing the shared theme.
            exportbar=ttk.Frame(root,padding=(10,6),style='Card.TFrame');exportbar.pack(fill='x');exportactions=ttk.Frame(exportbar);exportactions.pack(side='left');exportoptions=ttk.Frame(exportbar);exportoptions.pack(side='right')
            self.workflow=tk.StringVar(value='Detect')
            for stage in ('Setup','Detect','Review','Results'):
                ttk.Radiobutton(exportactions,text=stage,value=stage,variable=self.workflow,command=self.change_workflow85).pack(side='left',padx=8)
            self.origin_button=ttk.Button(exportactions,text='Histogram → OriginPro',style='MicroscopyExport.TButton',command=self.origin)
            self.ppt_button=ttk.Button(exportactions,text='Image + plots + stats → PowerPoint',style='MicroscopyPowerpoint.TButton',command=self.powerpoint)
            self.export_scope=tk.StringVar(value='Included images')
            
            self.ui_size=tk.StringVar(value='Standard'); sizebox=ttk.Combobox(exportoptions,textvariable=self.ui_size,values=['Compact','Standard','Large'],width=10,state='readonly');ttk.Label(exportoptions,text='GUI text size').pack(side='left',padx=(10,2));sizebox.pack(side='left',padx=(4,0));sizebox.bind('<<ComboboxSelected>>',lambda e:self.resize_ui())
            self.export_layout=None
            def fit_export(e=None):
                wide=exportactions.winfo_reqwidth()+exportoptions.winfo_reqwidth()+24 <= root.winfo_width()
                if wide==self.export_layout:return
                self.export_layout=wide;exportactions.pack_forget();exportoptions.pack_forget()
                if wide:exportactions.pack(side='left');exportoptions.pack(side='right')
                else:exportactions.pack(anchor='w');exportoptions.pack(anchor='w',pady=(4,0))
            self.fit_export=fit_export;exportbar.bind('<Configure>',fit_export,add='+');root.after_idle(fit_export)
            ttk.Separator(root,orient='horizontal').pack(fill='x')
            ttk.Label(root,textvariable=self.status,style='Status.TLabel',wraplength=1400,padding=(8,5)).pack(side='bottom',fill='x')
            pane=ttk.Panedwindow(root,orient='horizontal');pane.pack(fill='both',expand=True,padx=5,pady=5)
            left=ttk.Frame(pane,width=320,style='Card.TFrame');mid=ttk.Frame(pane,width=650,style='Card.TFrame');right=ttk.Frame(pane,width=430,style='Card.TFrame');pane.add(left,weight=0);pane.add(mid,weight=3);pane.add(right,weight=1);mainpane=pane
            self.focus_image85=tk.BooleanVar(value=False)
            def toggle_image_focus():
                if self.focus_image85.get():
                    if str(right) in mainpane.panes():mainpane.forget(right)
                elif str(right) not in mainpane.panes():
                    mainpane.add(right,weight=1);self.root.after_idle(initial_split)
            ttk.Checkbutton(exportoptions,text='Focus image',variable=self.focus_image85,command=toggle_image_focus).pack(side='left',padx=5)
            self.toggle_image_focus85=toggle_image_focus
            for panel in (left,mid,right):panel.pack_propagate(False)
            def initial_split():
                w=mainpane.winfo_width();l=min(320,max(235,int(w*.20)));r=min(420,max(250,int(w*.26)))
                if w>740:
                    mainpane.sashpos(0,l)
                    if str(right) in mainpane.panes():mainpane.sashpos(1,w-r)
            root.after(100,initial_split)
            manager=ttk.Frame(left,padding=5,style='Card.TFrame');manager.pack(fill='x');self.manager_card=manager
            ttk.Label(manager,text='Images / samples',style='Title.TLabel').pack(anchor='w')
            tr=ttk.Frame(manager);tr.pack(fill='x');self.tree=ttk.Treeview(tr,columns=('sample','cal','n','status'),height=2,show='tree headings',selectmode='browse',displaycolumns=('sample','status'))
            self.tree.heading('#0',text='Image');self.tree.column('#0',width=125,minwidth=75);self.tree.heading('sample',text='Sample');self.tree.column('sample',width=95,minwidth=60);self.tree.heading('status',text='Status');self.tree.column('status',width=70,minwidth=50)
            sy=ttk.Scrollbar(tr,orient='vertical',command=self.tree.yview);self.tree.configure(yscrollcommand=sy.set);sy.pack(side='right',fill='y');self.tree.pack(fill='x',expand=True);self.tree.bind('<<TreeviewSelect>>',self.select_image)
            self.sample_options=tk.BooleanVar(value=False);self.sample_options_frame=ttk.Frame(manager)
            samplebar=ttk.Frame(manager);samplebar.pack(fill='x',pady=(3,0))
            ttk.Checkbutton(samplebar,text='Include',variable=self.include,command=self.commit_group).pack(side='left')
            ttk.Button(samplebar,text='Panel',command=self.gallery).pack(side='right')
            ttk.Checkbutton(samplebar,text='Manage',variable=self.sample_options,command=self.toggle_sample_options).pack(side='right',padx=3)
            row=ttk.Frame(self.sample_options_frame);row.pack(fill='x',pady=2);ttk.Label(row,text='Sample').pack(side='left');ttk.Entry(row,textvariable=self.sample,width=12).pack(side='left',fill='x',expand=True,padx=3);ttk.Button(row,text='Apply',command=self.commit_group).pack(side='right')
            ttk.Button(self.sample_options_frame,text='Remove image',command=self.remove_image).pack(fill='x')
            quick=ttk.LabelFrame(left,text='Analysis mode',padding=6);quick.pack(fill='x',padx=5,pady=(2,4));self.analysis_card=quick
            self.quick_mode=tk.StringVar(value='No image selected');ttk.Label(quick,textvariable=self.quick_mode,wraplength=280,style='Hint.TLabel').pack(fill='x')
            modebox=ttk.Combobox(quick,textvariable=self.mode,values=MODES,state='readonly');modebox.pack(fill='x',pady=3);modebox.bind('<<ComboboxSelected>>',lambda e:self.choose_preset())
            ttk.Button(quick,text='Analyse current image',style='MicroscopyPrimary.TButton',command=self.analyse_mode).pack(fill='x',pady=3)
            ttk.Button(quick,text='AiSight Vision…',style='MicroscopyPrimary.TButton',command=self.ai_settings84).pack(fill='x',pady=3)
            # Keep the mode and run controls above the notebook; move secondary options
            # into a full-height page instead of consuming the Detection viewport.
            self.book=ttk.Notebook(left)
            self.quickpage=self.scroll_tab(self.book,'Quick')
            quick=self.quickpage
            self.label(quick,'Analysis shortcuts')
            row=ttk.Frame(quick);row.pack(fill='x');ttk.Button(row,text='Analyse all',command=self.analyse_all).pack(side='left',fill='x',expand=True);ttk.Button(row,text='? Workflow',command=self.help).pack(side='right')
            self.pore_controls=ttk.Frame(quick);pr=self.pore_controls;ttk.Button(pr,text='Select surface',command=self.select_pore_surface).pack(side='left',fill='x',expand=True);ttk.Button(pr,text='Auto surface',command=lambda:self.quick_pores(True)).pack(side='left',fill='x',expand=True);ttk.Button(pr,text='?',width=3,command=self.pore_help).pack(side='right')
            ttk.Button(quick,text='Use manual outlines as mixed examples',command=self.mixed_teach).pack(fill='x',pady=3)
            ttk.Button(quick,text='Save example library',command=lambda:self.mixed_library(True)).pack(fill='x')
            ttk.Button(quick,text='Load example library',command=lambda:self.mixed_library(False)).pack(fill='x')
            ttk.Button(quick,text='Background / teach particles',command=self.background_dialog).pack(fill='x',pady=3)
            self.rod_quick=ttk.Frame(quick);ttk.Button(self.rod_quick,text='Rod detection settings…',command=self.rod_detection_dialog).pack(fill='x',pady=2);self.field(self.rod_quick,self.svars,'rod_strictness','Auto-accept strictness (%)',70.,slider=(0,100,5),callback=self.changed);ttk.Label(self.rod_quick,text='Higher = stricter. Orange rods still need review.',style='Hint.TLabel',wraplength=280).pack(fill='x');
            self.filters_open=tk.BooleanVar(value=False);self.filter_toggle=ttk.Checkbutton(quick,text='Size filters (min / max)',variable=self.filters_open,command=self.redraw_results);self.filter_toggle.pack(anchor='w');self.filter_panel=ttk.Frame(quick);self.filter_panel.pack(fill='x');quick=self.filter_panel
            self.field(quick,self.svars,'size_unit','Size units','nm',['nm','µm','px'])
            for key,title in [('min_size','Minimum particle size'),('max_size','Maximum particle size')]:
                row=ttk.Frame(quick);row.pack(fill='x',pady=2);self.svars[key]=tk.StringVar(value='0');self.size_labels[key]=ttk.Label(row,text=title);self.size_labels[key].pack(side='left');entry=ttk.Entry(row,textvariable=self.svars[key],width=10,font=(FONTS['ui'][0],12));entry.pack(side='right');entry.bind('<Return>',lambda e:self.quick_filter())
            buttons=ttk.Frame(quick);buttons.pack(fill='x',pady=(3,0));ttk.Button(buttons,text='Apply size limits',command=self.quick_filter).pack(side='left',fill='x',expand=True);ttk.Button(buttons,text='Reset (0 = off)',command=self.reset_size_filter).pack(side='right',padx=(3,0))
            self.quick_count=tk.StringVar(value='Limits filter results; they do not repair segmentation.');ttk.Label(quick,textvariable=self.quick_count,wraplength=280).pack(fill='x',pady=2)
            self.advanced_open=tk.BooleanVar(value=False);self.settings_focus=False;self.advanced_bar=ttk.Frame(left);self.advanced_bar.pack(fill='x',padx=5,pady=2);self.advanced_toggle=ttk.Checkbutton(self.advanced_bar,text='Advanced',variable=self.advanced_open,command=self.toggle_advanced);self.advanced_toggle.pack(side='left');self.focus_run_button=ttk.Button(self.advanced_bar,text='Analyse current',style='MicroscopyPrimary.TButton',command=self.analyse_mode);self.focus_button=ttk.Button(self.advanced_bar,text='Expand settings',command=self.focus_settings);self.focus_button.pack(side='right');self.book.pack(fill='both',expand=True)
            self.detect=self.scroll_tab(self.book,'Detection');self.calpage=self.scroll_tab(self.book,'Scale/ROI');self.plotpage=self.scroll_tab(self.book,'Plot');self.editpage=self.scroll_tab(self.book,'Tools');self.book.select(1);self.book.pack_forget()
            self.build_detection();self.build_cal();self.build_plot();self.build_edit()
            self.book.bind('<<NotebookTabChanged>>',self.settings_tab_changed,add='+')
            top=ttk.Frame(mid);top.pack(fill='x');ttk.Label(top,text='View').pack(side='left');box=ttk.Combobox(top,textvariable=self.view,values=['Overlay','Original','Full original','Processed','Mask','Markers','Labels','Rod segments','FFT'],state='readonly',width=13);box.pack(side='left',padx=3);box.bind('<<ComboboxSelected>>',lambda e:self.redraw_image());ttk.Label(top,text='Tool').pack(side='left');tool=ttk.Combobox(top,textvariable=self.tool,values=['Select','Exclude / restore','Auto add','Smart particle','Add rectangle','Add ellipse','Add polygon','Freehand particle','Add circle','Brush','Erase','Remove particles brush','Split line','Merge','ROI polygon','Exclude ROI polygon','Region polygon','Region rectangle','Region lasso','Region brush','Scale line','Measure length','Intensity profile','FFT ROI','FFT spot','Accept / reject rod'],state='readonly',width=17);tool.pack(side='left',padx=3);tool.bind('<<ComboboxSelected>>',lambda e:self.tool_choice());actions=ttk.Frame(mid,padding=(3,3));actions.pack(fill='x')
            manualbar=ttk.Frame(mid,padding=(3,2));manualbar.pack(fill='x',before=actions)
            manual_label=ttk.Label(manualbar,text='Manual particles:')
            self.manual_buttons=[]
            for title,t in [('Select','Select'),('Smart','Smart particle'),('Polygon','Add polygon'),('Freehand','Freehand particle'),('Rectangle','Add rectangle'),('Ellipse','Add ellipse'),('Circle','Add circle'),('Length','Measure length')]:
                b=ttk.Button(manualbar,text=title,command=lambda t=t:self.set_tool(t,'Overlay'));self.manual_buttons.append((b,t))
            manual_widgets=[manual_label]+[b for b,_ in self.manual_buttons]; manual_layout=[None]
            def fit_manual(e=None):
                available=max(1,manualbar.winfo_width()-6)
                widths=[w.winfo_reqwidth()+4 for w in manual_widgets]
                cols=len(widths)
                while cols>1 and sum(max(widths[c::cols]) for c in range(cols))>available:cols-=1
                if cols==manual_layout[0]:return
                manual_layout[0]=cols
                for w in manual_widgets:w.grid_forget()
                for c in range(len(widths)):manualbar.columnconfigure(c,weight=1 if c<cols else 0)
                for i,w in enumerate(manual_widgets):w.grid(row=i//cols,column=i%cols,sticky='ew',padx=2,pady=1)
            manualbar.bind('<Configure>',fit_manual,add='+');root.after_idle(fit_manual)
            removalbar=ttk.Frame(mid,padding=(3,1));removalbar.pack(fill='x',before=actions)
            b=ttk.Button(removalbar,text='Remove particles brush',command=lambda:self.set_tool('Remove particles brush','Overlay'));b.pack(side='left',padx=2);self.manual_buttons.append((b,'Remove particles brush'))
            ttk.Label(removalbar,text='Radius (px)').pack(side='left',padx=(8,2));ttk.Entry(removalbar,textvariable=self.brushsize,width=5).pack(side='left')
            ttk.Button(removalbar,text='−',width=3,command=lambda:self.adjust_brush(-5)).pack(side='left',padx=2);ttk.Button(removalbar,text='+',width=3,command=lambda:self.adjust_brush(5)).pack(side='left')
            ttk.Button(removalbar,text='Undo stroke',command=self.undo).pack(side='right',padx=2)
            # v101: drawing options on their own row (keeps narrow laptop layouts readable)
            optbar=ttk.Frame(mid,padding=(3,1));optbar.pack(fill='x',before=actions)
            self.sam_quick=tk.BooleanVar(value=True);self.snap_edges=tk.BooleanVar(value=True);self.merge_faces=tk.BooleanVar(value=True)
            ttk.Checkbutton(optbar,text='Snap to edges',variable=self.snap_edges).pack(side='left',padx=4)
            ttk.Checkbutton(optbar,text='Merge faces',variable=self.merge_faces).pack(side='left',padx=4)
            ttk.Checkbutton(optbar,text='Smart quick add',variable=self.sam_quick).pack(side='left',padx=4)
            ttk.Button(optbar,text='Find similar',command=self.find_similar_cmd).pack(side='right',padx=2)
            self.batchbar=ttk.Frame(mid,padding=(3,2));self.batchbar.pack(fill='x',before=actions)
            self.batch_count=tk.StringVar(value='0 pending')
            ttk.Label(self.batchbar,textvariable=self.batch_count).pack(side='left',padx=3)
            self.batch_accept=ttk.Button(self.batchbar,text='Accept all pending',style='MicroscopyPrimary.TButton',command=lambda:self.batch_apply_pending(True));self.batch_accept.pack(side='left',fill='x',expand=True,padx=2)
            self.batch_open=ttk.Button(self.batchbar,text='Batch review…',command=self.batch_particles_dialog);self.batch_open.pack(side='left',fill='x',expand=True,padx=2)
            self.batch_undo=ttk.Button(self.batchbar,text='Undo',command=self.undo);self.batch_undo.pack(side='right',padx=2)
            self.manual_help=tk.StringVar(value='Choose a manual tool; no automatic analysis required.')
            ttk.Label(mid,textvariable=self.manual_help,wraplength=620).pack(fill='x',before=actions)
            self.image_actions=actions;self.image_action_buttons=[]
            for title,fn in [('Draw particle',lambda:self.set_tool('Add polygon','Overlay')),('Freehand particle',lambda:self.set_tool('Freehand particle','Overlay')),('Zoom calibration',self.zoom_scale),('Draw ROI',lambda:self.start_roi_tool('ROI polygon')),('Subtract ROI',lambda:self.start_roi_tool('Exclude ROI polygon')),('Finish polygon',self.finish_polygon),('Clear ROI',self.clear_roi),('Undo',self.undo)]:
                b=ttk.Button(actions,text=title,command=fn);self.image_action_buttons.append(b)
            self.image_action_columns=None
            def fit_image_actions(e=None):
                available=actions.winfo_width()-6
                cols=6 if available>=max(b.winfo_reqwidth()+4 for b in self.image_action_buttons)*6 else 3 if available>=max(b.winfo_reqwidth()+4 for b in self.image_action_buttons)*3 else 2
                visible=[b for b in self.image_action_buttons if b.cget('text') in {'Setup':('Zoom calibration','Draw ROI','Subtract ROI','Finish polygon','Clear ROI','Undo'),'Detect':('Zoom calibration','Draw ROI','Finish polygon','Undo'),'Review':('Finish polygon','Undo'),'Results':('Finish polygon','Undo')}[self.workflow.get()]]
                if cols==self.image_action_columns:return
                self.image_action_columns=cols
                for b in self.image_action_buttons:b.grid_forget()
                for c in range(6):actions.columnconfigure(c,weight=1 if c<cols else 0,uniform='image_action' if c<cols else '')
                for i,b in enumerate(visible):b.grid(row=i//cols,column=i%cols,sticky='ew',padx=2,pady=1)
            self.fit_image_actions=fit_image_actions;actions.bind('<Configure>',fit_image_actions,add='+');root.after_idle(fit_image_actions)
            def roi_button_state(*_):
                active={'Draw ROI':'ROI polygon','Subtract ROI':'Exclude ROI polygon'}
                for b in self.image_action_buttons:
                    if b.cget('text') in active:b.configure(style='MicroscopyActiveView.TButton' if active[b.cget('text')]==self.tool.get() else 'TButton')
            self.tool.trace_add('write',roi_button_state)
            regionbar=ttk.Frame(mid,padding=(3,1));self.regionbar85=regionbar;self.region_options=None;self.region_artist=None
            for title,fn in [('Exclude region',lambda:self.start_region('Exclude')),('Restore region',lambda:self.start_region('Restore')),('Redo region edit',self.redo_region)]:
                ttk.Button(regionbar,text=title,command=fn).pack(side='left',fill='x',expand=True,padx=2)
            views=ttk.Frame(mid);views.pack(fill='x',pady=(3,2));self.view_buttons={}
            ttk.Checkbutton(views,text='Show IDs',variable=self.pvars['ids'],command=self.toggle_overlay_ids).pack(side='right',padx=3) 
            for title,fn in [('Original',lambda:self.set_view('Original')),('Mask',lambda:self.set_view('Mask')),('Labels',self.open_labels),('Overlay',lambda:self.set_view('Overlay'))]:
                b=ttk.Button(views,text=title,command=fn,style='MicroscopyView.TButton');b.pack(side='left',fill='x',expand=True,padx=2);self.view_buttons[title]=b
            self.view.trace_add('write',lambda *_:self.update_view_buttons());self.update_view_buttons()
            legend=ttk.Frame(mid,padding=(7,5),style='Card.TFrame');legend.pack(fill='x')
            calrow=ttk.Frame(legend);calrow.pack(fill='x');self.cal_status=tk.StringVar(value='Calibration: no image');self.cal_label=ttk.Label(calrow,textvariable=self.cal_status,wraplength=650,style='MicroscopyCal.TLabel',foreground='#284970');self.cal_label.pack(side='left',fill='x',expand=True)
            self.cal_detail=tk.StringVar();ttk.Label(legend,textvariable=self.cal_detail,style='MicroscopyDetail.TLabel',wraplength=650).pack(anchor='w')
            self.legend_rows=ttk.Frame(legend);self.legend_key=None;self.legend_open85=tk.BooleanVar(value=False);ttk.Checkbutton(calrow,text='Legend',variable=self.legend_open85,command=lambda:self.legend_rows.pack(fill='x') if self.legend_open85.get() else self.legend_rows.pack_forget()).pack(side='right')
            self.fig=Figure(figsize=(7,6),dpi=90);self.ax=self.fig.add_axes([.02,.02,.96,.96]);self.canvas=FigureCanvasTkAgg(self.fig,master=mid);self.canvas.get_tk_widget().pack(fill='both',expand=True);self.nav=NavigationToolbar2Tk(self.canvas,mid,pack_toolbar=False);self.nav.update();style_toolbar(self.nav);self.nav.pack(side='bottom',fill='x',before=self.canvas.get_tk_widget());self.install_home_reset();self.canvas.mpl_connect('button_press_event',self.press);self.canvas.mpl_connect('button_release_event',self.release);self.canvas.mpl_connect('motion_notify_event',self.motion)
            ttk.Label(right,text='Results / plot',style='Title.TLabel').pack(anchor='w',pady=3);self.size_definition=tk.StringVar(value='Particle size = diameter of a circle with the same projected area.');ttk.Label(right,textvariable=self.size_definition,wraplength=340).pack(anchor='w');rr=ttk.Frame(right);rr.pack(fill='x');sc=ttk.Combobox(rr,textvariable=self.scope,values=['Current image','Current sample','All compatible samples'],state='readonly',width=24);sc.pack(side='left',fill='x',expand=True);sc.bind('<<ComboboxSelected>>',lambda e:self.redraw_results());ttk.Button(rr,text='Detach plot',command=self.detach_plot).pack(side='right')
            unitrow=ttk.Frame(right);unitrow.pack(fill='x',pady=(2,0));ttk.Label(unitrow,text='Results units',font=FONTS['bold']).pack(side='left');self.result_units=tk.StringVar(value='Automatic');ub=ttk.Combobox(unitrow,textvariable=self.result_units,values=['Automatic','nm','µm'],state='readonly',width=12);ub.pack(side='right');ub.bind('<<ComboboxSelected>>',lambda e:self.change_result_units())
            review=ttk.Frame(right);self.review_bar=review;review.pack(fill='x',pady=3)
            for title,fn in [('Exclude / restore',lambda:self.set_tool('Exclude / restore','Overlay'))]:ttk.Button(review,text=title,command=fn).pack(side='left',fill='x',expand=True)
            ttk.Button(review,text='? Labels',command=self.labels_help).pack(side='left',padx=(3,0))
            self.edge_review_button=ttk.Button(right,text='Review edge / excluded regions…',command=self.edge_review_dialog);self.edge_review_button.pack(fill='x',pady=(0,3))
            self.label_help_button=ttk.Button(right,text='? How to use Labels',command=self.labels_help);# Help is available beside the correction tools; avoid a duplicate row.
            edits=ttk.Frame(right);self.particle_edits=edits;edits.pack(fill='x',pady=(0,3))
            for title,tool in [('Split merged particle','Split line'),('Merge fragments','Merge')]:ttk.Button(edits,text=title,command=lambda t=tool:self.set_tool(t,'Overlay')).pack(side='left',fill='x',expand=True,padx=2)
            self.nano_actions=ttk.Frame(right);ttk.Button(self.nano_actions,text='Nanoparticle detection / preview…',command=self.nano_setup).pack(fill='x');nr=ttk.Frame(self.nano_actions);nr.pack(fill='x');ttk.Button(nr,text='Find missed particles',command=self.nano_missed).pack(side='left',fill='x',expand=True);ttk.Button(nr,text='Analyse agglomerates',command=self.nano_agglomerates).pack(side='right',fill='x',expand=True)
            self.core_action=ttk.Button(right,text='Measure inner boundaries (keep particles)',command=self.inner_only);self.ring_actions=ttk.Frame(right);self.ring_outer_action=ttk.Button(self.ring_actions,text='Detect outer spheres',command=self.ring_redetect);self.ring_missed_action=ttk.Button(self.ring_actions,text='Find missed spheres',command=self.ring_missed);self.ring_outer_action.pack(side='left',fill='x',expand=True);self.ring_missed_action.pack(side='right',fill='x',expand=True,padx=(3,0));self.ring_setup_action=ttk.Button(right,text='Sphere detection / reference…',command=self.ring_setup);self.tem_metric_frame=ttk.Frame(right);self.tem_dashboard=True;self.tem_show_details=False;self.tem_metric=tk.StringVar(value=TEM_ALL);self.tem_metric_combo=ttk.Combobox(self.tem_metric_frame,textvariable=self.tem_metric,state='readonly',width=12);self.tem_metric_combo.pack(side='left',fill='x',expand=True);self.tem_metric_combo.bind('<<ComboboxSelected>>',lambda e:self.change_tem_metric());ttk.Button(self.tem_metric_frame,text='Review…',command=self.tem_feature_review).pack(side='right',padx=2);ttk.Button(self.tem_metric_frame,text='Stats…',command=self.tem_statistics_dialog).pack(side='right',padx=2)
            self.rod_tools=ttk.Frame(right);self.rod_tools.pack(fill='x');self.rod_plot=tk.StringVar(value='Rod length + width')
            metricrow=ttk.Frame(self.rod_tools);metricrow.pack(fill='x');metric=ttk.Combobox(metricrow,textvariable=self.rod_plot,values=['Rod lengths','Rod widths','Rod aspect ratios','Rod orientation','Rod length + width'],state='readonly');metric.pack(side='left',fill='x',expand=True);metric.bind('<<ComboboxSelected>>',lambda e:self.change_rod_plot())
            self.rod_units=self.result_units
            for titles in [[('Batch review…',self.batch_rod_dialog),('Find missed rods…',lambda:self.rod_detection_dialog(True))],[('Review table',self.rod_table),('Next uncertain',self.next_rod),('?',self.rod_help)],[('Accept & next',lambda:self.review_and_next('accepted')),('Exclude & next',lambda:self.review_and_next('rejected'))],[('Draw rod',lambda:self.set_tool('Measure length','Rod segments')),('Measure width',lambda:self.set_tool('Rod width','Rod segments')),('Edit endpoints',lambda:self.set_tool('Rod endpoints','Rod segments'))]]:
                row=ttk.Frame(self.rod_tools);row.pack(fill='x');[ttk.Button(row,text=t,command=f).pack(side='left',fill='x',expand=True) for t,f in titles]
            self.rod_tools.pack_forget()
            self.review_status=tk.StringVar(value='Inspect final labels before using the histogram.');self.review_status_label=ttk.Label(right,textvariable=self.review_status,wraplength=360,style='Hint.TLabel');self.review_status_label.pack(fill='x',pady=2)
            self.morph_result_controls=ttk.Frame(right);ttk.Label(self.morph_result_controls,text='Distribution',style='CardTitle.TLabel').pack(side='left');self.morph_metric=tk.StringVar();self.morph_combo=ttk.Combobox(self.morph_result_controls,textvariable=self.morph_metric,state='readonly',width=22);self.morph_combo.pack(side='left',fill='x',expand=True,padx=4);self.morph_combo.bind('<<ComboboxSelected>>',lambda e:self.change_morph_metric())
            self.result_shortcuts85=ttk.Frame(right);ttk.Button(self.result_shortcuts85,text='AI Plot Styling',command=lambda:__import__('ai_plot_studio').open_studio(self.root,self.pfig)).pack(side='left',fill='x',expand=True);ttk.Button(self.result_shortcuts85,text='Export…',command=self.export_menu).pack(side='left',fill='x',expand=True,padx=3)
            self.last_results_mode=None;self.results_pane=ttk.Panedwindow(right,orient='vertical');self.results_pane.pack(fill='both',expand=True);plotframe=ttk.Frame(self.results_pane);readframe=ttk.Frame(self.results_pane);self.results_pane.add(plotframe,weight=1);self.results_pane.add(readframe,weight=1);self.pfig=Figure(figsize=(4,2.1),dpi=90,layout='constrained');self.pax=self.pfig.add_subplot(111);self.pcanvas=FigureCanvasTkAgg(self.pfig,master=plotframe);self.pcanvas.get_tk_widget().pack(fill='both',expand=True)
            sumframe=ttk.Frame(readframe);self.summary_frame=sumframe;sumframe.pack(fill='x');self.summary=tk.Text(sumframe,height=3 if root.winfo_screenheight()<950 else 5,width=32,wrap='word');style_text(self.summary);self.summary.configure(font=(FONTS['ui'][0],11));self.summary.tag_configure('key_measurement',foreground='#284970',font=(FONTS['ui'][0],12,'bold'));ss=ttk.Scrollbar(sumframe,orient='vertical',command=self.summary.yview);self.summary.configure(yscrollcommand=ss.set);ss.pack(side='right',fill='y');self.summary.pack(side='left',fill='x',expand=True);self.summary.configure(state='disabled')
            self.rod_stats_frame=ttk.Frame(readframe);self.rod_stats_text=[]
            for j,(title,col) in enumerate((('Length statistics',ROD_LENGTH_COLOR),('Width statistics',ROD_WIDTH_COLOR))):
                pane=ttk.Frame(self.rod_stats_frame);pane.grid(row=0,column=j,sticky='nsew',padx=2);self.rod_stats_frame.columnconfigure(j,weight=1);ttk.Label(pane,text=title,foreground=col,font=FONTS['bold']).pack(anchor='w');table=ttk.Treeview(pane,columns=('stat','val'),show='headings',height=4);table.heading('stat',text='Statistic');table.heading('val',text='Value');table.column('stat',width=70);table.column('val',width=95);table.pack(fill='x');self.rod_stats_text.append(table)
            self.tem_results_nav=ttk.Frame(readframe);self.tem_stats_title=tk.StringVar(value='Current image statistics');ttk.Label(self.tem_results_nav,textvariable=self.tem_stats_title,style='Hint.TLabel').pack(side='left');self.tem_details_button=ttk.Button(self.tem_results_nav,text='Measurements…',command=self.toggle_tem_details);self.tem_details_button.pack(side='right');self.tem_stats_frame=ttk.Frame(readframe);self.tem_stats_tree=ttk.Treeview(self.tem_stats_frame,columns=('metric','n','mean','median','sd'),show='headings',height=4);
            for k,t,w in [('metric','Measurement',132),('n','n',32),('mean','Mean',82),('median','Median',82),('sd','SD',75)]:self.tem_stats_tree.heading(k,text=t);self.tem_stats_tree.column(k,width=w,minwidth=25,anchor='center',stretch=True)
            self.tem_stats_tree.pack(fill='both',expand=True);sb=ttk.Scrollbar(self.tem_stats_frame,orient='vertical',command=self.tem_stats_tree.yview);self.tem_stats_tree.configure(yscrollcommand=sb.set);sb.pack(side='right',fill='y',before=self.tem_stats_tree);
            tt=ttk.Frame(readframe);self.individual_frame=tt;tt.pack(fill='both',expand=True);self.table=ttk.Treeview(tt,columns=('id','ecd','feret','shape','state'),show='headings',height=8);[ (self.table.heading(k,text=t),self.table.column(k,width=w,anchor='center')) for k,t,w in [('id','ID',35),('ecd','Particle size',115),('feret','Feret',75),('shape','Shape',100),('state','State',80)]];sy=ttk.Scrollbar(tt,orient='vertical',command=self.table.yview);self.table.configure(yscrollcommand=sy.set);self.table.pack(side='left',fill='both',expand=True);sy.pack(side='right',fill='y');self.table.bind('<<TreeviewSelect>>',self.table_select)
            root.after(220,self.ensure_plot_space)
            root.bind('<Control-z>',lambda e:self.undo());root.bind('<Escape>',lambda e:self.clear_points());self.canvas.get_tk_widget().bind('<Return>',lambda e:self.finish_polygon() if self.tool.get()=='Add polygon' and len(self.points)>=3 else None);self.canvas.mpl_connect('scroll_event',self.wheel_zoom);root.protocol('WM_DELETE_WINDOW',self.close)
            self.install_action_icons();self.configure_control_states();self.redraw();self.change_workflow85();
            if project:self.load_project_file(project)
            if paths:self.open_images(paths)
            if smoke=='style':
                def run_style_test():
                    try:self.smoke_style()
                    except Exception:
                        traceback.print_exc();root.destroy();raise SystemExit(1)
                root.after(500,run_style_test)
            elif smoke in ('v92','v93','v94','v96'):root.after(500,self.smoke_v92)
            elif smoke=='v90':root.after(500,self.smoke_v90)
            elif smoke=='v85':root.after(500,self.smoke_v85)
            elif smoke=='v81':root.after(500,self.smoke_v81)
            elif smoke=='v66':root.after(500,self.smoke_v66)
            elif smoke=='v65':root.after(500,self.smoke_v65)
            elif smoke=='v63':root.after(500,self.smoke_v63)
            elif smoke=='export':root.after(500,self.smoke_export)
            elif smoke=='v57':root.after(500,self.smoke_v57)
            elif smoke=='rod':root.after(500,self.smoke_rod)
            elif smoke=='pore':root.after(1000,self.smoke_pore)
            elif smoke=='background':root.after(1000,self.smoke_background)
            elif smoke=='quick':root.after(1000,self.smoke_quick)
            elif smoke:root.after(1000,self.smoke_run)
            if back_smoke:root.after(300,self.back)
        def install_action_icons(self):
            from PIL import Image,ImageDraw,ImageTk
            specs={'Histogram → OriginPro':('chart','#315f8e'),'Image + plots + stats → PowerPoint':('slide','#a35b37'),'Detach Origin':('detach','#53667d'),'Analyse current image':('play','#ffffff'),'Zoom calibration':('ruler','#284970'),'Background / teach particles':('contrast','#284970'),'Review edge / excluded regions…':('review','#284970'),'Batch review…':('review','#284970'),'Split merged particle':('split','#284970'),'Merge fragments':('merge','#284970')}
            self.action_icons={}
            def icon(kind,c):
                im=Image.new('RGBA',(48,48));d=ImageDraw.Draw(im)
                if kind=='chart':
                    d.line([(6,5),(6,40),(43,40)],fill=c,width=4)
                    for x,y in [(13,26),(24,17),(35,8)]:d.rectangle((x,y,x+6,36),fill=c)
                elif kind=='slide':
                    d.rounded_rectangle((5,5,43,33),radius=2,outline=c,width=4);d.line([(24,33),(24,43)],fill=c,width=4);d.line([(14,43),(34,43)],fill=c,width=4);d.line([(11,26),(20,16),(26,21),(37,12)],fill=c,width=3)
                elif kind=='play':d.polygon([(12,6),(39,24),(12,42)],fill=c)
                elif kind=='ruler':
                    d.rounded_rectangle((4,13,44,34),radius=3,outline=c,width=3)
                    for x in range(11,42,8):d.line([(x,14),(x,24 if x%16==11 else 20)],fill=c,width=3)
                elif kind=='contrast':d.ellipse((5,5,43,43),outline=c,width=3);d.pieslice((5,5,43,43),90,270,fill=c)
                elif kind=='review':d.ellipse((6,6,31,31),outline=c,width=4);d.line([(27,27),(43,43)],fill=c,width=5)
                elif kind=='detach':d.line([(7,24),(19,24)],fill=c,width=4);d.line([(29,24),(41,24)],fill=c,width=4);d.line([(19,12),(29,36)],fill=c,width=4)
                elif kind=='split':d.ellipse((5,5,43,43),outline=c,width=3);d.line([(24,3),(24,45)],fill=c,width=3)
                elif kind=='merge':d.ellipse((4,10,29,36),outline=c,width=3);d.ellipse((19,10,44,36),outline=c,width=3)
                return ImageTk.PhotoImage(im.resize((16,16),Image.Resampling.LANCZOS),master=self.root)
            def walk(w):
                for child in w.winfo_children():
                    if isinstance(child,ttk.Button):
                        name=str(child.cget('text'))
                        if name in specs:
                            if name not in self.action_icons:self.action_icons[name]=icon(*specs[name])
                            child.configure(image=self.action_icons[name],compound='left')
                    walk(child)
            walk(self.root)
        def toggle_sample_options(self):
            if self.sample_options.get():self.sample_options_frame.pack(fill='x')
            else:self.sample_options_frame.pack_forget()
        def focus_settings(self):
            self.settings_focus=not self.settings_focus
            if self.settings_focus:
                self.manager_card.pack_forget();self.analysis_card.pack_forget();self.advanced_open.set(True);self.book.pack(fill='both',expand=True);self.focus_button.configure(text='Show samples');self.advanced_toggle.pack_forget();self.focus_run_button.pack(side='left',fill='x',expand=True,padx=(0,3));self.configure_control_states()
            else:
                self.manager_card.pack(fill='x',before=self.advanced_bar);self.analysis_card.pack(fill='x',padx=5,pady=(2,4),before=self.advanced_bar);self.focus_button.configure(text='Expand settings');self.focus_run_button.pack_forget();self.advanced_toggle.pack(side='left')
        def toggle_advanced(self):
            if self.advanced_open.get():self.book.pack(fill='both',expand=True)
            else:
                self.book.pack_forget()
                if self.settings_focus:self.focus_settings()
        def resize_ui(self):
            microscopy_styles(self.root,self.ui_size.get())
            delta={'Compact':-1,'Standard':0,'Large':1}[self.ui_size.get()]
            self.summary.configure(font=(FONTS['ui'][0],11+delta));self.summary.tag_configure('key_measurement',font=(FONTS['ui'][0],12+delta,'bold'))
            # Explicit ttk widget fonts (including inputs and popup labels) retain their relative hierarchy.
            def walk(w):
                for child in w.winfo_children():
                    if isinstance(child,(ttk.Label,ttk.Entry,ttk.Combobox,ttk.Button)):
                        f=child.cget('font') if 'font' in child.keys() else ''
                        if f:
                            base=getattr(child,'_microscopy_base_font',None)
                            if base is None:
                                base=tkfont.Font(root=self.root,font=f).actual();child._microscopy_base_font=base
                            child.configure(font=(base['family'],max(8,base['size']+delta),base['weight'],base['slant']))
                    walk(child)
            walk(self.root)
            self.root.update_idletasks();self.fit_export();self.fit_image_actions();self.root.after_idle(self.ensure_plot_space)
        def update_view_buttons(self):
            v=self.view.get();v='Overlay' if v=='Rod segments' else 'Original' if v=='Full original' else v
            for key,b in self.view_buttons.items():b.configure(style='MicroscopyActiveView.TButton' if key==v else 'MicroscopyView.TButton')
        def configure_control_states(self):
            # Only disable actions whose documented prerequisites are unequivocally absent.
            image_actions={'Analyse current','Analyse current image','Analyse all','Background / teach particles','Zoom calibration','Apply size limits','Reset (0 = off)','Remove','Remove image','Panel','Apply','Select surface','Auto surface','Rod detection settings…','Review edge / excluded regions…','Exclude / restore','Split merged particle','Merge fragments','Batch review…','Find missed rods…','Review table','Next uncertain','Accept & next','Exclude & next','Draw rod','Measure width','Edit endpoints','Finish polygon','Draw ROI','Subtract ROI','Draw ROI polygon','Subtract ROI polygon','Clear ROI','Confirm detected scale bar','Draw on full image','Draw rectangular FFT ROI','Undo','Histogram → OriginPro','Image + plots + stats → PowerPoint'}
            image_actions.update({'Exclude region','Restore region','Redo region edit','AiSight Vision…'})
            review_actions={'Exclude region','Restore region','Redo region edit','Review edge / excluded regions…','Exclude / restore','Split merged particle','Merge fragments','Batch review…','Review table','Next uncertain','Accept & next','Exclude & next','Measure width','Edit endpoints'}
            def visit(w):
                for child in w.winfo_children():
                    if isinstance(child,tk.Toplevel):continue
                    if isinstance(child,ttk.Button):
                        name=str(child.cget('text'))
                        if name in image_actions:
                            enabled=self.cur is not None and (name not in review_actions or self.cur.applied is not None)
                            if name=='Clear ROI':enabled=enabled and self.cur.roi is not None
                            if morphology_mode(self.cur)==FIBRILLAR and name in ('Split merged particle','Merge fragments','Review edge / excluded regions…'):enabled=False
                            if name in ('Exclude region','Restore region','Redo region edit'):enabled=enabled and self.cur.labels is not None and not rod_mode(self.cur)
                            child.state(['!disabled'] if enabled else ['disabled'])
                    visit(child)
            visit(self.root)
        def scroll_tab(self,book,title):
            outer=ttk.Frame(book);book.add(outer,text=title);canvas=tk.Canvas(outer,highlightthickness=0,bg=C['card']);sy=ttk.Scrollbar(outer,orient='vertical',command=canvas.yview);canvas.configure(yscrollcommand=sy.set);sy.pack(side='right',fill='y');canvas.pack(side='left',fill='both',expand=True);inside=ttk.Frame(canvas,padding=8);window=canvas.create_window((0,0),window=inside,anchor='nw');inside.bind('<Configure>',lambda e:canvas.configure(scrollregion=canvas.bbox('all')));canvas.bind('<Configure>',lambda e:canvas.itemconfigure(window,width=e.width));
            def wheel(e):canvas.yview_scroll(-1 if e.delta>0 else 1,'units')
            def on_enter(e):canvas.bind_all('<MouseWheel>',wheel)
            def on_leave(e):canvas.unbind_all('<MouseWheel>')
            outer.bind('<Enter>',on_enter);outer.bind('<Leave>',on_leave);canvas.bind('<Button-4>',lambda e:canvas.yview_scroll(-1,'units'));canvas.bind('<Button-5>',lambda e:canvas.yview_scroll(1,'units'));inside._settings_canvas=canvas;inside._settings_page=outer;return inside
        def settings_tab_changed(self,e=None):
            if self.book.select()==str(self.quickpage._settings_page):
                self.filters_open.set(True);self.redraw_results()
        def open_settings_page(self,page):
            self.advanced_open.set(True);self.toggle_advanced();self.book.select(page._settings_page)
            if page is self.quickpage:
                self.filters_open.set(True);self.redraw_results()
        def start_roi_tool(self,tool):
            if not self.guard():return
            # Pan/zoom captures matplotlib mouse events; explicitly release it.
            if self.nav.mode:
                if 'pan' in str(self.nav.mode).lower():self.nav.pan()
                elif 'zoom' in str(self.nav.mode).lower():self.nav.zoom()
            self.set_tool(tool,'Original')
            self.status.set('Drag a rectangle over the lattice fringes for FFT analysis.' if tool=='FFT ROI' else 'Click the polygon vertices on the image, then Finish polygon. Esc cancels the drawing.')
        def jump_settings_section(self,page,title):
            self.open_settings_page(page);self.root.update_idletasks()
            for w in page.winfo_children():
                if isinstance(w,ttk.Label) and w.cget('text')==title:
                    canvas=page._settings_canvas;bounds=canvas.bbox('all')
                    if bounds:canvas.yview_moveto(max(0,w.winfo_y()-5)/max(1,bounds[3]-bounds[1]))
                    break
        def label(self,p,text):ttk.Label(p,text=text,style='Title.TLabel').pack(anchor='w',pady=(10,4))
        def field(self,p,store,key,text,value,choices=None,slider=None,callback=None):
            if isinstance(value,bool):v=tk.BooleanVar(value=value);ttk.Checkbutton(p,text=text,variable=v,command=callback).pack(anchor='w',pady=2)
            else:
                v=tk.StringVar(value=str(value));r=ttk.Frame(p);r.pack(fill='x',pady=2);ttk.Label(r,text=text,wraplength=145).pack(side='left',anchor='w');
                if choices:
                    e=ttk.Combobox(r,textvariable=v,values=choices,state='readonly',width=16);e.pack(side='right',fill='x',expand=True,padx=(4,0));
                    if callback:e.bind('<<ComboboxSelected>>',lambda e:callback())
                else:
                    e=ttk.Entry(r,textvariable=v,width=10);e.pack(side='right',padx=(3,0));
                    if callback:e.bind('<Return>',lambda e:callback());e.bind('<FocusOut>',lambda e:callback())
                if slider:
                    lo,hi,step=slider
                    def change(val):
                        if self.refreshing:return
                        z=round(float(val)/step)*step;v.set(f'{z:.5g}');
                        if callback:callback()
                    sc=ttk.Scale(p,from_=lo,to=hi,orient='horizontal',command=change);sc.set(float(value));sc.pack(fill='x');
                    def sync(*_):
                        try:
                            x=float(v.get());old=self.refreshing;self.refreshing=True;sc.set(x);self.refreshing=old
                        except (ValueError,tk.TclError):pass
                    v.trace_add('write',sync)
            store[key]=v;return v
        def build_detection(self):
            p=self.detect
            jump=ttk.Frame(p._settings_page,padding=(3,2));jump.pack(side='top',fill='x',before=p._settings_canvas)
            ttk.Label(jump,text='Jump to').pack(side='left')
            section=ttk.Combobox(jump,values=['Image processing','Mask and separation','Crowded SEM nanoparticles','TEM core / rim','TEM spiked particles','Rod proposals'],state='readonly',width=15);section.set('Image processing');section.pack(side='left',fill='x',expand=True,padx=3);section.bind('<<ComboboxSelected>>',lambda e:self.jump_settings_section(p,section.get()))
            self.detection_jump=section
            self.label(p,'Advanced detection');ttk.Button(p,text='Reset selected preset',command=self.choose_preset).pack(fill='x',pady=3)
            ttk.Checkbutton(p,text='Live preview (replaces edits)',variable=self.live).pack(anchor='w')
            self.label(p,'Image processing');s=Settings(); fields=[('polarity','Foreground',['Bright','Dark'],None),('threshold','Threshold method',['Otsu','Li','Triangle','Yen','Isodata','Local','Sauvola','Manual'],None),('sensitivity','Sensitivity',None,(-.3,.3,.01)),('manual_threshold','Manual threshold',None,(0,1,.01)),('local_block','Local block (px)',None,None),('low_ratio','Hysteresis ratio',None,(0,1,.02)),('denoise','Denoising',['Gaussian','Median','Bilateral','None'],None),('smooth','Smoothing radius',None,(0,10,.2)),('background_method','Background method',['Top hat','Gaussian'],None),('background','Background radius (0 off)',None,(0,150,1)),('clahe','CLAHE contrast',None,None)]
            for k,t,c,sl in fields:self.field(p,self.svars,k,t,getattr(s,k),c,sl,self.changed)
            self.label(p,'Mask and separation');fields=[('opening','Opening (px)',None,(0,12,1)),('closing','Closing (px)',None,(0,18,1)),('holes','Fill holes (-1 all; 0 none)',None,None),('split','Watershed split',None,None),('seed_depth','Marker depth (px)',None,(.5,40,.5)),('seed_spacing','Marker spacing (px)',None,(1,90,1)),('edge_weight','Gradient weight',None,(0,1,.02)),('exclude_edge','Exclude edge-cut objects',None,None),('area_unit','Area limits',['px²','nm²'],None),('min_area','Minimum area',None,None),('max_area','Maximum (0 off)',None,None),('min_solidity','Minimum solidity',None,(0,1,.02)),('max_aspect','Maximum aspect (0 off)',None,None)]
            for k,t,c,sl in fields:self.field(p,self.svars,k,t,getattr(s,k),c,sl,self.changed)
            self.label(p,'Platelet / network')
            self.field(p,self.svars,'platelet_min_aspect','Min platelet L/W',s.platelet_min_aspect,slider=(1,8,.1),callback=self.changed)
            self.field(p,self.svars,'network_min_branch_px','Min branch length (px)',s.network_min_branch_px,slider=(0,150,1),callback=self.changed)
            self.field(p,self.svars,'network_min_width_px','Min branch width (px)',s.network_min_width_px,slider=(0,80,1),callback=self.changed)
            self.field(p,self.svars,'network_max_width_px','Max branch width (0 off, px)',s.network_max_width_px,slider=(0,200,1),callback=self.changed)
            self.build_morph_quick()
            self.label(p,'Crowded SEM nanoparticles')
            self.field(p,self.svars,'nano_min_px','Expected min diameter (px)',s.nano_min_px,callback=self.changed)
            self.field(p,self.svars,'nano_max_px','Expected max diameter (px)',s.nano_max_px,callback=self.changed)
            self.field(p,self.svars,'nano_separation','Separate touching particles (%)',s.nano_separation,slider=(0,100,1),callback=self.changed)
            self.field(p,self.svars,'nano_contrast','Local contrast (%)',s.nano_contrast,slider=(0,100,1),callback=self.changed)
            ttk.Button(p,text='Nanoparticle detection / preview…',command=self.nano_setup).pack(fill='x',pady=2)
            ttk.Button(p,text='Find missed nanoparticles',command=self.nano_missed).pack(fill='x',pady=2)
            ttk.Label(p,text='Search diameters guide center detection, not measured size. Strong separation may split facets. Use Markers, Labels and Overlay to review.',wraplength=270).pack(anchor='w')
            self.label(p,'TEM core / rim');self.field(p,self.svars,'ring_assisted','Ring-assisted sphere detection',s.ring_assisted,callback=self.changed);self.field(p,self.svars,'ring_diameter_px','Expected diameter (px; 0 auto)',s.ring_diameter_px,callback=self.changed);self.field(p,self.svars,'ring_tolerance','Diameter tolerance (%)',s.ring_tolerance,slider=(5,80,1),callback=self.changed);self.field(p,self.svars,'ring_sensitivity','Ring sensitivity (%)',s.ring_sensitivity,slider=(0,100,1),callback=self.changed);ttk.Button(p,text='Sphere detection / reference…',command=self.ring_setup).pack(fill='x',pady=2);ttk.Button(p,text='Use selected sphere as reference',command=self.ring_reference).pack(fill='x',pady=2);ttk.Button(p,text='Detect outer spheres + inner boundaries',command=self.ring_redetect).pack(fill='x',pady=2);ttk.Button(p,text='Find missed spheres',command=self.ring_missed).pack(fill='x',pady=2);ttk.Button(p,text='Measure inner boundaries (keep outer labels)',command=self.inner_only).pack(fill='x',pady=3);self.field(p,self.svars,'tem_inner_polarity','Inner contrast polarity',s.tem_inner_polarity,choices=['Both','Bright center','Dark center'],callback=self.changed);self.field(p,self.svars,'tem_inner_contrast','Min inner contrast (0–1)',s.tem_inner_contrast,slider=(0,.3,.01),callback=self.changed);self.field(p,self.svars,'tem_core_level','Inner boundary contrast fraction',s.tem_core_level,slider=(.1,.9,.05),callback=self.changed);ttk.Label(p,text='Ring-assisted detection finds individual centers and measures their boundaries. Disable it to use the legacy threshold/watershed method. Use Detect outer spheres to resegment; Measure inner boundaries preserves existing labels. The dashed inner boundary is contrast-defined, not a confirmed physical cavity.',wraplength=270).pack(anchor='w')
            self.label(p,'TEM spiked particles');self.field(p,self.svars,'spike_sensitivity','Spike sensitivity (%)',s.spike_sensitivity,slider=(0,100,1),callback=self.changed);self.field(p,self.svars,'spike_smoothing','Body smoothing (%)',s.spike_smoothing,slider=(0,100,1),callback=self.changed);ttk.Label(p,text='Projected boundary protrusions only; touching or hidden arcs omitted. Spike height and width histograms use individual candidates.',wraplength=270).pack(anchor='w')
            self.label(p,'Rod proposals');ttk.Label(p,text='Use the main rod strictness control for conservative isolated-rod acceptance. Overlapping proposals need review.',wraplength=270).pack(anchor='w');
            for k,t in [('min_rod_length','Min visible length (px)'),('rod_width','Expected max width (px)'),('rod_gap','Maximum gap (px)')]:self.field(p,self.svars,k,t,getattr(s,k),callback=self.changed)
            for k,t in [('rod_small','Small rods'),('rod_medium','Medium rods'),('rod_large','Large rods'),('rod_edges','Parallel grayscale edges'),('rod_skeleton','Multi-scale skeleton'),('rod_reconnect','Reconnect aligned fragments'),('rod_adaptive','Adapt rod sizes to image width')]:self.field(p,self.svars,k,t,getattr(s,k),callback=self.changed)
            self.field(p,self.svars,'rod_sensitivity','Rod detection sensitivity (%)',s.rod_sensitivity,slider=(0,100,5),callback=self.changed);self.field(p,self.svars,'rod_connection','Fragment connection strength (%)',s.rod_connection,slider=(0,100,5),callback=self.changed)
            ttk.Label(p,text='Use rods mode for overlapping needles. Review orange proposals with Accept / reject rod; add missing rods with Measure length. Connected components are not individual rods.',wraplength=270).pack(anchor='w',pady=6)
        def build_morph_quick(self):
            self.morph_quick=ttk.LabelFrame(self.quickpage,text='Morphology detection',padding=5)
            # Bind to the SAME settings variables as the Detection page.
            def control(parent,key,label,lo=None,hi=None,step=None,choices=None):
                row=ttk.Frame(parent);row.pack(fill='x',pady=(3,1));ttk.Label(row,text=label,wraplength=145).pack(side='left')
                v=self.svars[key]
                if choices:
                    e=ttk.Combobox(row,textvariable=v,values=choices,width=10,state='readonly');e.pack(side='right');e.bind('<<ComboboxSelected>>',lambda e:self.changed());return
                e=ttk.Entry(row,textvariable=v,width=8);e.pack(side='right');e.bind('<Return>',lambda e:self.changed())
                scalevar=tk.DoubleVar(value=float(v.get()));syncing=[False]
                def slider(value):
                    if syncing[0] or self.refreshing:return
                    if key=='manual_threshold':self.svars['threshold'].set('Manual')
                    v.set(f'{round(float(value)/step)*step:.5g}');self.changed()
                sc=ttk.Scale(parent,from_=lo,to=hi,variable=scalevar,style='Microscopy.Horizontal.TScale',command=slider);sc.pack(fill='x',pady=(0,2))
                def sync(*_):
                    try:syncing[0]=True;scalevar.set(float(v.get()))
                    except (ValueError,tk.TclError):pass
                    finally:syncing[0]=False
                v.trace_add('write',sync)
                e.bind('<FocusOut>',lambda e:self.changed())
            control(self.morph_quick,'polarity','Foreground',choices=['Bright','Dark'])
            control(self.morph_quick,'threshold','Threshold method',choices=['Otsu','Manual','Li','Triangle','Yen','Isodata','Local','Sauvola'])
            control(self.morph_quick,'manual_threshold','Manual threshold',0,1,.01)
            control(self.morph_quick,'smooth','Smoothing (px)',0,8,.2)
            ttk.Label(self.morph_quick,text='Min mask area (units in Detection)',style='Hint.TLabel',wraplength=270).pack(anchor='w');control(self.morph_quick,'min_area','Minimum area',1,1000,1)
            self.plate_controls=ttk.Frame(self.morph_quick);control(self.plate_controls,'platelet_min_aspect','Minimum L/W',1,8,.1)
            ttk.Checkbutton(self.plate_controls,text='Watershed candidate separation',variable=self.svars['split'],command=self.changed).pack(anchor='w')
            self.network_controls=ttk.Frame(self.morph_quick);control(self.network_controls,'network_min_branch_px','Min branch length (px)',0,150,1);control(self.network_controls,'network_min_width_px','Min width (px)',0,80,1);control(self.network_controls,'network_max_width_px','Max width (0 off, px)',0,200,1)
            ttk.Label(self.network_controls,text='Branch filters do not change the segmented mask.',style='Hint.TLabel',wraplength=270).pack(fill='x')
            ttk.Button(self.morph_quick,text='More detection settings',command=lambda:self.open_settings_page(self.detect)).pack(fill='x',pady=(4,0))
        def build_cal(self):
            p=self.calpage
            self.label(p,'Scale calibration')
            ttk.Button(p,text='Zoom calibration',command=self.zoom_scale).pack(fill='x',pady=2)
            ttk.Button(p,text='Confirm detected scale bar',command=self.confirm_bar).pack(fill='x',pady=2)
            ttk.Button(p,text='Draw on full image',command=lambda:self.set_tool('Scale line','Full original')).pack(fill='x',pady=2)
            self.calinfo=ttk.Label(p,text='',wraplength=270);self.calinfo.pack(fill='x',pady=5)
            self.label(p,'Analysis region (ROI)')
            ttk.Button(p,text='Draw ROI polygon',command=lambda:self.start_roi_tool('ROI polygon')).pack(fill='x',pady=2)
            ttk.Button(p,text='Subtract ROI polygon',command=lambda:self.start_roi_tool('Exclude ROI polygon')).pack(fill='x',pady=2)
            row=ttk.Frame(p);row.pack(fill='x',pady=2)
            ttk.Button(row,text='Finish polygon',command=self.finish_polygon).pack(side='left',fill='x',expand=True)
            ttk.Button(row,text='Clear ROI',command=self.clear_roi).pack(side='right',fill='x',expand=True,padx=(3,0))
            ttk.Label(p,text='Click vertices, then Finish polygon. For pores, select the visible surface and exclude exterior gaps. Changing ROI clears existing analysis after confirmation.',wraplength=270).pack(anchor='w',pady=4)
            self.label(p,'Manual calibration / crop')
            self.field(p,self.cvars,'unit','Units','px',['px','nm']);self.field(p,self.cvars,'x','X pixel size',1.);self.field(p,self.cvars,'y','Y pixel size',1.);self.field(p,self.cvars,'verified','I verified calibration',False);self.field(p,self.cvars,'crop','Rows retained',0);self.field(p,self.cvars,'bar','Scale line length (nm)',100.)
            ttk.Button(p,text='Apply calibration / crop',command=self.apply_cal).pack(fill='x',pady=5)
            ttk.Button(p,text='Restore microscope metadata',command=self.restore_cal).pack(fill='x')
            ttk.Button(p,text='Show crop boundary',command=lambda:self.set_view('Full original')).pack(fill='x',pady=4)
            self.label(p,'FFT');ttk.Button(p,text='Draw rectangular FFT ROI',command=lambda:self.start_roi_tool('FFT ROI')).pack(fill='x');ttk.Button(p,text='Show FFT / pick spot',command=lambda:self.set_tool('FFT spot','FFT')).pack(fill='x',pady=3);ttk.Button(p,text='Clear FFT spots',command=self.clear_fft).pack(fill='x');ttk.Label(p,text='Windowed 2D FFT with calibrated reciprocal axes; click a peak to report d-spacing. Candidate spacing only, not phase identification.',wraplength=270).pack(anchor='w')
        def build_plot(self):
            p=self.plotpage;self.label(p,'Plot studio');opts=[('result_unit','Results / histogram units',['Automatic','nm','µm']),('kind','Plot type',PLOT_KINDS),('metric','Measurement',['Particle size' if m=='ecd' else m for m in METRICS]),('bins','Bins (0 auto)',None),('fit','Fit distribution',['None','Normal','Log-normal','Weibull','Gamma']),('weight','Weight',['Count','Percent','Area']),('font','Font size',None),('width','Figure width (in)',None),('height','Figure height (in)',None),('dpi','Export DPI',None),('alpha','Fill opacity',None),('logx','Log X axis',None),('legend','Show legend',None),('export_all_metrics','Export all morphology / TEM histograms',None),('title','Plot title',None),('xmin','X min',None),('xmax','X max',None),('ymin','Y min',None),('ymax','Y max',None)]
            for k,t,c in opts:self.field(p,self.pvars,k,t,'Particle size' if k=='metric' and self.opt[k]=='ecd' else self.opt[k],c)
            for k,t in [('color','Histogram color'),('fit_color','Fit color'),('outline_color','Outline color'),('id_color','ID label color'),('scale_color','Scale bar color')]:
                self.pvars[k]=tk.StringVar(value=self.opt[k]);ttk.Button(p,text=t,command=lambda key=k:self.pick_color(key)).pack(fill='x',pady=2)
            ttk.Label(p,text='Automatic uses a single unit per plotted distribution, selected by its median. Lock nm or µm before entering fixed numerical axis limits.',wraplength=270,style='Hint.TLabel').pack(fill='x',pady=4)
            self.label(p,'Micrograph export');
            for k,t,c in [('show_calibration','Show calibration reference',None),('scale_bar','Extra scale bar (nm; 0 off)',None),('scale_position','Position',['Bottom right','Bottom left','Top right','Top left']),('scale_thickness','Bar thickness',None),('outline_width','Outline thickness',None),('rod_style','Rod overlay',['Rectangles','Centerlines','Outline + centerline','Outline + dimensions']),('rod_fill','Rod fill opacity (0–1)',None),('ids','Show IDs',None),('id_font','ID font size (pt)',None)]:self.field(p,self.pvars,k,t,self.opt[k],c)
            ttk.Button(p,text='Apply plot settings',command=self.apply_plot).pack(fill='x',pady=7);ttk.Button(p,text='Detach plot',command=self.detach_plot).pack(fill='x')
        def build_edit(self):
            p=self.editpage;self.label(p,'Manual corrections');
            for t in ['Select','Exclude / restore','Auto add','Smart particle','Add rectangle','Add ellipse','Add polygon','Freehand particle','Add circle','Brush','Erase','Remove particles brush','Split line','Merge','Measure length','Intensity profile','Accept / reject rod']:ttk.Button(p,text=t,command=lambda x=t:self.set_tool(x,'Overlay')).pack(fill='x',pady=2)
            self.brushsize=tk.StringVar(value='7');r=ttk.Frame(p);r.pack(fill='x');ttk.Label(r,text='Brush radius (px)').pack(side='left');ttk.Entry(r,textvariable=self.brushsize,width=8).pack(side='right');ttk.Button(p,text='Undo last label correction',command=self.undo).pack(fill='x',pady=4);ttk.Button(p,text='Clear line measurements',command=self.clear_lines).pack(fill='x');ttk.Button(p,text='Review rod / line table',command=self.rod_table).pack(fill='x',pady=3);ttk.Label(p,text='Select: click particle. Brush: adds to selected particle; empty area only. Erase: removes pixels. Remove particles brush: deletes entire touched outlines; Undo restores them. Merge: click two adjacent regions. Split: drag across object. Rod review: click near line to cycle unverified → accepted → rejected. Manual outlines are cyan.',wraplength=270).pack(anchor='w',pady=5)
        def error(self,e):
            log=report_exception('Microscopy GUI',e) if isinstance(e,BaseException) else None
            self.status.set(str(e));messagebox.showerror('Microscopy Studio',str(e)+(f'\nDiagnostic log: {log}' if log else ''),parent=self.root)
        def guard(self):
            if self.busy:self.status.set('Analysis running. Cancel or wait for the current image to finish.');return False
            return self.cur is not None
        def changed(self):
            if self.refreshing or not self.cur or self.busy:return
            self.status.set('Settings edited — Analyse to apply to this image.');self.quick_mode.set('Settings changed — run analysis to apply')
            if self.live.get() and self.mode.get() not in (*MORPH_METRICS,VISIBLE_PORES,'TEM dark particles',RING,SPIKED,'Rods / needles','HRTEM FFT','Profile / thickness') and not has_review_edits(self.cur):
                if self.pending:self.root.after_cancel(self.pending)
                self.pending=self.root.after(650,lambda:self.analyse(confirm=False))
        def mixed_library(self,save):
            if not self.guard():return
            import json
            from pathlib import Path
            from sem_mixed import descriptor
            it=self.cur
            try:
                if save:
                    examples=[descriptor(r) for r in measure.regionprops(it.labels) if r.label in it.manual and r.label not in it.excluded] if it.labels is not None else []
                    if not examples:raise ValueError('Draw and accept manual outlines first.')
                    path=filedialog.asksaveasfilename(defaultextension='.json',filetypes=[('Morphology examples','*.json')],parent=self.root)
                    if path:Path(path).write_text(json.dumps({'version':1,'descriptors_px':examples},indent=2));self.status.set('Example descriptors saved. Reuse at comparable pixel calibration only.')
                else:
                    path=filedialog.askopenfilename(filetypes=[('Morphology examples','*.json')],parent=self.root)
                    if not path:return
                    a=np.asarray(json.loads(Path(path).read_text())['descriptors_px'],float)
                    if a.ndim!=2 or a.shape[1]!=3 or not 1<=len(a)<=10000 or not np.isfinite(a).all() or (a<=0).any():raise ValueError('Invalid example descriptors')
                    it.settings.mixed_examples=a.tolist();self.mode.set(MIXED);self.choose_preset();self.status.set('Examples loaded. Use comparable magnification and review results.')
            except Exception as e:self.error(e)
        def mixed_teach(self):
            if not self.guard():return
            from sem_mixed import descriptor
            it=self.cur
            examples=[descriptor(r) for r in measure.regionprops(it.labels) if r.label in it.manual and r.label not in it.excluded] if it.labels is not None else []
            if not examples:return messagebox.showinfo('Mixed examples','Draw and accept representative manual outlines first.',parent=self.root)
            it.settings.mixed_examples=examples;self.mode.set(MIXED);self.choose_preset();self.status.set(f'{len(examples)} examples saved; run mixed analysis. Examples guide granular marker spacing; review all candidates.')
        def parse_settings(self):
            s=Settings(mode=self.mode.get());
            if self.cur:
                s.background_reject=self.cur.settings.background_reject;s.teach_marks=list(self.cur.settings.teach_marks);s.mixed_examples=list(self.cur.settings.mixed_examples)
            for k,v in self.svars.items():
                old=getattr(s,k);value=v.get();setattr(s,k,bool(value) if isinstance(old,bool) else int(float(value)) if isinstance(old,int) else float(value) if isinstance(old,float) else str(value))
            validate(s);return s
        def choose_preset(self):
            if self.busy:return
            s=preset(self.mode.get());
            if self.cur and not (s.mode==VISIBLE_PORES and not is_pore_item(self.cur)):
                self.cur.settings.teach_marks=[];self.cur.settings.background_reject=0.
            self.refreshing=True
            for k,v in self.svars.items():v.set(getattr(s,k))
            self.refreshing=False
            if s.mode==MIXED:
                self.opt['metric']='mixed_length';self.pvars['metric'].set('mixed_length');self.view.set('Overlay')
            elif self.opt['metric'] in MIXED_METRICS:
                self.opt['metric']='ecd';self.pvars['metric'].set('Particle size')
            if s.mode=='Rods / needles':self.opt['kind']='Rod length + width';self.pvars['kind'].set('Rod length + width');self.view.set('Rod segments')
            elif self.opt['kind'] in ('Rod lengths','Rod widths','Rod aspect ratios','Rod orientation','Rod length + width'):self.opt['kind']='Histogram';self.pvars['kind'].set('Histogram');self.view.set('Overlay')
            if s.mode in MORPH_METRICS:
                self.advanced_open.set(True);self.toggle_advanced();self.book.select(self.quickpage._settings_page);self.quickpage._settings_canvas.yview_moveto(0)
                self.view.set('Overlay');self.tool.set('Select')
            self.changed();self.redraw()
        def quick_filter(self):
            if not self.guard():return
            try:
                it=self.cur;lo=float(self.svars['min_size'].get());hi=float(self.svars['max_size'].get());unit=self.svars['size_unit'].get()
                if not all(np.isfinite(v) and v>=0 for v in (lo,hi)) or (hi and hi<lo):raise ValueError('Use nonnegative limits; maximum must be at least minimum (0 = off).')
                if (lo or hi) and unit!='px' and it.cal.unit!='nm':raise ValueError('First calibrate the image, or choose px.')
                values=dict(min_size=lo,max_size=hi,size_unit=unit)
                for k,v in values.items():setattr(it.settings,k,v)
                if it.applied is not None:
                    it.applied.update(values);apply_size_filter(it);it.history.append({'event':'particle size filter',**values,'time':time.time()});it.warnings=quality(it)
                self.refresh_tree();self.redraw();self.status.set(f'{"Projected width" if morphology_mode(it)==PLATELET else "Size"} filter: {lo:g}–{hi if hi else "unlimited"} {unit}; {len(accepted(it))} accepted. Labels unchanged.')
            except Exception as e:self.error(e)
        def reset_size_filter(self):
            self.svars['min_size'].set('0');self.svars['max_size'].set('0');self.quick_filter()
        def background_dialog(self):
            if not self.guard():return
            import copy
            it=self.cur
            try:s=self.parse_settings()
            except Exception as e:self.error(e);return
            if self.pending:self.root.after_cancel(self.pending);self.pending=None
            if s.mode in ('HRTEM FFT','Profile / thickness'):
                self.error('Background segmentation is not used in this mode. Choose a particle, pore or rod analysis preset first.');return
            win=tk.Toplevel(self.root);win.title('Fix background / teach particle detection');win.geometry('1100x760');win.transient(self.root);set_app_icon(win);win.grab_set()
            controls=ttk.Frame(win,padding=8);controls.pack(fill='x')
            ttk.Label(controls,text='1. Reject background  •  2. Mark examples if needed  •  3. Apply and analyse',style='Title.TLabel').pack(anchor='w')
            strength=tk.DoubleVar(value=s.background_reject);strength_text=tk.StringVar();mode=tk.StringVar(value='Particle');message=tk.StringVar(value='');pending=[None];closed=[False];marks=list(s.teach_marks)
            row=ttk.Frame(controls);row.pack(fill='x',pady=4);ttk.Label(row,text='Reject background',font=(FONTS['ui'][0],12,'bold')).pack(side='left');ttk.Label(row,text='Weak').pack(side='left',padx=6);ttk.Scale(row,from_=0,to=100,variable=strength,command=lambda _:schedule()).pack(side='left',fill='x',expand=True);ttk.Label(row,text='Strong').pack(side='left',padx=6);ttk.Label(row,textvariable=strength_text,width=8).pack(side='left')
            row=ttk.Frame(controls);row.pack(fill='x',pady=3)
            ttk.Style(win).configure('Teach.TRadiobutton',font=(FONTS['ui'][0],12,'bold'),padding=5)
            for title,value in [('MARK PARTICLE','Particle'),('MARK BACKGROUND','Background')]:ttk.Radiobutton(row,text=title,value=value,variable=mode,style='Teach.TRadiobutton').pack(side='left',padx=8)
            ttk.Button(row,text='Undo mark',command=lambda:undo_mark()).pack(side='left',padx=4);ttk.Button(row,text='Clear marks',command=lambda:clear_marks()).pack(side='left',padx=4)
            ttk.Button(row,text='? Help',command=lambda:messagebox.showinfo('Background help','Move the slider right to reject weaker contrast. Click several particle interiors and empty background areas in the left image. The marks teach the software which intensity is foreground. The right image is the exact mask before particle splitting. If particles disappear or shrink, reduce rejection. Marks are not particle counts. Similar contrast or overlapping structures may need manual correction. Apply and analyse replaces existing labels.',parent=win)).pack(side='right')
            row=ttk.Frame(controls);row.pack(fill='x',pady=3)
            bg_radius=tk.StringVar(value=f'{s.background:g}');ttk.Button(row,text='FIX UNEVEN BACKGROUND (rounded SEM)',style='TButton',command=lambda:uneven()).pack(side='left',padx=(0,8));ttk.Label(row,text='Background radius (px; 0 = off)').pack(side='left');entry=ttk.Entry(row,textvariable=bg_radius,width=8);entry.pack(side='left',padx=4);entry.bind('<Return>',lambda e:schedule());entry.bind('<FocusOut>',lambda e:schedule());ttk.Button(row,text='Preview radius',command=lambda:schedule()).pack(side='left')
            ttk.Label(controls,text='Click several representative interiors on the LEFT. Green + = particle; red × = background. White in the RIGHT mask = measured foreground.',wraplength=1000).pack(anchor='w')
            fig=Figure(figsize=(10,5),dpi=90);a,b=fig.subplots(1,2);fig.subplots_adjust(left=.02,right=.98,bottom=.03,top=.93,wspace=.04);a.imshow(it.img,cmap='gray',vmin=0,vmax=1);a.set_title('Original — click examples');a.set_axis_off();b.set_title('Foreground mask preview');b.set_axis_off();preview=b.imshow(np.zeros(it.img.shape,bool),cmap='gray',vmin=0,vmax=1);canvas=FigureCanvasTkAgg(fig,master=win);canvas.get_tk_widget().pack(fill='both',expand=True)
            nav=NavigationToolbar2Tk(canvas,win,pack_toolbar=False);nav.update();style_toolbar(nav);nav.pack(fill='x')
            roi=np.ones(it.img.shape,bool) if it.roi is None else it.roi
            local_cache={}
            def uneven():
                # Rounded bright SEM proposal; no physical size constraints imposed.
                if s.mode not in ('Generic particles','Crowded rounded particles'):
                    messagebox.showinfo('Rounded SEM settings','Choose Generic particles or Crowded rounded particles first. For other modes adjust background radius and rejection manually.',parent=win);return
                r=max(8,min(150,round(it.img.shape[1]/24)))
                s.polarity='Bright';s.threshold='Otsu';s.denoise='Gaussian';s.smooth=2.;s.background_method='Top hat';s.low_ratio=.8;s.sensitivity=0.;s.opening=1;s.closing=2;s.holes=300;s.min_area=100;s.area_unit='px²';s.split=True;s.seed_depth=8.;s.seed_spacing=20
                bg_radius.set(str(r));strength.set(15);schedule()
            artists=[];valid=[False];
            def update():
                pending[0]=None;s.background_reject=float(strength.get());strength_text.set(f'{s.background_reject:.0f}%');s.teach_marks=list(marks)
                for artist in artists:artist.remove()
                artists.clear()
                for x,y,k in marks:artists.extend(a.plot(x,y,marker='+' if k else 'x',color='#22ff70' if k else '#ff4545',ms=10,mew=2,ls='none'))
                try:
                    # A single class of marks is pending, not an applied teaching model.
                    q=copy.copy(s);both={m[2] for m in marks}=={0,1}
                    if not both:q.teach_marks=[]
                    q.background=float(bg_radius.get());s.background=q.background;validate(q);w=prepare(it.img,q,local_cache)
                    if not roi.any():raise ValueError('Selected analysis region is empty. Select a valid surface or reset the ROI.')
                    mask,t=foreground_mask(w,q,roi);preview.set_data(mask);valid[0]=not marks or both
                    message.set(f'{sum(m[2] for m in marks)} particle / {sum(not m[2] for m in marks)} background marks | foreground {100*mask.sum()/roi.sum():.1f}%'+(' — mark both classes to apply teaching.' if not valid[0] else ' — no foreground detected; reduce rejection or adjust radius.' if not mask.any() else ' — inspect particle boundaries before applying.'))
                except Exception as e:
                    report_exception('Background preview: '+it.name,e);valid[0]=False;message.set(str(e));preview.set_data(np.zeros(it.img.shape,bool))
                canvas.draw_idle()
            def schedule():
                if closed[0]:return
                if pending[0] is not None:win.after_cancel(pending[0])
                pending[0]=win.after(220,update)
            def click(e):
                if not nav.mode and e.inaxes is a and e.button==1 and e.xdata is not None:
                    x,y=int(round(e.xdata)),int(round(e.ydata))
                    if 0<=y<it.img.shape[0] and 0<=x<it.img.shape[1] and roi[y,x]:marks.append([x,y,int(mode.get()=='Particle')]);schedule()
            def undo_mark():
                if marks:marks.pop();schedule()
            def clear_marks():marks.clear();schedule()
            def close():
                closed[0]=True
                if pending[0] is not None:win.after_cancel(pending[0]);pending[0]=None
                win.destroy()
            def apply():
                if pending[0] is not None:win.after_cancel(pending[0]);pending[0]=None
                update()
                if not valid[0]:return
                if has_review_edits(it):
                    if not messagebox.askyesno('Replace corrections?','Applying replaces existing segmentation corrections. Continue?',parent=win):return
                it.settings=copy.deepcopy(s);self.refreshing=True
                for k,v in self.svars.items():v.set(getattr(s,k))
                self.refreshing=False;close();self.start_jobs([it],True,corrections_confirmed=True)
            footer=ttk.Frame(win,padding=8);footer.pack(fill='x');ttk.Label(footer,textvariable=message,wraplength=1000).pack(fill='x');ttk.Button(footer,text='APPLY AND ANALYSE',style='TButton',command=apply).pack(side='left',fill='x',expand=True,pady=5);ttk.Button(footer,text='Cancel',command=close).pack(side='right',padx=5);win.protocol('WM_DELETE_WINDOW',close);canvas.mpl_connect('button_press_event',click);update();win._background_test=(strength,mode,marks,update,uneven,apply,click,preview);return win
        def pore_help(self):
            messagebox.showinfo('Visible surface pore analysis','1. Confirm the printed scale bar. Select a particle image and click select Visible surface pores and Analyse current image. A separate pore-analysis entry is created, retaining the particle analysis.\n2. Cyan dashed boundaries show the proposed bright surface, green outlines are accepted dark features, orange are edge-cut, gray are rejected. Inspect Mask and Overlay.\n3. Select pore surface lets you draw a polygon inside a crystal face; click Finish polygon then select Visible surface pores and Analyse current image. Auto surface restores the automatic proposal.\n4. Use Background / teach particles to mark pore interiors as foreground and solid surface as background; or adjust Detection threshold, smoothing and background radius. Use size filters and Exclude / restore for artifacts.\n5. The histogram reports equivalent circular projected pore diameter. The area fraction is relative to the selected surface, not total material porosity. Compare different magnifications separately; features smaller than about five pixels are not resolved reliably. Shadows, cracks and gaps may resemble pores. This is not nitrogen sorption or proof of intrinsic MOF microporosity.',parent=self.root)
        def pore_target(self):
            source=self.cur
            if is_pore_item(source):return source
            self.commit_group()
            # Preserve source settings and applied measurements when creating separate pore entry.
            target=next((it for it in self.items if it is not source and is_pore_item(it) and it.path==source.path and it.raw.shape==source.raw.shape and np.array_equal(it.raw,source.raw) and it.crop==source.crop and asdict(it.cal)==asdict(source.cal) and it.sample==source.sample),None)
            if target is None:
                target=new_pore_item(source);self.items.append(target)
            self.set_current(target)
            return target
        def select_pore_surface(self):
            if not self.guard():return
            try:
                it=self.pore_target();self.set_tool('ROI polygon','Original');self.status.set('Click vertices inside a visible crystal face, then Finish polygon and select Visible surface pores and Analyse current image.')
            except Exception as e:self.error(e)
        def quick_pores(self,reset_surface=False):
            if not self.guard():return
            try:
                if self.cur.cal.unit!='nm':
                    messagebox.showinfo('Calibrate first','Confirm the printed scale bar in nm or µm, then click select Visible surface pores and Analyse current image again.',parent=self.root);self.zoom_scale();return
                it=self.pore_target()
                if has_review_edits(it):
                    if not messagebox.askyesno('Replace corrections?','Rerunning pore detection replaces manual pore edits. Continue?',parent=self.root):return
                q=visible_pore_settings(it) if reset_surface or it.settings.mode!=VISIBLE_PORES or it.roi is None else self.parse_settings()
                roi=propose_pore_surface(it,q) if reset_surface or it.roi is None else it.roi
                changed_roi=it.roi is None or not np.array_equal(roi,it.roi)
                if changed_roi and it.applied:self.clear_analysis(it)
                it.roi=roi;it.settings=q;it.history.append({'event':'Automatic surface proposal' if changed_roi else 'Visible pore reanalysis with existing surface','time':time.time()})
                self.refreshing=True;self.mode.set(q.mode)
                for k,v in self.svars.items():v.set(getattr(q,k))
                self.refreshing=False;self.opt.update(kind='Histogram',metric='ecd',xmin='',xmax='',ymin='',ymax='');self.pvars['kind'].set('Histogram');self.pvars['metric'].set('Particle size');
                for k in ('xmin','xmax','ymin','ymax'):self.pvars[k].set('')
                self.scope.set('Current image');self.start_jobs([it],True,corrections_confirmed=True)
            except Exception as e:self.refreshing=False;self.error(e)
        def tem_spheres(self):
            if not self.guard():return
            it=self.cur
            if (it.applied or {}).get('mode')=='TEM ring / core-rim' and not messagebox.askyesno('Switch TEM analysis','This switches from ring/core-rim measurements to solid particle envelopes. Continue?',parent=self.root):return
            if has_review_edits(it):
                if not messagebox.askyesno('Replace corrections?','Reanalysis replaces manual segmentation corrections for this image. Continue?',parent=self.root):return
            try:
                old=self.parse_settings();s=tem_sphere_settings(it)
                for k in ('min_size','max_size','size_unit'):setattr(s,k,getattr(old,k))
                if it.roi is None:
                    name=tem_example_name(it)
                    if name in ('CoEi026_100nm_5.jpg','CoEi026_200m_1.jpg'):
                        end=674 if name=='CoEi026_100nm_5.jpg' else 397;it.roi=np.ones(it.img.shape,bool);it.roi[1850:,:max(end+8,540)]=False
                        it.history.append({'event':'Exclude known burned-in annotation','time':time.time()})
                    else:
                        bar=printed_jpg_bar(it.raw) if it.crop==it.raw.shape[0] else None
                        if bar and messagebox.askyesno('Exclude annotation?','A bright scale bar candidate was found in the lower left. Exclude the nearby annotation rectangle from particle analysis? Check the cyan boundary afterwards.',parent=self.root):
                            x,y,u,v=bar;h,w=it.img.shape;it.roi=np.ones(it.img.shape,bool);it.roi[max(0,int(y-h*.09)):,:min(w,int(u+w*.09))]=False
                            it.history.append({'event':'User accepted proposed annotation exclusion','time':time.time()})
                self.refreshing=True;self.mode.set(s.mode)
                for k,v in self.svars.items():v.set(getattr(s,k))
                self.refreshing=False;it.settings=s;self.opt['kind']='Histogram';self.pvars['kind'].set('Histogram');self.view.set('Overlay');self.scope.set('Current image')
                # Confirmation above covers manual corrections. start_jobs still protects other call paths.
                self.start_jobs([it],True,corrections_confirmed=True)
            except Exception as e:self.refreshing=False;self.error(e)
        def zoom_scale(self):
            if not self.guard():return
            it=self.cur;h,w=it.raw.shape;win=tk.Toplevel(self.root);win.title('Precision scale calibration');win.geometry('1050x650');win.transient(self.root);set_app_icon(win)
            ttk.Label(win,text='Zoom in, then click or drag from one end of the printed bar to the other. Enter its printed length.',wraplength=820,padding=6).pack(fill='x')
            controls=ttk.Frame(win,padding=5);controls.pack(fill='x');length=tk.StringVar(value='');status=tk.StringVar(value='Choose two endpoints or drag. Wheel zooms around cursor. Right drag pans.')
            ttk.Label(controls,text='Printed length').pack(side='left');ttk.Entry(controls,textvariable=length,width=14).pack(side='left',padx=4)
            # Never prefill from an unverified or possibly wrong calibration.
            if it.cal.bar and it.cal.unit=='nm' and it.cal.verified:
                x,y,u,v=it.cal.bar;n=math.hypot((u-x)*it.cal.x,(v-y)*it.cal.y);length.set(f'{n:.5g} nm')
            fig=Figure(figsize=(8,4.6),dpi=100);ax=fig.add_axes([.02,.03,.96,.94]);ax.imshow(it.raw,cmap='gray',vmin=0,vmax=1,interpolation='nearest');ax.set_axis_off();canvas=FigureCanvasTkAgg(fig,master=win);canvas.get_tk_widget().pack(fill='both',expand=True)
            ttk.Label(win,textvariable=status,padding=5).pack(fill='x')
            line,=ax.plot([],[],color='#ff35dc',lw=.65,marker='+',ms=6,mew=.65,zorder=10);state={'a':None,'b':None,'press':None,'pan':None}
            def update():
                a,b=state['a'],state['b'];line.set_data([a[0],b[0]],[a[1],b[1]]) if a and b else line.set_data([a[0]],[a[1]]) if a else line.set_data([],[])
                if a and b:status.set(f'Endpoint distance: {math.dist(a,b):.2f} px. Check endpoints, enter printed length and Apply.')
                canvas.draw_idle()
            def reset_view(full=False):
                if full:ax.set_xlim(-.5,w-.5);ax.set_ylim(h-.5,-.5)
                elif it.cal.bar:
                    x,y,u,v=it.cal.bar;pad=max(18,abs(u-x)*.12);ax.set_xlim(max(-.5,min(x,u)-pad),min(w-.5,max(x,u)+pad));ax.set_ylim(min(h-.5,max(y,v)+pad),max(-.5,min(y,v)-pad))
                else:ax.set_xlim(-.5,w*.65);ax.set_ylim(h-.5,max(-.5,h*.72))
                canvas.draw_idle()
            def pos(e):return (float(e.xdata),float(e.ydata)) if e.inaxes is ax and e.xdata is not None and e.ydata is not None else None
            def press(e):
                q=pos(e)
                if not q:return
                if e.button==3:state['pan']=(e.x,e.y,ax.get_xlim(),ax.get_ylim());return
                if e.button!=1:return
                state['press']=q
                if state['a'] is None or state['b'] is not None:state['a']=q;state['b']=None
                else:state['b']=q
                update()
            def motion(e):
                if state['pan']:
                    x,y,xl,yl=state['pan'];dx=(e.x-x)*(xl[1]-xl[0])/ax.bbox.width;dy=(e.y-y)*(yl[1]-yl[0])/ax.bbox.height;ax.set_xlim(xl[0]-dx,xl[1]-dx);ax.set_ylim(yl[0]-dy,yl[1]-dy);canvas.draw_idle();return
                q=pos(e)
                if q and state['press'] and math.dist(q,state['press'])>.5:state['a']=state['press'];state['b']=q;update()
            def release(e):
                if e.button==3:state['pan']=None;return
                q=pos(e)
                if q and state['press'] and math.dist(q,state['press'])>.5:state['a']=state['press'];state['b']=q;update()
                state['press']=None
            def zoom(e):
                q=pos(e)
                if not q:return
                f=.75 if e.button=='up' else 1/.75
                for getter,setter,c in [(ax.get_xlim,ax.set_xlim,q[0]),(ax.get_ylim,ax.set_ylim,q[1])]:
                    a,b=getter();setter(c+(a-c)*f,c+(b-c)*f)
                canvas.draw_idle()
            def clear():state.update(a=None,b=None,press=None,pan=None);status.set('Choose endpoints.');update()
            candidate=printed_jpg_bar(it.raw) if it.crop==h else locate_scale_bar(it.raw,it.crop,it.cal)
            def use_candidate():
                if not candidate:status.set('No reliable horizontal bar candidate. Draw endpoints manually.');return
                x,y,u,v=candidate;state.update(a=(x,y),b=(u,v),press=None,pan=None);pad=max(12,(u-x)*.10);ax.set_xlim(max(-.5,x-pad),min(w-.5,u+pad));ax.set_ylim(min(h-.5,y+pad),max(-.5,y-pad));update();status.set(f'Proposed bar: {math.dist(state["a"],state["b"]):.2f} px. Verify endpoints and printed length before Apply.')

            def apply():
                try:
                    a,b=state['a'],state['b']
                    if not a or not b or math.dist(a,b)<2:raise ValueError('Select two different endpoints at least 2 pixels apart.')
                    if any(not (0<=x<w and 0<=y<h) for x,y in (a,b)):raise ValueError('Endpoints must lie inside the image.')
                    nm=scale_nm_from_text(length.get());c=it.cal;ratio=c.y/c.x if c.unit=='nm' else 1.;sx=nm/math.hypot(b[0]-a[0],(b[1]-a[1])*ratio)
                    if c.unit=='nm' and abs(sx/c.x-1)>.10 and not messagebox.askyesno('Confirm calibration change',f'Pixel scale changes by {(sx/c.x-1)*100:+.1f}%. Continue?',parent=win):return
                    win.grab_release();win.destroy();self.apply_cal(Calibration(sx,sx*ratio,'nm','User confirmed printed scale line',True,[*a,*b]),it.crop);self.set_tool('Select','Overlay')
                    if it.cal.verified and it.cal.bar==[*a,*b]:self.status.set(f'Calibration applied: {it.cal.x:.6g} nm/px. Existing measurements updated; no further confirmation needed.')
                except Exception as e:messagebox.showerror('Scale calibration',str(e),parent=win)
            for label,fn in [('Full image',lambda:reset_view(True)),('Bar region',reset_view),('Clear line',clear),('Find printed bar',use_candidate),('Apply calibration',apply)]:ttk.Button(controls,text=label,command=fn).pack(side='left',padx=3)
            for event,fn in [('button_press_event',press),('motion_notify_event',motion),('button_release_event',release),('scroll_event',zoom)]:canvas.mpl_connect(event,fn)
            reset_view();win.grab_set();return win
        def commit_group(self):
            if self.cur and not self.busy:self.cur.sample=self.sample.get().strip() or self.cur.name;self.cur.include=self.include.get();self.refresh_tree();self.redraw_results()
        def open_images(self,paths=None):
            if self.busy:return
            if paths is None:paths=filedialog.askopenfilenames(filetypes=[('Micrographs','*.tif *.tiff *.png *.jpg *.jpeg *.bmp'),('All files','*.*')])
            errors=[]
            for p in paths:
                try:
                    it=open_item(p);configure_example(it);self.items.append(it)
                except Exception as e:errors.append(f'{p}: {e}')
            if self.items:self.set_current(self.items[-1])
            if errors:self.error('\n'.join(errors))
        def refresh_tree(self):
            self.refreshing=True;self.tree.delete(*self.tree.get_children())
            for i,it in enumerate(self.items):self.tree.insert('', 'end',iid=str(i),text=('[Pores] ' if is_pore_item(it) else '')+it.name,values=(it.sample,f'{it.cal.x:.5g}' if it.cal.unit=='nm' else '—',sum(l['status']=='accepted' for l in it.lines) if rod_mode(it) else len(accepted(it)),('Analysed' if it.applied else 'Not analysed')+(' / excluded' if not it.include else '')))
            if any(x is self.cur for x in self.items):
                iid=str(next(i for i,x in enumerate(self.items) if x is self.cur));self.tree.selection_set(iid);self.tree.see(iid)
            self.refreshing=False
        def select_image(self,e=None):
            if self.refreshing or not self.tree.selection():return
            it=self.items[int(self.tree.selection()[0])]
            if it is self.cur:return
            if self.busy:self.refresh_tree();return
            if self.cur:
                try:
                    if self.mode.get()!=VISIBLE_PORES or is_pore_item(self.cur):self.cur.settings=self.parse_settings()
                except Exception:pass
                self.cur.sample=self.sample.get().strip() or self.cur.name;self.cur.include=self.include.get()
            self.set_current(it)
        def set_current(self,it):
            if self.pending:self.root.after_cancel(self.pending);self.pending=None
            self.cur=it;self.start=None;self.selected=None;self.merge_id=None;self.points=[];self.region_options=None;self.tool.set('Select') if self.tool.get().startswith('Region ') else None;self.refreshing=True;self.mode.set(it.settings.mode);self.sample.set(it.sample);self.include.set(it.include)
            for k,v in self.svars.items():v.set(getattr(it.settings,k))
            for k,v in self.cvars.items():
                if k!='bar':v.set(it.crop if k=='crop' else getattr(it.cal,k))
            if it.cal.bar is not None and len(it.cal.bar)==4 and it.cal.unit=='nm':
                x,y,u,v=it.cal.bar;self.cvars['bar'].set(math.hypot((u-x)*it.cal.x,(v-y)*it.cal.y))
            else:self.cvars['bar'].set(100.)
            if is_pore_item(it):self.scope.set('Current image')
            if it.settings.mode=='Rods / needles':self.opt['kind']='Rod length + width';self.pvars['kind'].set('Rod length + width');self.view.set('Rod segments')
            elif self.opt['kind'] in ('Rod lengths','Rod widths','Rod aspect ratios','Rod orientation','Rod length + width'):self.opt['kind']='Histogram';self.pvars['kind'].set('Histogram');self.view.set('Overlay')
            self.calinfo.configure(text=f'{it.cal.source}\n{it.raw.shape[1]} × {it.crop} retained pixels; original height {it.raw.shape[0]}');self.refreshing=False;self.refresh_tree();self.redraw();self.status.set(f'{it.name}: {it.cal.x:.6g} {it.cal.unit}/px. Choose suitable preset and verify boundaries.')
        def remove_image(self):
            if not self.guard():return
            self.items=[it for it in self.items if it is not self.cur];self.cur=None
            if self.items:self.set_current(self.items[0])
            else:self.refresh_tree();self.redraw()
        def clear_analysis(self,it):
            it.labels=it.work=it.mask=it.markers=it.edge=None;it.inner_excluded.clear();it.spike_excluded.clear();it.df=empty_measurements();it.applied=None;it.undo=[];it.manual=set();it.excluded=set();it.pending_review=set();it.lines=[];it.profiles=[];it.fft_spots=[];it.fft_roi=None;it.cache.clear();it.revision+=1
        def apply_cal(self,cal=None,crop=None):
            if not self.guard():return
            it=self.cur
            try:
                if cal is None:
                    unit=self.cvars['unit'].get();x=float(self.cvars['x'].get());y=float(self.cvars['y'].get());cal=Calibration(x,y,unit,'Manual pixel calibration' if (x,y,unit)!=(it.cal.x,it.cal.y,it.cal.unit) else it.cal.source,self.cvars['verified'].get(),it.cal.bar)
                if cal.unit=='px':cal.x=cal.y=1.;cal.source='Uncalibrated';cal.verified=False;cal.bar=None
                elif cal.source=='Manual pixel calibration':cal.bar=None
                if not all(np.isfinite(v) and v>0 for v in (cal.x,cal.y)):raise ValueError('Pixel sizes must be finite and positive.')
                crop=int(self.cvars['crop'].get()) if crop is None else int(crop)
                if not 8<=crop<=it.raw.shape[0]:raise ValueError('Invalid retained rows.')
                invalidate=crop!=it.crop or (it.applied and it.applied['area_unit']=='nm²' and (cal.x,cal.y,cal.unit)!=(it.cal.x,it.cal.y,it.cal.unit))
                if invalidate and it.applied and not messagebox.askyesno('Reanalysis required','This crop or physical area limit change invalidates the segmentation. Clear analysis?',parent=self.root):return
                if invalidate:self.clear_analysis(it);it.roi=None;it.settings.teach_marks=[]
                old=it.cal;it.cal=cal;it.crop=crop;it.cache.pop('rod_undo',None)
                if not invalidate:
                    for l in it.lines:
                        p0=(l['x0'],l['y0']);p1=(l['x1'],l['y1']);new=line_record(it,p0,p1,l['status'],l['source']);new['width']=float(l['width'])*cal.x/old.x if np.isclose(old.x/old.y,cal.x/cal.y) and np.isfinite(l['width']) else np.nan
                        if l.get('width_points'):
                            a,b=l['width_points'];new['width']=line_record(it,a,b)['length']
                        for key in ('confidence','width_source','width_points'): 
                            if key in l:new[key]=l[key]
                        l.update(new)
                    for p in it.profiles:
                        l=p['line'];p.update(profile_record(it,(l['x0'],l['y0']),(l['x1'],l['y1'])))
                    if (cal.x,cal.y,cal.unit)!=(old.x,old.y,old.unit):it.fft_spots=[]
                    measure_item(it)
                    if it.applied:it.applied['measurement_calibration']=asdict(cal)
                it.history.append({'event':'calibration/crop','calibration':asdict(cal),'crop':crop,'time':time.time()});self.set_current(it)
            except Exception as e:self.error(e)
        def confirm_bar(self):
            if not self.guard():return
            it=self.cur
            if not it.cal.bar:
                self.set_tool('Scale line','Full original');self.status.set('No reliable original bar candidate. Draw along the printed scale bar.');return
            x,y,u,v=it.cal.bar;self.set_view('Full original')
            self.calibrate_endpoints((x,y),(u,v))
        def calibrate_endpoints(self,p0,p1):
            it=self.cur;L=math.hypot(p1[0]-p0[0],p1[1]-p0[1])
            if L<2:raise ValueError('Draw a scale line of at least 2 px.')
            c=it.cal;current=math.hypot((p1[0]-p0[0])*c.x,(p1[1]-p0[1])*c.y) if c.unit=='nm' else None
            hint=f'\nCurrent calibration gives {current:.4g} nm for this line.' if current is not None else ''
            text=simpledialog.askstring('Verify scale calibration',f'Line length: {L:.2f} pixels.{hint}\nEnter the length PRINTED on the original image, including nm or µm (e.g. 1 µm).',parent=self.root)
            if text is None:self.redraw_image();return
            nm=scale_nm_from_text(text);self.cvars['bar'].set(nm)
            if current is not None and abs(nm/current-1)>.10:
                if not messagebox.askyesno('Calibration differs from metadata',f'The new scale differs by {(nm/current-1)*100:+.1f}%. Apply to this image and recalculate measurements?',parent=self.root):self.redraw_image();return
            # Preserve known pixel aspect ratio; uncalibrated data assumes square pixels.
            ratio=c.y/c.x if c.unit=='nm' else 1.;dx=p1[0]-p0[0];dy=p1[1]-p0[1];sx=nm/math.hypot(dx,dy*ratio)
            self.apply_cal(Calibration(sx,sx*ratio,'nm','User confirmed printed scale line',True,[*p0,*p1]),it.crop)
            self.tool.set('Select');self.view.set('Overlay');self.redraw_image()
            if it.cal.verified and it.cal.bar==[*p0,*p1]:self.status.set(f'Calibration applied: {it.cal.x:.6g} nm/px. Existing measurements updated; no further confirmation needed.')
        def restore_cal(self):
            if self.guard():
                if not Path(self.cur.path).exists():self.error('Original TIFF is not available at its saved path; retain stored calibration or enter it manually.');return
                self.apply_cal(*metadata(self.cur.path,self.cur.raw))
        def clear_roi(self):
            if self.guard():
                if self.cur.applied and not messagebox.askyesno('Clear ROI','Clear segmentation and manual corrections?',parent=self.root):return
                self.clear_analysis(self.cur);self.cur.roi=None;self.redraw();self.refresh_tree()
        def nano_setup(self):
            if not self.guard():return
            it=self.cur;win=tk.Toplevel(self.root);win.title('Crowded SEM nanoparticles | reference and preview');win.geometry(f'{min(1050,win.winfo_screenwidth()-70)}x{min(780,win.winfo_screenheight()-100)}');win.minsize(650,470);set_app_icon(win)
            top=ttk.Frame(win,padding=7);top.pack(fill='x');ttk.Label(top,text='Mark a representative projected diameter: click opposite edges of one nanoparticle.',style='Title.TLabel',wraplength=740).pack(anchor='w');ttk.Label(top,text='Zoom using the toolbar. Reference clicks set a broad search range. Preview does not modify measurements.',wraplength=740).pack(anchor='w')
            values={};fields=ttk.Frame(top);fields.pack(fill='x');self.field(fields,values,'nano_min_px','Expected min diameter (px)',float(self.svars['nano_min_px'].get()));self.field(fields,values,'nano_max_px','Expected max diameter (px)',float(self.svars['nano_max_px'].get()));self.field(fields,values,'nano_separation','Separate touching particles (%)',float(self.svars['nano_separation'].get()));self.field(fields,values,'nano_contrast','Local contrast (%)',float(self.svars['nano_contrast'].get()))
            status=tk.StringVar(value='Click two opposite particle edges, or enter a diameter range.');ttk.Label(win,textvariable=status,padding=4,wraplength=760).pack(side='bottom',fill='x');buttons=ttk.Frame(win,padding=5);buttons.pack(side='bottom',fill='x')
            fig=Figure(figsize=(7,5),dpi=95);ax=fig.add_subplot(111);ax.imshow(it.img,cmap='gray',vmin=0,vmax=1);ax.set_axis_off();fig.subplots_adjust(left=.01,right=.99,top=.99,bottom=.01);canvas=FigureCanvasTkAgg(fig,master=win);nav=NavigationToolbar2Tk(canvas,win,pack_toolbar=False);nav.pack(side='bottom',fill='x');style_toolbar(nav);canvas.get_tk_widget().pack(fill='both',expand=True)
            state={'points':[],'scatter':None};line,=ax.plot([],[],color='#00e5ff',marker='+',lw=1.1)
            def click(e):
                if e.inaxes is not ax or e.button!=1 or nav.mode or e.xdata is None or e.ydata is None:return
                if len(state['points'])==2:state['points'].clear()
                state['points'].append((float(e.xdata),float(e.ydata)));line.set_data(*zip(*state['points']));canvas.draw_idle()
                if len(state['points'])==2:
                    d=math.dist(*state['points']);values['nano_min_px'].set(f'{max(3,d*.6):.3f}');values['nano_max_px'].set(f'{max(3,d*1.5):.3f}');status.set(f'Reference diameter: {d:.2f} px. This guides the search, not the measured size.')
            canvas.mpl_connect('button_press_event',click)
            def settings():
                q=self.parse_settings() if self.mode.get()==NANO else preset(NANO);q.mode=NANO;q.polarity='Bright'
                for k,v in values.items():setattr(q,k,float(v.get()))
                validate(q);return q
            def preview():
                try:
                    q=settings();roi=it.roi if it.roi is not None else np.ones(it.img.shape,bool);status.set('Detecting preview candidates…');win.update_idletasks()
                    lab,_,_,markers,_,_=analyse_array(it.img,q,it.cal,roi);diam=0
                    from matplotlib.collections import LineCollection
                    if state.get('contours') is not None:state['contours'].remove()
                    segs=[np.c_[c[:,1]-1+r.bbox[1],c[:,0]-1+r.bbox[0]] for r in measure.regionprops(lab) for c in measure.find_contours(np.pad(r.image,1),.5)]
                    state['contours']=LineCollection(segs,colors='#22ff70',linewidths=.7);ax.add_collection(state['contours'])
                    centers=np.array([r.centroid for r in measure.regionprops(lab)])
                    if state['scatter'] is not None:state['scatter'].remove()
                    if len(centers):state['scatter']=ax.scatter(centers[:,1],centers[:,0],s=22,facecolors='none',edgecolors='#00e5ff',linewidths=1)
                    else:state['scatter']=None
                    canvas.draw_idle();status.set(f'{len(centers)} preview centers (edge-cut regions omitted).'+(f' Characteristic diameter: {diam:.1f} px.' if diam else '')+' No analysis data changed.')
                except Exception as e:messagebox.showerror('Nanoparticle preview',str(e),parent=win)
            def apply(redetect=False):
                try:
                    q=settings()
                    self.refreshing=True;self.mode.set(NANO)
                    for k in self.svars:self.svars[k].set(getattr(q,k))
                    self.refreshing=False
                    it.settings=q
                    win.destroy();self.status.set('Nanoparticle settings updated. Analyse current image to apply.')
                    if redetect:self.start_jobs([it],True)
                except Exception as e:messagebox.showerror('Nanoparticle settings',str(e),parent=win)
            def auto():values['nano_min_px'].set('8');values['nano_max_px'].set('42');state['points'].clear();line.set_data([],[]);canvas.draw_idle();status.set('Default search range restored.')
            for text,fn in [('Reset range',auto),('Preview boundaries',preview),('Apply settings',apply),('Apply + detect',lambda:apply(True)),('Close',win.destroy)]:ttk.Button(buttons,text=text,command=fn).pack(side='left',fill='x',expand=True,padx=2)
            win._nano_test=(values,click,preview,apply);canvas.draw_idle();return win
        def nano_agglomerates(self):
            if not self.guard():return
            try:
                source=self.cur
                if (source.applied or {}).get('mode')!=NANO:raise ValueError('Analyse densely packed nanoparticles first.')
                q=Settings(**{k:v for k,v in source.applied.items() if k in Settings.__dataclass_fields__});q.mode=NANO_AGG;q.split=False
                target=Item(source.path,source.raw,Calibration(**asdict(source.cal)),source.crop,q,sample=source.sample+' [Agglomerates]',roi=None if source.roi is None else source.roi.copy())
                self.items.append(target);self.set_current(target);self.start_jobs([target],True)
            except Exception as e:self.error(e)
        def nano_missed(self):
            if not self.guard():return
            try:
                q=self.parse_settings();q.mode=NANO;added=append_missed_nano(self.cur,q);self.redraw();self.status.set(f'{len(added)} new nanoparticle candidates; review excluded regions to include.')
            except Exception as e:self.error(e)
        def ring_setup(self):
            if not self.guard():return
            it=self.cur;win=tk.Toplevel(self.root);win.title('Crowded TEM spheres | reference and preview');win.geometry(f'{min(1050,win.winfo_screenwidth()-70)}x{min(780,win.winfo_screenheight()-100)}');win.minsize(650,470);set_app_icon(win)
            top=ttk.Frame(win,padding=7);top.pack(fill='x');ttk.Label(top,text='Mark a representative outer diameter: click opposite edges of one sphere.',style='Title.TLabel',wraplength=740).pack(anchor='w');ttk.Label(top,text='Zoom using the toolbar. Zero = automatic size estimate. Preview does not modify measurements.',wraplength=740).pack(anchor='w')
            values={};fields=ttk.Frame(top);fields.pack(fill='x');self.field(fields,values,'ring_diameter_px','Expected diameter (px)',float(self.svars['ring_diameter_px'].get()));self.field(fields,values,'ring_tolerance','Size tolerance (%)',float(self.svars['ring_tolerance'].get()));self.field(fields,values,'ring_sensitivity','Detection sensitivity (%)',float(self.svars['ring_sensitivity'].get()));self.field(fields,values,'ring_assisted','Ring-assisted detector (off = legacy)',bool(self.svars['ring_assisted'].get()))
            status=tk.StringVar(value='Click two opposite sphere edges, or leave diameter at 0 for automatic.');ttk.Label(win,textvariable=status,padding=4,wraplength=760).pack(side='bottom',fill='x');buttons=ttk.Frame(win,padding=5);buttons.pack(side='bottom',fill='x')
            fig=Figure(figsize=(7,5),dpi=95);ax=fig.add_subplot(111);ax.imshow(it.img,cmap='gray',vmin=0,vmax=1);ax.set_axis_off();fig.subplots_adjust(left=.01,right=.99,top=.99,bottom=.01);canvas=FigureCanvasTkAgg(fig,master=win);nav=NavigationToolbar2Tk(canvas,win,pack_toolbar=False);nav.pack(side='bottom',fill='x');style_toolbar(nav);canvas.get_tk_widget().pack(fill='both',expand=True)
            state={'points':[],'scatter':None};line,=ax.plot([],[],color='#00e5ff',marker='+',lw=1.1)
            def click(e):
                if e.inaxes is not ax or e.button!=1 or nav.mode or e.xdata is None or e.ydata is None:return
                if len(state['points'])==2:state['points'].clear()
                state['points'].append((float(e.xdata),float(e.ydata)));line.set_data(*zip(*state['points']));canvas.draw_idle()
                if len(state['points'])==2:
                    d=math.dist(*state['points']);values['ring_diameter_px'].set(f'{d:.3f}');status.set(f'Reference diameter: {d:.2f} px. This guides the search, not the measured size.')
            canvas.mpl_connect('button_press_event',click)
            def settings():
                q=self.parse_settings();q.mode=RING;q.polarity='Dark'
                for k,v in values.items():setattr(q,k,bool(v.get()) if k=='ring_assisted' else float(v.get()))
                validate(q);return q
            def preview():
                try:
                    q=settings();roi=it.roi if it.roi is not None else np.ones(it.img.shape,bool);status.set('Detecting preview candidates…');win.update_idletasks()
                    if q.ring_assisted:lab,markers,diam=crowded_ring_labels(it.img,roi,q)
                    else:lab,_,_,markers,_,_=analyse_array(it.img,q,it.cal,roi);diam=0
                    centers=np.array([r.centroid for r in measure.regionprops(lab)])
                    if state['scatter'] is not None:state['scatter'].remove()
                    if len(centers):state['scatter']=ax.scatter(centers[:,1],centers[:,0],s=22,facecolors='none',edgecolors='#00e5ff',linewidths=1)
                    else:state['scatter']=None
                    canvas.draw_idle();status.set(f'{len(centers)} preview centers (includes edge candidates).'+(f' Characteristic diameter: {diam:.1f} px.' if diam else '')+' No analysis data changed.')
                except Exception as e:messagebox.showerror('Sphere preview',str(e),parent=win)
            def apply(redetect=False):
                try:
                    q=settings()
                    for k in values:self.svars[k].set(getattr(q,k))
                    win.destroy();self.status.set('Sphere settings updated. Detect outer spheres to apply.')
                    if redetect:self.ring_redetect()
                except Exception as e:messagebox.showerror('Sphere settings',str(e),parent=win)
            def auto():values['ring_diameter_px'].set('0');state['points'].clear();line.set_data([],[]);canvas.draw_idle();status.set('Automatic size search selected.')
            for text,fn in [('Auto size',auto),('Preview centers',preview),('Apply settings',apply),('Apply + detect',lambda:apply(True)),('Close',win.destroy)]:ttk.Button(buttons,text=text,command=fn).pack(side='left',fill='x',expand=True,padx=2)
            win._ring_test=(values,click,preview,apply);canvas.draw_idle();return win
        def ring_reference(self):
            if not self.guard():return
            it=self.cur
            if self.selected is None or it.df.empty:return self.ring_setup()
            d=it.df.loc[it.df.id==self.selected]
            if d.empty:return
            self.svars['ring_diameter_px'].set(float(d.ecd.iloc[0])/math.sqrt(it.cal.x*it.cal.y));self.status.set('Representative diameter set in pixels. Detect outer spheres to apply.')
        def ring_redetect(self):
            if not self.guard():return
            try:
                it=self.cur;old=self.parse_settings();q=textured_settings(it,RING)
                for k in ('ring_assisted','ring_diameter_px','ring_tolerance','ring_sensitivity','tem_inner_contrast','tem_core_level','tem_inner_polarity','min_size','max_size','size_unit','exclude_edge'):setattr(q,k,getattr(old,k))
                if q.ring_assisted:q.min_area=20;q.min_solidity=.78;q.split=True
                self.refreshing=True;self.mode.set(RING)
                for k,v in self.svars.items():v.set(getattr(q,k))
                self.refreshing=False;it.settings=q;self.start_jobs([it],True)
            except Exception as e:self.refreshing=False;self.error(e)
        def ring_missed(self):
            if not self.guard():return
            try:
                q=self.parse_settings();added=append_missed_rings(self.cur,q);self.redraw();self.status.set(f'{len(added)} new sphere candidates. Review edge / excluded regions to include them.')
            except Exception as e:self.error(e)
        def inner_only(self):
            if not self.guard():return
            try:
                if (self.cur.applied or {}).get('mode') not in ('TEM dark particles',RING):raise ValueError('First analyse TEM dark particles.')
                q=self.parse_settings();enrich_core(self.cur,q);self.set_current(self.cur);self.redraw();self.status.set('Outer labels preserved; internal contrast updated.')
            except Exception as e:self.error(e)
        def analyse_mode(self):
            if not self.guard():return
            mode=self.mode.get()
            if mode==VISIBLE_PORES:self.quick_pores()
            elif mode=='TEM dark particles' and (self.cur.applied or {}).get('mode')!=mode:self.tem_spheres()
            elif mode==RING and (self.cur.applied or {}).get('mode') not in ('TEM dark particles',RING):self.ring_redetect()
            elif mode==RING and (self.cur.applied or {}).get('mode') in ('TEM dark particles',RING) and self.cur.labels is not None:
                try:
                    q=self.parse_settings();enrich_core(self.cur,q);self.set_current(self.cur);self.redraw();self.status.set('Inner contrast measured; outer labels preserved. Use Detect outer spheres to resegment.')
                except Exception as e:self.error(e)
            elif mode in (RING,SPIKED) and (self.cur.applied or {}).get('mode')!=mode:
                it=self.cur;q=textured_settings(it,mode);old=self.parse_settings()
                for k in ('min_size','max_size','size_unit','tem_inner_contrast','tem_core_level','tem_inner_polarity','spike_sensitivity','spike_smoothing'):setattr(q,k,getattr(old,k))
                if it.roi is None:
                    bar=printed_jpg_bar(it.raw)
                    if bar and messagebox.askyesno('Exclude annotation?','Exclude lower-left printed scale annotation from detection?',parent=self.root):
                        x,y,u,v=bar;h,w=it.img.shape;it.roi=np.ones(it.img.shape,bool);it.roi[max(0,int(y-h*.09)):,:min(w,int(u+w*.09))]=False
                self.refreshing=True
                for k,v in self.svars.items():v.set(getattr(q,k))
                self.refreshing=False;it.settings=q;self.start_jobs([it],True)
            elif mode=='HRTEM FFT':
                self.cur.settings=self.parse_settings();self.opt['kind']='FFT radial profile';self.pvars['kind'].set('FFT radial profile');self.set_tool('FFT ROI','Original');self.status.set('Drag a rectangle on lattice fringes; then click reciprocal-space peaks.');return
            elif mode=='Profile / thickness':
                self.cur.settings=self.parse_settings();self.opt['kind']='Line profiles';self.pvars['kind'].set('Line profiles');self.set_tool('Intensity profile','Original');self.status.set('Draw a calibrated line across the feature.');return
            else:self.analyse()
        def rod_help(self):
            messagebox.showinfo('Rod measurements','Blue long edges and orange short edges = accepted rod dimensions; orange-only = uncertain proposals; dashed orange = inferred join or edge-cut; yellow = selected. Rectangles estimate a rod envelope, not a traced contour. Use Find missed rods to append proposals without losing reviews. Automatic acceptance is a conservative geometry heuristic, not proof of complete length. Click a line or table row, then Accept or Exclude. Next uncertain selects the next pending line. Draw missing rod by dragging between visible endpoints. Measure width by dragging across the selected rod; Adjust endpoints redraws its length and resets the width. Only accepted lines enter histograms. Hidden ends cannot be reconstructed.',parent=self.root)
        def change_rod_plot(self):
            self.opt['kind']=self.rod_plot.get();self.pvars['kind'].set(self.opt['kind']);
            for k in ('xmin','xmax','ymin','ymax'):self.opt[k]='';self.pvars[k].set('')
            self.redraw_results()
        def change_result_units(self):
            self.opt['result_unit']=self.result_units.get();self.pvars['result_unit'].set(self.opt['result_unit']);
            for k in ('xmin','xmax'):self.opt[k]='';self.pvars[k].set('')
            self.redraw()
        def change_rod_units(self):
            self.result_units.set(self.rod_units.get());self.change_result_units()
        def next_rod(self):
            if not self.guard():return
            start=min(self.selected or 0,len(self.cur.lines))
            for j in list(range(start,len(self.cur.lines)))+list(range(start)):
                if self.cur.lines[j]['status']=='unverified':self.selected=j+1;self.tool.set('Select');self.start=None;self.view.set('Rod segments');self.redraw();return
            self.status.set('No uncertain rods remaining.')
        def review_and_next(self,state):
            if not self.guard() or not self.selected or not 1<=self.selected<=len(self.cur.lines):
                self.status.set('Select a rod from the image or table first.');return
            self.review_rod(state);self.next_rod()
        def remember_rods(self,include_settings=False):
            import copy
            stack=self.cur.cache.setdefault('rod_undo',[]);entry=copy.deepcopy(self.cur.lines)
            if include_settings:entry={'lines':entry,'settings':copy.deepcopy(self.cur.settings),'applied':copy.deepcopy(self.cur.applied)}
            stack.append(entry);del stack[:-20]
        def review_rod(self,state):
            if not self.guard() or not self.selected or not 1<=self.selected<=len(self.cur.lines):
                self.status.set('Select a rod from the image or table first.');return
            l=self.cur.lines[self.selected-1]
            if state=='accepted' and (l.get('inferred_join') or l.get('edge_cut')) and not messagebox.askyesno('Accept uncertain visible length?','This proposal joins fragments or touches an image/ROI edge. It may not represent a complete rod. Include it?',parent=self.root):return
            self.remember_rods();l['status']=state;l['reviewed_by_user']=True;self.cur.history.append({'event':'rod review','line':dict(l)});self.redraw()
        def analyse_all(self):
            if not self.guard():return
            if self.mode.get()==VISIBLE_PORES and not is_pore_item(self.cur):
                self.status.set('Use Analyse current image to create a separate pore entry first. Analyse all uses each image’s existing settings.');return
            try:self.cur.settings=self.parse_settings()
            except Exception as e:self.error(e);return
            for it in self.items:
                if it.include and it.settings.mode==VISIBLE_PORES and it.roi is None:
                    try:
                        it.settings=visible_pore_settings(it);it.roi=propose_pore_surface(it,it.settings)
                    except Exception as e:self.error(e);return
            self.start_jobs([it for it in self.items if it.include],True)
        def analyse(self,confirm=True):
            self.pending=None
            if not self.guard():return
            try:self.cur.settings=self.parse_settings()
            except Exception as e:
                if confirm:self.error(e)
                return
            self.start_jobs([self.cur],confirm)
        def start_jobs(self,items,confirm,corrections_confirmed=False):
            if not items:return
            if not corrections_confirmed and any(has_review_edits(it) for it in items):
                if not confirm:return
                if not messagebox.askyesno('Replace corrections?','Reanalysis replaces automatic segmentation and rod review. Manual particle outlines are retained in compatible particle-region modes. Continue?',parent=self.root):return
            import copy
            self.busy=True;self.cancel.clear();jobs=[]
            for it in items:
                if it.settings.mode in ('HRTEM FFT','Profile / thickness'):continue
                snapshot=Item(it.path,it.raw,copy.deepcopy(it.cal),it.crop,copy.deepcopy(it.settings),it.sample,it.include,roi=it.roi);snapshot.cache=it.cache.copy();jobs.append((it,snapshot))
            if not jobs:self.busy=False;self.status.set('FFT and profile modes use the drawing tools rather than particle segmentation.');return
            self.status.set('Analysing...');self._errors=[];self.progress_window=tk.Toplevel(self.root);self.progress_window.title('Analysis progress');self.progress_window.transient(self.root);self.progress_window.resizable(False,False);set_app_icon(self.progress_window)
            frame=ttk.Frame(self.progress_window,padding=18);frame.pack(fill='both',expand=True);self.progress_text=tk.StringVar(value='Preparing analysis');self.progress_value=tk.DoubleVar(value=0);self.progress_percent=tk.StringVar(value='0%');ttk.Label(frame,textvariable=self.progress_text,wraplength=420).pack(fill='x',pady=5);ttk.Progressbar(frame,variable=self.progress_value,maximum=100,length=420,mode='determinate').pack(fill='x',pady=8);ttk.Label(frame,textvariable=self.progress_percent).pack();ttk.Button(frame,text='Cancel after current image',command=self.cancel_progress).pack(pady=8);self.progress_window.protocol('WM_DELETE_WINDOW',self.cancel_progress);self.progress_window.grab_set();self._progress_started=time.monotonic();self.progress_window.update_idletasks();self.progress_window.geometry('+%d+%d'%(self.root.winfo_rootx()+max(0,(self.root.winfo_width()-self.progress_window.winfo_width())//2),self.root.winfo_rooty()+max(0,(self.root.winfo_height()-self.progress_window.winfo_height())//2)))
            # v101: short analyses finish without a flashing window; it appears only after 0.6 s.
            pw=self.progress_window;pw.grab_release();pw.withdraw()
            def show_progress(pw=pw):
                try:
                    if pw.winfo_exists() and self.busy:pw.deiconify();pw.grab_set()
                except tk.TclError:pass
            self.root.after(600,show_progress)
            def worker():
                for index,(it,snap) in enumerate(jobs):
                    if self.cancel.is_set():break
                    def report(pct,stage):self.q.put(('progress',it.name,index+1,len(jobs),pct,stage))
                    report(0,'Starting')
                    try:
                        run_analysis(snap,report)
                        if it.labels is not None and it.manual and snap.labels is not None and not rod_mode(snap) and morphology_mode(snap)!=FIBRILLAR:
                            lab=snap.labels.copy();manual_ids=set();excluded_ids=set();next_id=int(lab.max())
                            for old_id in sorted(it.manual):
                                mask=it.labels==old_id
                                if not mask.any():continue
                                # Remove entire conflicting automatic regions, never clip manual outlines.
                                overlap=set(np.unique(lab[mask]))-{0}
                                if overlap:lab[np.isin(lab,list(overlap))]=0
                                next_id+=1;lab[mask]=next_id;manual_ids.add(next_id)
                                if old_id in it.excluded:excluded_ids.add(next_id)
                            record_edit(snap,lab,'preserve manual outlines',excluded=snap.excluded|excluded_ids,manual=manual_ids);snap.mask=lab>0
                        self.q.put(('result',it,snap))
                    except Exception as e:
                        log=report_exception('Analysis: '+it.name,e);self.q.put(('error',it.name,str(e)+(f'\nDiagnostic log: {log}' if log else '')));report(100,'Failed')
                self.q.put(('done',))
            threading.Thread(target=worker,daemon=True).start();self.root.after(60,self.poll)
        def poll(self):
            done=False;errors=[]
            while True:
                try:m=self.q.get_nowait()
                except queue.Empty:break
                if m[0]=='progress':
                    _,name,index,total,pct,stage=m;value=((index-1)+pct/100)*100/total;self.progress_value.set(value);elapsed=time.monotonic()-self._progress_started;eta=f'{elapsed*(100-value)/value:.0f} s' if value>2 else 'Estimating…';self.progress_percent.set(f'{value:.0f}% overall | elapsed {elapsed:.0f} s | remaining ~{eta}');self.progress_text.set(f'{index}/{total}: {name}\n{stage}');self.status.set('Analysing '+name)
                elif m[0]=='result':
                    _,it,snap=m
                    # Retain completed image even when cancellation stops the batch.
                    for k in ('labels','work','mask','markers','edge','df','manual','excluded','pending_review','inner_excluded','spike_excluded','undo','lines','applied','cache','warnings'):setattr(it,k,getattr(snap,k))
                    it.history.extend(snap.history)
                elif m[0]=='error':errors.append(m[1]+': '+m[2])
                elif m[0]=='done':done=True
            if errors:self.status.set('; '.join(errors));self._errors=getattr(self,'_errors',[])+errors
            if not done:self.root.after(60,self.poll);return
            self.busy=False;self.progress_window.grab_release();self.progress_window.destroy();self.selected=None;self.tool.set('Select');self.view.set('Rod segments' if self.cur and self.cur.settings.mode=='Rods / needles' else 'Overlay');self.refresh_tree();self.redraw();err=getattr(self,'_errors',[]);self._errors=[]
            if err:self.error('\n'.join(err))
            else:self.status.set('Cancelled; completed images retained.' if self.cancel.is_set() else 'Analysis complete. Inspect mask and overlay before accepting results.')
        def cancel_progress(self):
            self.cancel.set();self.progress_text.set('Cancellation requested; current image will finish before stopping.')
        def gallery(self):
            if self.busy or not self.items:return
            self.commit_group();win=tk.Toplevel(self.root);win.title('Image comparison panel');win.geometry('1050x750');set_app_icon(win)
            side=ttk.Frame(win,padding=8);side.pack(side='left',fill='y');ttk.Label(side,text='Select images (Ctrl / Shift)').pack(anchor='w');lb=tk.Listbox(side,selectmode='extended',exportselection=False,width=35,height=15,bg=C['card'],fg=C['text'],selectbackground=C['accent_soft'],selectforeground=C['text'],font=FONTS['ui']);lb.pack(fill='both',expand=True)
            snapshot=list(self.items)
            for it in snapshot:lb.insert('end',f'{it.sample} | {it.name}')
            lb.selection_set(0,'end');view=tk.StringVar(value='Overlay');columns=tk.StringVar(value='3');page=tk.IntVar(value=0);caption=tk.StringVar();ttk.Combobox(side,textvariable=view,values=['Overlay','Original','Processed','Mask','Labels','Rod segments'],state='readonly').pack(fill='x',pady=4);ttk.Label(side,text='Columns (1–4)').pack();ttk.Spinbox(side,from_=1,to=4,textvariable=columns,width=5).pack();ttk.Label(side,textvariable=caption).pack()
            f=Figure(figsize=(8,6),layout='constrained');canvas=FigureCanvasTkAgg(f,master=win);canvas.get_tk_widget().pack(side='top',fill='both',expand=True);nav=NavigationToolbar2Tk(canvas,win);nav.update();style_toolbar(nav)
            def chosen():return [snapshot[i] for i in lb.curselection() if any(snapshot[i] is it for it in self.items)]
            def render():
                its=chosen();f.clear();cols=max(1,min(4,int(columns.get()) if columns.get().isdigit() else 3));size=cols*3;pages=max(1,math.ceil(len(its)/size));page.set(max(0,min(page.get(),pages-1)));part=its[page.get()*size:(page.get()+1)*size];caption.set(f'Page {page.get()+1}/{pages} | {len(its)} selected')
                for j,it in enumerate(part):
                    ax=f.add_subplot(max(1,math.ceil(len(part)/cols)),cols,j+1);draw_micrograph(ax,it,view.get(),self.opt);ax.set_title(it.sample+'\n'+it.name,fontsize=9)
                canvas.draw_idle()
            def shift(n):page.set(page.get()+n);render()
            def select_all():lb.selection_set(0,'end');page.set(0);render()
            ttk.Button(side,text='Select all',command=select_all).pack(fill='x');ttk.Button(side,text='Refresh panel',command=render).pack(fill='x');ttk.Button(side,text='Previous page',command=lambda:shift(-1)).pack(fill='x');ttk.Button(side,text='Next page',command=lambda:shift(1)).pack(fill='x');ttk.Button(side,text='Export selected overlays to PPT',command=lambda:self.powerpoint(chosen())).pack(fill='x',pady=5);render()
        def toggle_overlay_ids(self):
            self.opt['ids']=bool(self.pvars['ids'].get());self.view.set('Overlay');self.redraw_image()
        def numbered_overlay(self):
            if self.busy or self.cur is None:return
            if not is_pore_item(self.cur) or self.cur.labels is None:
                self.error('Select an analysed pore image first.');return
            path=filedialog.asksaveasfilename(parent=self.root,defaultextension='.png',filetypes=[('PNG','*.png'),('TIFF','*.tif')])
            if path:
                try:save_numbered_overlay(path,self.cur,self.opt);self.status.set('Numbered pore overlay saved: '+path)
                except Exception as e:self.error(e)
        def export_menu(self):
            if self.busy:return
            win=tk.Toplevel(self.root);win.title('Export microscopy');win.transient(self.root);set_app_icon(win);frame=ttk.Frame(win,padding=14);frame.pack(fill='both',expand=True)
            ttk.Label(frame,text='Export scope').pack(anchor='w');ttk.Combobox(frame,textvariable=self.export_scope,values=['Included images','Current image'],state='readonly').pack(fill='x',pady=4)
            for name,fn in [('All results / project',self.export),('Numbered pore overlay → PNG/TIFF',self.numbered_overlay),('Overlay images → PowerPoint',self.powerpoint),('Histogram data → OriginPro',self.origin),('Histogram data → CSV',self.histogram_csv),('Object measurements → OriginPro',self.origin_measurements),('Detach Origin',self.detach_origin),('AI Plot Styling',lambda:__import__('ai_plot_studio').open_studio(self.root,self.pfig))]:ttk.Button(frame,text=name,command=lambda fn=fn:(win.destroy(),fn())).pack(fill='x',pady=4)
        def export_selection(self):
            self.commit_group()
            return ([self.cur] if self.cur is not None else []) if self.export_scope.get()=='Current image' else [it for it in self.items if it.include]
        def detach_origin(self):
            if self.busy:return
            op=sys.modules.get('originpro')
            if op is None:self.status.set('No OriginPro connection in this session.');return
            origin_end(op);self.status.set('Origin detach requested. OriginPro remains open for editing or saving.')
        def powerpoint(self,items=None):
            if self.busy:return
            its=self.export_selection() if items is None else items
            if not its:return
            path=filedialog.asksaveasfilename(parent=self.root,defaultextension='.pptx',filetypes=[('PowerPoint','*.pptx')]);
            if path:
                try:export_overlay_pptx(path,its,self.opt)
                except Exception as e:self.error(e);return
                self.status.set('PowerPoint saved: '+path+' | No active PowerPoint connection.')
                # Launch the saved file independently. No COM session or document lock is held by AiSight.
                import os
                if sys.platform=='win32' and messagebox.askyesno('PowerPoint exported','Presentation saved. Open it in PowerPoint now?',parent=self.root):
                    try:os.startfile(path)
                    except OSError as e:self.error('Presentation saved, but could not open it automatically: '+str(e))
        def histogram_csv(self):
            if self.busy:return
            self.commit_group();path=filedialog.asksaveasfilename(parent=self.root,defaultextension='.csv',filetypes=[('CSV','*.csv')]);
            if path:
                try:histogram_export_table([it for it in self.items if it.include],self.opt).to_csv(path,index=False);self.status.set('Histogram CSV saved: '+path)
                except Exception as e:self.error(e)
        def open_labels(self):
            # Enter review safely, rather than leaving a destructive editing tool armed.
            self.set_tool('Select','Labels')
            self.status.set('Labels: one colored region per detected object. Click a region to inspect its size. Use ? for help.')
        def labels_help(self):
            win=tk.Toplevel(self.root);win.title('Labels — how to check particle detection');win.geometry('720x650');win.minsize(520,420);win.transient(self.root)
            outer=ttk.Frame(win,padding=12);outer.pack(fill='both',expand=True)
            ttk.Label(outer,text='How to use the Labels view',style='Title.TLabel').pack(anchor='w',pady=(0,5))
            ttk.Label(outer,text='One label = one measured region. Colors identify regions, not sizes, materials or acceptance status.',wraplength=650).pack(anchor='w',fill='x')
            demo=tk.Canvas(outer,height=150,bg=C['card'],highlightthickness=0);demo.pack(fill='x',pady=8)
            def diagram(e=None):
                demo.delete('all');w=demo.winfo_width();cw=w/3
                for j,title in enumerate(('Correct labels','Merged particles','Split particle')):
                    x=j*cw;cx=x+cw/2;cy=62;r=min(27,cw/5)
                    demo.create_rectangle(x+4,4,x+cw-4,109,fill='#222222',outline='')
                    if j==0:
                        for dx,col in [(-r,'#55a5d8'),(r,'#e5a04c')]:demo.create_oval(cx+dx-r,cy-r,cx+dx+r,cy+r,fill=col,outline='#eeeeee')
                    elif j==1:
                        for dx in (-r*.72,r*.72):demo.create_oval(cx+dx-r,cy-r,cx+dx+r,cy+r,fill='#55a5d8',outline='')
                    else:
                        demo.create_arc(cx-r,cy-r,cx+r,cy+r,start=90,extent=180,fill='#55a5d8',outline='',style='pieslice');demo.create_arc(cx-r,cy-r,cx+r,cy+r,start=-90,extent=180,fill='#e5a04c',outline='',style='pieslice')
                    demo.create_text(cx,122,text=title,fill=C['text'],font=FONTS['ui'])
                    demo.create_text(cx,140,text=('Two distinct regions','Use Split','Use Merge')[j],fill=C['muted'])
            demo.bind('<Configure>',diagram)
            body=ttk.Frame(outer);body.pack(fill='both',expand=True)
            sb=ttk.Scrollbar(body);sb.pack(side='right',fill='y');txt=tk.Text(body,wrap='word',height=12,yscrollcommand=sb.set,padx=8,pady=8);style_text(txt);txt.pack(side='left',fill='both',expand=True);sb.configure(command=txt.yview)
            txt.insert('1.0', '1. Analyse your image first. For dark TEM spheres use select TEM dark particles and Analyse current image.\n\n2. Click Labels. Each colored region has its own ID. Black inside the analysed area is unlabeled background; the original footer is not analyzed. Neighboring colors may look similar. Click a region with Select to see its ID and particle size in yellow and highlight the matching table row.\n\n3. Compare with Mask and Overlay. A good mask can still contain merged or split labels. Labels may include excluded objects; use Overlay or the table State column to check acceptance.\n\n4. Two touching particles share one label? Choose Split merged particle and drag a line completely across the merged object, through its neck.\n\n5. One particle has several labels? Choose Merge fragments, click the first fragment, then the adjacent fragment. Only touching labels can be merged.\n\n6. Background or debris counted as a particle? Choose Exclude / restore and click the unwanted region. Click again to restore manual exclusion. For many tiny objects, use the Minimum particle size filter and Apply size limits. Filters do not repair boundaries.\n\n7. Use Undo (Ctrl+Z) to reverse edits. Switch to Overlay to confirm accepted outlines and check the histogram. Reanalysis replaces manual segmentation edits, so save your project first.\n\nTip: If clicks do not select a particle, turn off the Matplotlib pan/zoom tool. The colors in Labels are unrelated to the green/yellow/orange outline legend.')
            txt.configure(state='disabled')
            buttons=ttk.Frame(outer);buttons.pack(fill='x',pady=(8,0))
            ttk.Button(buttons,text='Open Labels',style='Accent.TButton',command=lambda:(self.open_labels(),win.destroy())).pack(side='left')
            ttk.Button(buttons,text='Close help',command=win.destroy).pack(side='right')
            return win
        def set_view(self,v):self.start=None;self.view.set(v);self.redraw_image()
        def set_tool(self,t,v=None):
            self.tool.set(t)
            if v is not None:self.view.set(v)
            self.change_tool()
        # Set view explicitly where necessary; selecting FFT tool switches to reciprocal space.
        def tool_choice(self):
            if self.tool.get()=='Scale line':
                self.tool.set('Select');self.zoom_scale()
            elif self.tool.get().startswith('Region '):
                self.start_region('Exclude',self.tool.get().split(' ',1)[1].capitalize())
            else:self.change_tool()
        def ai_help84(self):
            messagebox.showinfo('Install local models','Use a separate Python environment (not the AiSight executable). MicroSAM: see INSTALL_SEM_AI_V89.txt in the build. Its EM models were trained on biological structures, not inorganic crystals; review all masks. MobileSAM: install CPU PyTorch, torchvision and MobileSAM from https://github.com/ChaoningZhang/MobileSAM; download mobile_sam.pt from that repository. Select the Python executable and checkpoint here. For Ollama: install https://ollama.com/download, pull a supported local vision model, start Ollama and choose the installed model. No external Python is required. Inference is local; initial installation needs internet. Ollama outlines are approximate proposals, not pixel-validated masks. Cancelling its client does not guarantee immediate server-side unloading.',parent=self.root)
        def ai_settings84(self):
            from sem_vision_ui import open_dialog
            return open_dialog(self)
        def legacy_ai_settings84(self):
            if not self.guard():return
            if rod_mode(self.cur) or morphology_mode(self.cur)==FIBRILLAR or self.mode.get() in ('Rods / needles',FIBRILLAR,'HRTEM FFT','Profile / thickness'):
                messagebox.showinfo('AI detection','Use Mixed morphology or a particle-region mode.',parent=self.root);return
            import sem_local_ai as ai
            w=tk.Toplevel(self.root);w.title('AI particle detection');w.transient(self.root);f=ttk.Frame(w,padding=12);f.pack(fill='both',expand=True)
            saved=ai.load_config91();defaults={'tag':'qwen2.5vl:3b','micro_model':'vit_t_em_organelles','cellpose_model':'cyto3'}
            fields={k:tk.StringVar(w,value=saved.get(k,defaults.get(k,''))) for k in ai.HELP91}
            flags={n:tk.BooleanVar(w,value=n in saved.get('engines',['Ollama morphology guidance'])) for n in ai.ENGINES}
            profile=tk.StringVar(w,value=saved.get('profile','Eco'));scope=tk.StringVar(w,value=saved.get('scope','Entire image'));strategy=tk.StringVar(w,value=saved.get('strategy','Combined'));iou=tk.DoubleVar(w,value=saved.get('iou',.7));remember=tk.BooleanVar(w,value=True)
            note=tk.StringVar(w);check=tk.StringVar(w,value='No automatic search or download. Enter only the settings for selected engines.')
            book=ttk.Notebook(f);book.pack(fill='both',expand=True);analysis=ttk.Frame(book,padding=8);setup=ttk.Frame(book,padding=8);book.add(analysis,text='Analysis');book.add(setup,text='Model setup')
            descriptions=['Chooses a conventional mode (counts as geometry)','EM-trained SAM masks (biological EM)','Independent lightweight SAM masks','Instance segmentation; use a model trained on your exported outlines','Locates particles; bundled MobileSAM draws the outline']
            for n,d in zip(ai.ENGINES,descriptions):
                ttk.Checkbutton(analysis,text=n+' — '+d,variable=flags[n]).pack(anchor='w',pady=3)
            for title,v,options in [('Performance',profile,list(ai.PROFILES)),('Region',scope,['Entire image','Visible zoom','Selected ROI']),('Strategy',strategy,['Combined','Strict consensus','Independent comparison'])]:
                ttk.Label(analysis,text=title).pack(anchor='w');ttk.Combobox(analysis,textvariable=v,values=options,state='readonly').pack(fill='x',pady=(0,4))
            ttk.Label(analysis,text='Minimum mask agreement (IoU, 0.4–0.95)').pack(anchor='w');ttk.Entry(analysis,textvariable=iou).pack(fill='x')
            ttk.Label(analysis,textvariable=note,wraplength=550).pack(fill='x',pady=5)
            def update(*_):
                limit,grid,threads,device=ai.PROFILES[profile.get()];note.set(f'{limit} px tiles • {grid} × {grid} grid • up to {threads} threads. Engines run sequentially. Only dedicated-mask agreement counts as strict consensus. All imported regions require review.')
            profile.trace_add('write',update);update()
            def help_field(k):
                h=tk.Toplevel(w);h.title('Setup help');h.transient(w);t=tk.Text(h,width=76,height=9,wrap='word');t.pack(fill='both',expand=True,padx=10,pady=10);t.insert('1.0',ai.HELP91[k]);t.configure(state='disabled')
                def copy_help():h.clipboard_clear();h.clipboard_append(ai.HELP91[k])
                ttk.Button(h,text='Copy instructions',command=copy_help).pack(pady=5)
            entries={}
            for k,title in [('mobile_python','MobileSAM Python executable'),('checkpoint','MobileSAM checkpoint (.pt)'),('micro_python','MicroSAM Python executable'),('micro_model','MicroSAM model name'),('cellpose_python','Cellpose Python executable'),('cellpose_model','Cellpose model name or trained model file'),('tag','Ollama model tag')]:
                if k not in fields:fields[k]=tk.StringVar(w,value=saved.get(k,defaults.get(k,'')))
                ttk.Label(setup,text=title).pack(anchor='w',pady=(5,0));r=ttk.Frame(setup);r.pack(fill='x');e=ttk.Entry(r,textvariable=fields[k],width=48);e.pack(side='left',fill='x',expand=True);entries[k]=e
                if k in ('mobile_python','micro_python','checkpoint','cellpose_python','cellpose_model'):ttk.Button(r,text='Browse',command=lambda k=k:fields[k].set(filedialog.askopenfilename(parent=w) or fields[k].get())).pack(side='left')
                ttk.Button(r,text='?',width=3,command=lambda k=k:help_field(k)).pack(side='left')
            ttk.Checkbutton(setup,text='Remember configuration',variable=remember).pack(anchor='w',pady=8)
            ttk.Label(f,textvariable=check,wraplength=550).pack(fill='x',pady=5)
            def collect():return {k:v.get().strip().strip('"') for k,v in fields.items()}
            def selected():return [n for n in ai.ENGINES if flags[n].get()]
            def validate():
                modes=selected();c=collect()
                if not modes:check.set('Select at least one engine.');return False
                missing=ai.missing91(modes,c)
                if missing:
                    k=missing[0];book.select(setup);entries[k].focus_set();check.set('Missing or invalid setting: '+k.replace('_',' ')+'. Click ? for instructions.');help_field(k);return False
                return True
            def verify():
                if not validate():return
                check.set('Entered paths / names are valid syntactically. Dependencies and inference are checked when running; no environment search performed.')
            ttk.Button(setup,text='Verify entered paths',command=verify).pack(fill='x')
            def launch():
                if not validate():return
                modes=selected();c=collect()
                try:threshold=float(iou.get());assert .4<=threshold<=.95
                except Exception:check.set('Enter IoU between 0.4 and 0.95.');return
                if strategy.get()=='Strict consensus' and not all(n in modes for n in ('MicroSAM','MobileSAM')):check.set('Strict consensus requires MicroSAM AND MobileSAM.');return
                if 'MicroSAM' in modes and not messagebox.askyesno('MicroSAM weights','MicroSAM may download weights if they are not cached. Proceed with this explicitly selected model?',parent=w):return
                c.update(engines=modes,profile=profile.get(),scope=scope.get(),strategy=strategy.get(),iou=threshold)
                if remember.get():
                    try:ai.save_config91(c)
                    except OSError as ex:messagebox.showwarning('Settings not saved',str(ex),parent=w)
                if getattr(self,'_vision_external_setup',False):
                    # v101: external engines run through AiSight Vision (shared fusion, scores and review).
                    self._vision_external_setup=False
                    try:ai.save_config91(c)
                    except OSError as ex:messagebox.showwarning('Settings not saved',str(ex),parent=w);return
                    w.destroy();from sem_vision_ui import open_dialog;import sem_vision as sv;open_dialog(self,retry={'method':sv.METHODS[3]});return
                self._ai91_config=c;self._ai84_settings=('Combined AI',profile.get(),'','','');self._ai85_scope=scope.get();w.destroy();self.ai_run84()
            ttk.Button(f,text='Save and return to AiSight Vision' if getattr(self,'_vision_external_setup',False) else 'Start AI detection',style='MicroscopyPrimary.TButton',command=launch).pack(fill='x',pady=4)
            def cancel_setup():
                if getattr(self,'_vision_external_setup',False):self._vision_external_setup=False
                w.destroy()
            w.protocol('WM_DELETE_WINDOW',cancel_setup)
        def ai_run84(self):
            if not self.guard():return
            from sem_local_ai import run,ensemble91
            it=self.cur;mode,profile,python,weights,tag=self._ai84_settings;h,w=it.img.shape;xl=sorted(self.ax.get_xlim());yl=sorted(self.ax.get_ylim());x0=max(0,int(np.floor(xl[0])));x1=min(w,int(np.ceil(xl[1]))+1);y0=max(0,int(np.floor(yl[0])));y1=min(h,int(np.ceil(yl[1]))+1)
            scope=getattr(self,'_ai85_scope','Entire image')
            if scope=='Entire image':x0,y0,x1,y1=0,0,w,h
            elif scope=='Visible zoom' and self.view.get()=='FFT':self.error('Select the micrograph view before using visible zoom.');return
            elif scope=='Selected ROI':
                if it.roi is None or not it.roi.any():self.error('Draw a non-empty ROI first.');return
                yy,xx=np.nonzero(it.roi);x0,y0,x1,y1=int(xx.min()),int(yy.min()),int(xx.max())+1,int(yy.max())+1
            if x1<=x0 or y1<=y0:return
            roi=it.roi[y0:y1,x0:x1].copy() if it.roi is not None else None
            image=it.img[y0:y1,x0:x1].copy();self.busy=True;cancel=threading.Event();q=queue.Queue();pop=tk.Toplevel(self.root);pop.title('Local AI analysis');pop.transient(self.root);f=ttk.Frame(pop,padding=20);f.pack();msg=tk.StringVar(value='Preparing model…');clock=tk.StringVar();ttk.Label(f,textvariable=msg,wraplength=380).pack();bar=ttk.Progressbar(f,mode='determinate',length=350,maximum=100);bar.pack(pady=8);ttk.Label(f,textvariable=clock).pack();ttk.Button(f,text='Cancel',command=cancel.set).pack(pady=8);pop.protocol('WM_DELETE_WINDOW',cancel.set);pop.update_idletasks();pop.geometry('+%d+%d'%(self.root.winfo_rootx()+max(0,(self.root.winfo_width()-pop.winfo_width())//2),self.root.winfo_rooty()+max(0,(self.root.winfo_height()-pop.winfo_height())//2)));pop.grab_set();start=time.monotonic()
            def worker():
                try:
                    callback=lambda text:q.put(('stage',text))
                    if mode=='Combined AI':
                        c=self._ai91_config;result=ensemble91(image,c['engines'],c,profile,cancel,callback,roi,c['iou'],c['strategy'])
                    else:result=run(image,mode,python,weights if mode in ('MobileSAM','MicroSAM') else tag,profile,cancel,callback,roi)
                    q.put(('done',result))
                except Exception as e:q.put(('error',str(e)))
            eta=[None];percent=[0.]
            def poll():
                clock.set(f'{percent[0]:.0f}% | elapsed {time.monotonic()-start:.0f} s | remaining: '+('estimating…' if eta[0] is None else f'{max(0,eta[0]-time.monotonic()):.0f} s (estimated)'))
                try:kind,data=q.get_nowait()
                except queue.Empty:self.root.after(150,poll);return
                if kind=='stage':
                    done,total,text,remaining=data;eta[0]=None if remaining is None else time.monotonic()+remaining;percent[0]=100*done/max(1,total);msg.set(text);bar.configure(value=percent[0]);self.root.after(150,poll);return
                self.busy=False;bar.stop();pop.grab_release();pop.destroy()
                if cancel.is_set():self.status.set('AI detection cancelled; no candidates imported. Ollama server may still be finishing its request.');messagebox.showinfo('AI cancelled',self.status.get(),parent=self.root);return
                if kind=='error':self.error(data);return
                try:
                    if it.labels is None and mode in ('MicroSAM','MobileSAM','Ollama morphology guidance','Combined AI') and data[1].get('strategy')!='Independent comparison':it.settings.mode=MIXED
                    report=data[1] if isinstance(data[1],dict) else {};comparison=report.pop('_comparison_masks',None)
                    count=0 if report.get('strategy')=='Independent comparison' else import_ai_masks84(it,data[0],x0,y0,mode);
                    self.set_current(it);self.view.set('Overlay');self.workflow.set('Review');self.change_workflow85();self.after_edit();self.status.set(f'{count} AI candidates excluded pending review. Use Exclude / restore to accept individual valid boundaries.')
                    report['imported']=count;report['import_rejected']=len(data[0])-count
                    from sem_local_ai import save_report
                    path=save_report(report)
                    summary=(('Morphology guidance: '+report.get('description','')[:700]+'\nMasks: conventional segmentation, not AI masks.\n') if 'guidance' in report else '')+f"Tiles: {report.get('tiles_completed','?')}/{report.get('tiles_total','?')}\nRaw proposals: {report.get('raw_proposals','?')}\nInvalid / size rejected: {report.get('invalid_or_size',0)}\nInternal edge rejected: {report.get('edge_rejected',0)}\nROI rejected: {report.get('roi_rejected',0)}\nOverlap / import rejected: {report['import_rejected']}\nImported for review: {count}\nDiagnostic log: {path}"
                    if comparison is not None:
                        details='\n'.join(f'{n}: {len(m)} proposals' for n,m in comparison.items())+'\nDedicated mask agreement: '+str(report.get('agreement',0))+'\nFailures: '+str(report.get('errors',{}))
                        messagebox.showinfo('Combined AI results',details+'\nImported for review: '+str(count)+'\nDiagnostic: '+path,parent=self.root)
                        self.ai_compare91(it,image,comparison,x0,y0,report)
                        return
                    if not count:
                        if messagebox.askyesno('No AI particles detected',summary+'\n\nRun conventional detection instead? Results will be conventional, not AI.',parent=self.root):self.analyse()
                    else:messagebox.showinfo('AI detection complete',summary+'\n\nRight-click individual valid outlines to accept.',parent=self.root)
                except Exception as e:self.error(e)
            threading.Thread(target=worker,daemon=True).start();self.root.after(150,poll)
        def ai_compare91(self,it,image,comparison,x0,y0,report):
            from matplotlib.figure import Figure
            from matplotlib.backends.backend_tkagg import FigureCanvasTkAgg
            w=tk.Toplevel(self.root);w.title('AI comparison — independent masks');f=ttk.Frame(w,padding=8);f.pack(fill='both',expand=True)
            from sem_local_ai import compare91
            _,groups=compare91(comparison,report['threshold']); options=list(comparison)+['Agreement view']
            name=tk.StringVar(w,value='Agreement view');ttk.Combobox(f,textvariable=name,values=options,state='readonly').pack(fill='x')
            ttk.Label(f,text='Green: both dedicated models agree. Amber: unmatched / other evidence. All proposals need review.',wraplength=650).pack(fill='x')
            fig=Figure(figsize=(7,5));ax=fig.add_subplot(111);canvas=FigureCanvasTkAgg(fig,master=f);canvas.get_tk_widget().pack(fill='both',expand=True)
            def draw91(*_):
                ax.clear();ax.imshow(image,cmap='gray',vmin=0,vmax=1)
                rows=[(g['mask'],'#55dc98' if g['segmentation_agreement'] else '#e9c35a') for g in groups] if name.get()=='Agreement view' else [(m,'#35d8ed') for m in comparison[name.get()]]
                for (m,x,y),col in rows:
                    for pts in measure.find_contours(np.pad(m,1),.5):ax.plot(pts[:,1]+x-1,pts[:,0]+y-1,color=col,lw=.8)
                ax.set_title(name.get()+' | '+str(len(rows))+' proposals');ax.set_axis_off();canvas.draw_idle()
            name.trace_add('write',draw91);draw91()
            def import_selected():
                if self.cur is not it or self.busy:messagebox.showwarning('Review','Return to the original sample first.',parent=w);return
                if it.labels is None:it.settings.mode=MIXED
                masks=[g['mask'] for g in groups if report['strategy']!='Strict consensus' or g['segmentation_agreement']] if name.get()=='Agreement view' else comparison[name.get()]
                n=import_ai_masks84(it,masks,x0,y0,name.get());self.set_current(it);self.after_edit();messagebox.showinfo('Review',str(n)+' non-overlapping proposals imported, excluded until accepted.',parent=w)
            ttk.Button(f,text='Import displayed proposals for review',command=import_selected).pack(fill='x')
        def wheel_zoom(self,e):
            if not self.cur or self.busy or e.inaxes is not self.ax or self.view.get()=='FFT' or e.xdata is None:return
            f=0.8 if e.step>0 else 1.25;x,y=e.xdata,e.ydata;xl=self.ax.get_xlim();yl=self.ax.get_ylim();self.ax.set_xlim(x+(xl[0]-x)*f,x+(xl[1]-x)*f);self.ax.set_ylim(y+(yl[0]-y)*f,y+(yl[1]-y)*f);self.canvas.draw_idle()
        def change_tool(self):
            self.points=[];self.start=None;self.merge_id=None;t=self.tool.get();self.region_artist=None
            if hasattr(self,'manual_buttons'):
                for b,key in self.manual_buttons:b.configure(style='MicroscopyActiveView.TButton' if key==t else 'TButton')
                self.manual_help.set({'Smart particle':'Smart (MobileSAM): left-click the middle of a clearly visible particle to outline it. Right-click a neighbour that was wrongly included to exclude it and redraw. Radius x5 = largest particle radius you expect (px).','Add polygon':'Click boundary vertices; Enter or double-click to register.','Freehand particle':'Hold the left mouse button and roughly trace the particle (tip: draw 1–5 clean examples, then Find similar fits that shape to all similar particles). With "Snap to edges" the outline is pulled to the nearest edge/contrast within about a quarter of the traced width.','Add rectangle':'Drag along the long axis, then enter width in pixels.','Add ellipse':'Drag across opposite corners of the ellipse.','Add circle':'Drag from center to circumference.','Measure length':'Drag between endpoints; stored separately from particle areas.','Remove particles brush':'Click or drag over unwanted particles to remove entire outlines. Undo restores one stroke.'}.get(t,'Select existing regions; right-click toggles acceptance.'))
            if t in ('Smart particle','Add rectangle','Add ellipse','Add circle','Measure length','Remove particles brush') and self.nav.mode:
                if 'pan' in str(self.nav.mode).lower():self.nav.pan()
                else:self.nav.zoom()
            if t in ('Add polygon','Freehand particle'):
                if self.nav.mode:
                    if 'pan' in str(self.nav.mode).lower():self.nav.pan()
                    else:self.nav.zoom()
                self.status.set('Click vertices; Enter or double-click finishes. Wheel zoom; middle drag pans.' if t=='Add polygon' else 'Hold left mouse button to trace; release to register.')
            if t in ('Measure length','Rod width','Rod endpoints') and rod_mode(self.cur):
                self.view.set('Rod segments');self.status.set({'Measure length':'Drag from one visible rod end to the other.','Rod width':'Select a rod, then drag a transverse width line across it.','Rod endpoints':'Select a rod, then redraw between its visible endpoints; width resets.'}[t])
            elif t=='FFT spot':self.view.set('FFT')
            elif t=='Scale line':
                self.view.set('Full original')
                if self.nav.mode:
                    if 'pan' in str(self.nav.mode).lower():self.nav.pan()
                    elif 'zoom' in str(self.nav.mode).lower():self.nav.zoom()
                self.status.set('Scale calibration: drag the magenta line along the original scale bar, then enter its length in nm.')
            elif t in ('ROI polygon','Exclude ROI polygon','FFT ROI'):self.view.set('Original')
            elif self.view.get() in ('FFT','Full original'):self.view.set('Overlay')
            self.redraw_image()
        def clear_points(self):self.points=[];self.start=None;self.redraw_image()
        def pos(self,e):
            return (float(e.xdata),float(e.ydata)) if e.inaxes is self.ax and e.xdata is not None and e.ydata is not None else None
        def label_at(self,p):
            if self.cur.labels is None:return 0
            x,y=map(lambda a:int(round(a)),p);h,w=self.cur.labels.shape
            if not (0<=x<w and 0<=y<h):return 0
            pid=int(self.cur.labels[y,x])
            if not pid and morphology_mode(self.cur)==FIBRILLAR:
                a,b=max(0,y-8),max(0,x-8);patch=self.cur.labels[a:min(h,y+9),b:min(w,x+9)];pts=np.argwhere(patch>0)
                if len(pts):
                    yy,xx=pts[np.argmin(np.sum((pts-[y-a,x-b])**2,axis=1))];pid=int(patch[yy,xx])
            return pid
        def press(self,e):
            if not self.cur or self.busy or self.nav.mode:return
            if e.button==2 and e.inaxes is self.ax:
                self._middle_pan=(e.x,e.y,self.ax.get_xlim(),self.ax.get_ylim());return
            self.canvas.get_tk_widget().focus_set()
            p=self.pos(e)
            if p is None:return
            it=self.cur;t=self.tool.get()
            if t=='Scale line' and e.button==1 and self.view.get()!='FFT':
                self.start=p;self.update_drag(p);return
            if t not in ('Select','FFT spot') and p[1]>=it.crop-.5:return
            pid=self.label_at(p) if self.view.get()!='FFT' else 0
            try:
                if t=='FFT spot':
                    it.fft_spots.append(fft_spot(it,*p));it.history.append({'event':'FFT spot','spot':it.fft_spots[-1]});self.status.set(f"d = {physical_text(it.fft_spots[-1]['spacing'],it.cal.unit,self.opt,5)}");self.redraw();return
                if self.view.get()=='FFT':return
                if morphology_mode(it)==FIBRILLAR and t in ('Auto add','Smart particle','Add rectangle','Add ellipse','Add polygon','Freehand particle','Add circle','Brush','Erase','Remove particles brush','Split line','Merge'):
                    self.status.set('Use ROI or threshold changes and reanalyse the network. Branch labels cannot be painted or merged.');return
                if rod_mode(it) and t in ('Exclude / restore','Auto add','Smart particle','Add rectangle','Add ellipse','Add polygon','Freehand particle','Add circle','Brush','Erase','Remove particles brush','Split line','Merge'):
                    self.status.set('Use the rod review buttons for visible line measurements.');return
                if t=='Remove particles brush' and e.button==1:
                    self.start=p;self.brush=[p];self.removal_preview(p);return
                if t.startswith('Region '):
                    if e.button!=1:return
                    if not self.region_options or it.labels is None or rod_mode(it):return
                    if t=='Region polygon':
                        self.points.append(p);self.update_region_outline(self.points)
                        if getattr(e,'dblclick',False) and len(self.points)>=3:self.finish_polygon()
                    else:self.start=p;self.brush=[p];self.update_region_outline([p])
                    return
                if t=='Smart particle' and e.button==3 and getattr(self,'_sam_last',None) and self._sam_last['item'] is it and pid==self._sam_last['pid']:
                    self.sam_exclude(it,p);return
                if e.button==3 and pid and t!='Exclude / restore' and not rod_mode(it) and morphology_mode(it)!=FIBRILLAR:
                    self.particle_menu(it,pid,e);return
                if e.button==3 or t=='Exclude / restore':
                    if rod_mode(it):return
                    if pid:
                        if pid in it.excluded and pid in edge_review_ids(it) and not messagebox.askyesno('Include partial region?','This region touches the image or ROI boundary. Its measured size may be truncated. Include it anyway?',parent=self.root):return
                        toggle_particle(it,pid);self.after_edit()
                    return
                if t=='Select':
                    if rod_mode(it):
                        distances=[]
                        for l in it.lines:
                            a=np.array([l['x0'],l['y0']]);b=np.array([l['x1'],l['y1']]);d=b-a;z=np.clip((np.array(p)-a)@d/max(d@d,1e-9),0,1);distances.append(np.linalg.norm(np.array(p)-a-z*d))
                        pid=int(np.argmin(distances))+1 if distances and min(distances)<15 else 0
                    self.selected=pid;self.redraw_image();self.highlight_row(pid);return
                if t in ('Add polygon','ROI polygon','Exclude ROI polygon'):
                    if e.button!=1:return
                    self.points.append(p)
                    if t=='Add polygon' and getattr(e,'dblclick',False) and len(self.points)>=3:self.finish_polygon()
                    else:self.redraw_image()
                    return
                if t=='Freehand particle':
                    if e.button==1:self.start=p;self.points=[p]
                    return
                if t=='Smart particle':
                    if e.button!=1:return
                    if pid:self.selected=pid;self.redraw_image();self.highlight_row(pid);return
                    if self.sam_available():
                        self.sam_add(it,p);return
                    if getattr(self,'_vision_smart',False):
                        from sem_vision import smart_select
                        m=smart_select(it.img,p,max(15,min(180,int(float(self.brushsize.get())*5))),it.roi,None if it.labels is None else it.labels>0)
                    else:m=smart_candidate(it,p,max(15,min(150,int(float(self.brushsize.get())*5))))
                    preview=self.ax.contour(m.astype(float),levels=[.5],colors=['yellow'],linewidths=1.5);self.canvas.draw()
                    if messagebox.askyesno('Smart particle','Accept the yellow local outline as one particle? Inspect for merged or truncated objects.',parent=self.root):
                        register_manual_mask(it,m,'smart selection');self.after_edit()
                    else:self.redraw_image()
                    return
                if t=='Auto add':
                    if it.labels is None:raise ValueError('Analyse first.')
                    if pid:return
                    x,y=map(lambda z:int(round(z)),p)
                    if not (0<=y<it.img.shape[0] and 0<=x<it.img.shape[1]):return
                    w=it.work;radius=max(6,min(150,int(float(self.brushsize.get())*5))); yy,xx=np.ogrid[:w.shape[0],:w.shape[1]];limit=(xx-x)**2+(yy-y)**2<=radius**2;seed=np.zeros(w.shape,bool);seed[y,x]=True;v=float(w[y,x]);allowed=limit&(it.labels==0)&(w>max(.03,v-.16));m=ndi.binary_propagation(seed,mask=allowed);paint_mask(it,m);self.after_edit();return
                if t=='Merge':
                    if not pid:return
                    if self.merge_id is None:self.merge_id=pid;self.selected=pid;self.status.set('Click adjacent particle to merge');self.redraw_image()
                    else:merge_particles(it,self.merge_id,pid);self.merge_id=None;self.after_edit()
                    return
                if t=='Accept / reject rod':
                    if not it.lines:return
                    best=None;dist=1e9
                    for l in it.lines:
                        a=np.array([l['x0'],l['y0']]);b=np.array([l['x1'],l['y1']]);d=b-a;z=np.clip((np.array(p)-a)@d/max(d@d,1e-9),0,1);v=np.linalg.norm(np.array(p)-a-z*d)
                        if v<dist:best=l;dist=v
                    if dist<=15:
                        self.remember_rods();best['status']={'unverified':'accepted','accepted':'rejected','rejected':'unverified'}[best['status']];best['reviewed_by_user']=True;it.history.append({'event':'rod review','line':dict(best)});self.status.set('Rod: '+best['status']);self.redraw()
                    return
                self.start=p;self.brush=[p]
            except Exception as ex:self.error(ex)
        def update_drag(self,p):
            # Reuse two lightweight artists; never rerun image analysis during dragging.
            if self.start is None:return
            import matplotlib.patheffects as pe
            x,y=self.start;u,v=p;length=math.hypot(u-x,v-y)
            if self.drag_artist is None:
                self.drag_artist,=self.ax.plot([x,u],[y,v],color='#ff35dc',lw=.9,marker='+',ms=5,zorder=100,path_effects=[pe.withStroke(linewidth=1.6,foreground='black')])
                self.drag_text=self.ax.annotate('',(u,v),xytext=(8,10),textcoords='offset points',color='white',fontsize=10,zorder=101,bbox=dict(facecolor='#35142e',alpha=.9,edgecolor='none',pad=3))
            self.drag_artist.set_data([x,u],[y,v]);self.drag_text.xy=(u,v);self.drag_text.set_text(f'{math.hypot((u-x)*self.cur.cal.x,(v-y)*self.cur.cal.y):.3g} {self.cur.cal.unit} ({length:.1f} px)');self.canvas.draw_idle()
        def adjust_brush(self,delta):
            try:r=float(self.brushsize.get())
            except ValueError:r=7
            self.brushsize.set(str(int(max(1,min(200,r+delta)))))
        def removal_preview(self,p):
            from matplotlib.patches import Circle
            try:r=float(self.brushsize.get())
            except ValueError:return
            if not np.isfinite(r) or not 1<=r<=200:return
            if getattr(self,'remove_cursor',None) is None:
                self.remove_cursor=Circle(p,r,facecolor='#ff5252',edgecolor='#ff5252',alpha=.3,zorder=112);self.ax.add_patch(self.remove_cursor)
            else:self.remove_cursor.center=p;self.remove_cursor.radius=r
            if self.start is not None:
                xy=np.asarray(self.brush);width=2*r*abs(self.ax.transData.transform((1,0))[0]-self.ax.transData.transform((0,0))[0])*72/self.fig.dpi
                if getattr(self,'remove_trail',None) is None:self.remove_trail,=self.ax.plot([],[],color='#ff5252',alpha=.25,solid_capstyle='round',zorder=111)
                self.remove_trail.set_data(xy[:,0],xy[:,1]);self.remove_trail.set_linewidth(max(.5,width))
            self.canvas.draw_idle()
        def motion(self,e):
            if getattr(self,'_middle_pan',None):
                x,y,xl,yl=self._middle_pan;dx=(e.x-x)*(xl[1]-xl[0])/max(self.ax.bbox.width,1);dy=(e.y-y)*(yl[1]-yl[0])/max(self.ax.bbox.height,1);self.ax.set_xlim(xl[0]-dx,xl[1]-dx);self.ax.set_ylim(yl[0]-dy,yl[1]-dy);self.canvas.draw_idle();return
            if self.tool.get()=='Remove particles brush' and not self.busy and not self.nav.mode:
                p=self.pos(e)
                if p is not None and self.cur is not None:
                    if self.start is not None:self.brush.append(p)
                    self.removal_preview(p)
                return
            if self.start is not None and self.tool.get()=='Freehand particle':
                p=self.pos(e)
                if p is not None and math.hypot(p[0]-self.points[-1][0],p[1]-self.points[-1][1])>=2:self.points.append(p);self.redraw_image()
                return
            if self.start is not None and self.tool.get().startswith('Region '):
                p=self.pos(e)
                if p is not None:
                    t=self.tool.get()
                    if t=='Region rectangle':
                        x,y=self.start;u,v=p;self.update_region_outline([(x,y),(u,y),(u,v),(x,v),(x,y)])
                    else:
                        if math.hypot(p[0]-self.brush[-1][0],p[1]-self.brush[-1][1])>=1:self.brush.append(p)
                        self.update_region_outline(self.brush)
                return
            if self.start is not None and self.tool.get() in ('Scale line','Measure length','Rod width','Rod endpoints','Add rectangle','Add ellipse','Add circle'):
                p=self.pos(e)
                if p is not None:self.update_drag(p)
                return
            if self.start and self.tool.get() in ('Brush','Erase'):
                p=self.pos(e)
                if p is not None:self.brush.append(p)
        def release(self,e):
            if getattr(self,'_middle_pan',None):self._middle_pan=None;return
            if self.start is not None and self.tool.get()=='Freehand particle':
                self.start=None
                if len(self.points)>=3:self.finish_polygon()
                return
            if self.start is None or self.busy or self.cur is None:return
            p0=self.start;p1=self.pos(e)
            if p1 is not None and self.tool.get()=='Scale line':self.update_drag(p1);self.canvas.draw()
            self.start=None
            if self.tool.get()=='Remove particles brush' and p1 is None:p1=self.brush[-1]
            if p1 is None:self.redraw_image();return
            it=self.cur;t=self.tool.get()
            try:
                if t=='Remove particles brush':
                    n=remove_particle_stroke(it,self.brush+[p1],float(self.brushsize.get()));self.selected=None;self.after_edit();self.status.set(f'Removed {n} whole particle(s). Undo restores the stroke.');return
                if t.startswith('Region '):
                    self.review_region([p0,p1] if t=='Region rectangle' else self.brush+[p1]);return
                if t=='Scale line':
                    self.calibrate_endpoints(p0,p1);return
                if p1[1]>=it.crop-.5:self.redraw_image();self.status.set('Analysis tools must stay inside the retained image region.');return
                if t=='FFT ROI':
                    x0,x1=sorted([int(round(p0[0])),int(round(p1[0]))]);y0,y1=sorted([int(round(p0[1])),int(round(p1[1]))]);x0=max(0,x0);y0=max(0,y0);x1=min(it.img.shape[1],x1);y1=min(it.img.shape[0],y1)
                    if min(x1-x0,y1-y0)<8:raise ValueError('FFT ROI must be at least 8 × 8.')
                    it.fft_roi=[x0,y0,x1,y1];it.fft_spots=[];it.history.append({'event':'FFT ROI','roi':it.fft_roi});self.tool.set('FFT spot');self.view.set('FFT');self.redraw();return
                if t in ('Rod width','Rod endpoints'):
                    if not self.selected or not 1<=self.selected<=len(it.lines):raise ValueError('Select a rod first.')
                    l=it.lines[self.selected-1];new=line_record(it,p0,p1)
                    if new['length']<=0:return
                    self.remember_rods()
                    if t=='Rod width':l['width']=new['length'];l['width_source']='manual transverse line';l['width_points']=[p0,p1]
                    else:l.update(line_record(it,p0,p1,'unverified','manual endpoint adjustment'));l['width_source']='not measured';l.pop('width_points',None);l.pop('reviewed_by_user',None)
                    it.history.append({'event':t,'line':dict(l)});self.redraw();return
                if t in ('Measure length','Intensity profile'):
                    if np.linalg.norm(np.array(p1)-p0)<2:return
                    if t=='Measure length':self.remember_rods();it.lines.append(line_record(it,p0,p1));self.selected=len(it.lines) if rod_mode(it) else self.selected;self.status.set(f"Length: {it.lines[-1]['length']:.5g} {it.cal.unit}")
                    else:it.profiles.append(profile_record(it,p0,p1));self.opt['kind']='Line profiles';self.pvars['kind'].set('Line profiles')
                    it.history.append({'event':t,'points':[p0,p1]});self.redraw();return
                if t in ('Add rectangle','Add ellipse','Add circle'):
                    if t=='Add rectangle':
                        from tkinter import simpledialog
                        width=simpledialog.askfloat('Rectangle width','Width perpendicular to the drawn axis (pixels):',minvalue=2,maxvalue=max(it.img.shape),parent=self.root)
                        if width is None:self.redraw_image();return
                        pts=manual_shape(p0,p1,'rectangle',width)
                    elif t=='Add ellipse':pts=manual_shape(p0,p1,'ellipse')
                    else:
                        r=np.linalg.norm(np.array(p1)-p0);pts=[(p0[0]+r*np.cos(a),p0[1]+r*np.sin(a)) for a in np.linspace(0,2*np.pi,80,endpoint=False)]
                    register_manual_mask(it,polygon_mask(it.img.shape,pts),t);self.view.set('Overlay');self.after_edit();return
                if it.labels is None:raise ValueError('Analyse first.')
                if t=='Add circle':
                    m=np.zeros(it.img.shape,bool);rr,cc=draw.disk((p0[1],p0[0]),np.linalg.norm(np.array(p1)-p0),shape=m.shape);m[rr,cc]=True;paint_mask(it,m)
                elif t in ('Brush','Erase'):
                    r=float(self.brushsize.get());
                    if not 0<r<200:raise ValueError('Invalid brush radius')
                    m=np.zeros(it.img.shape,np.uint8);pts=np.asarray(self.brush+[p1],dtype=np.int32)
                    if len(pts)>1:cv2.polylines(m,[pts],False,1,max(1,int(2*r)))
                    cv2.circle(m,tuple(pts[-1]),int(r),1,-1);paint_mask(it,m.astype(bool),self.selected if self.selected else None,t=='Erase')
                elif t=='Split line':split_particle(it,p0,p1)
                else:return
                self.after_edit()
            except Exception as ex:self.error(ex)
        def start_region(self,action,initial='Polygon'):
            if not self.guard() or self.cur.labels is None or rod_mode(self.cur):
                self.status.set('Analyse particle regions before bulk editing.');return
            it=self.cur;win=tk.Toplevel(self.root);win.title(action+' particles by region');win.transient(self.root);win.grab_set();set_app_icon(win)
            frame=ttk.Frame(win,padding=12);frame.pack(fill='both',expand=True)
            ttk.Label(frame,text=action+' existing detections',font=(FONTS['ui'][0],14,'bold')).pack(anchor='w')
            ttk.Label(frame,text='Select a region on the image, then review the matching particles. Segmentation and particle IDs are preserved.',wraplength=440).pack(anchor='w',pady=8)
            shape=tk.StringVar(win,initial if initial in ('Polygon','Rectangle','Lasso','Brush') else 'Polygon');member=tk.StringVar(win,'Center inside');criterion=tk.StringVar(win,'All');threshold=tk.StringVar(win,'40');radius=tk.StringVar(win,'12')
            for title,var,choices in [('Selection shape',shape,('Polygon','Rectangle','Lasso','Brush')),('Membership',member,('Center inside','Entire particle inside','Any overlap')),('Diameter filter',criterion,('All','Smaller than','Larger than'))]:
                ttk.Label(frame,text=title).pack(anchor='w');ttk.Combobox(frame,textvariable=var,values=choices,state='readonly').pack(fill='x',pady=(0,6))
            ttk.Label(frame,text='Diameter threshold ('+it.cal.unit+')').pack(anchor='w');ttk.Entry(frame,textvariable=threshold).pack(fill='x');ttk.Label(frame,text='Brush radius (pixels)').pack(anchor='w',pady=(6,0));ttk.Entry(frame,textvariable=radius).pack(fill='x')
            def begin():
                try:
                    r=float(radius.get()) if shape.get()=='Brush' else 12
                    if not 1<=r<=500:raise ValueError('Brush radius must be 1–500 pixels')
                    v=float(threshold.get()) if criterion.get()!='All' else None
                    if v is not None and (not np.isfinite(v) or v<=0):raise ValueError('Enter a positive diameter')
                except Exception as e:messagebox.showerror('Region settings',str(e),parent=win);return
                self.region_options=dict(action=action,shape=shape.get(),membership=member.get(),criterion=criterion.get(),threshold=v,radius=r)
                win.destroy()
                if self.nav.mode:
                    if 'pan' in str(self.nav.mode).lower():self.nav.pan()
                    elif 'zoom' in str(self.nav.mode).lower():self.nav.zoom()
                self.set_tool('Region '+shape.get().lower(),'Overlay')
                self.status.set('Click vertices, then Finish polygon (or double-click). Esc cancels.' if shape.get()=='Polygon' else 'Drag '+shape.get().lower()+' over particles; release to preview. Esc cancels.')
            ttk.Button(frame,text='Draw region',command=begin).pack(fill='x',pady=(12,3));ttk.Button(frame,text='Cancel',command=win.destroy).pack(fill='x')
        def update_region_outline(self,points):
            if not points:return
            xy=np.asarray(points)
            if self.region_artist is None:
                self.region_artist,=self.ax.plot([],[],color='yellow',lw=1.4,ls='--',marker='.' if self.tool.get()=='Region polygon' else None,zorder=110)
            self.region_artist.set_data(xy[:,0],xy[:,1]);self.canvas.draw_idle()
        def review_region(self,points):
            it=self.cur;opts=self.region_options
            if not opts:return
            try:ids=region_candidates(it,points,**opts)
            except Exception as e:self.error(e);return
            if not ids:
                self.points=[];self.redraw_image();self.status.set('No matching particles in selected region.');return
            self.points=[];self.redraw_image()
            xy=np.asarray(points)
            if opts['shape']=='Rectangle':
                (x,y),(u,v)=xy.min(axis=0),xy.max(axis=0);xy=np.array([(x,y),(u,y),(u,v),(x,v)])
            if opts['shape']!='Brush':xy=np.vstack([xy,xy[0]])
            self.update_region_outline(xy)
            rows=it.df.set_index('id').loc[ids];highlight=self.ax.scatter(rows.x_px,rows.y_px,s=23,facecolors='none',edgecolors='yellow',linewidths=1.2,zorder=111);self.canvas.draw_idle()
            win=tk.Toplevel(self.root);win.title('Review region — '+opts['action']);win.geometry('430x440');win.transient(self.root);win.grab_set();set_app_icon(win)
            frame=ttk.Frame(win,padding=10);frame.pack(fill='both',expand=True);info=tk.StringVar(win)
            ttk.Label(frame,textvariable=info,font=(FONTS['ui'][0],12,'bold')).pack(anchor='w');ttk.Label(frame,text='Yellow rings mark selected particle centers. Ctrl/Shift-click to choose a subset. Diameter = equivalent circular projected diameter.',wraplength=390).pack(anchor='w',pady=5)
            buttons=ttk.Frame(frame);buttons.pack(side='bottom',fill='x');holder=ttk.Frame(frame);holder.pack(fill='both',expand=True);lb=tk.Listbox(holder,selectmode='extended',exportselection=False);sb=ttk.Scrollbar(holder,command=lb.yview);lb.configure(yscrollcommand=sb.set);sb.pack(side='right',fill='y');lb.pack(side='left',fill='both',expand=True)
            for pid,row in rows.iterrows():lb.insert('end',f'ID {pid}    {row.ecd:.4g} {it.cal.unit}')
            lb.selection_set(0,'end')
            def chosen():return [ids[i] for i in lb.curselection()]
            def update(_=None):
                selected=chosen();r=rows.loc[selected];highlight.set_offsets(r[['x_px','y_px']].to_numpy());info.set(f'{len(selected)} of {len(ids)} matching particles selected');self.canvas.draw_idle()
            lb.bind('<<ListboxSelect>>',update)
            def close():win.destroy();self.points=[];self.redraw_image()
            def apply():
                selected=chosen()
                if not selected:return
                if opts['action']=='Restore' and set(selected)&set(edge_review_ids(it)) and not messagebox.askyesno('Restore partial regions?','Some selected regions touch the image or ROI edge. Include potentially truncated regions anyway?',parent=win):return
                if apply_region_edit(it,selected,opts['action']):
                    win.destroy();self.selected=None;self.after_edit();self.status.set(f'{opts["action"]}: {len(selected)} particles. {len(accepted(it))} accepted; no resegmentation.')
            ttk.Button(buttons,text=opts['action']+' selected',command=apply).pack(side='left',fill='x',expand=True,padx=2);ttk.Button(buttons,text='Cancel',command=close).pack(side='right',padx=2)
            choices=ttk.Frame(frame);choices.pack(side='bottom',fill='x');ttk.Button(choices,text='Select all',command=lambda:(lb.selection_set(0,'end'),update())).pack(side='left');ttk.Button(choices,text='Clear selection',command=lambda:(lb.selection_clear(0,'end'),update())).pack(side='left');win.protocol('WM_DELETE_WINDOW',close);update()
        def redo_region(self):
            if self.guard() and redo_region_edit(self.cur):self.after_edit();self.status.set('Region exclusion/restoration redone.')
            elif self.cur:self.status.set('No compatible region edit to redo.')
        def finish_polygon(self):
            if not self.guard():return
            it=self.cur;t=self.tool.get()
            try:
                if t=='Region polygon':self.review_region(self.points);return
                m=polygon_mask(it.img.shape,self.points)
                if t in ('Add polygon','Freehand particle'):
                    if getattr(self,'snap_edges',None) is not None and self.snap_edges.get():
                        # Hybrid: the trace selects the particle, the image decides the edge.
                        import sem_vision as sv
                        self.status.set('Snapping the outline to the particle edge…');self.root.update_idletasks()
                        occ=None if it.labels is None else it.labels>0
                        snapped,how=sv.snap_outline(it.img,m,it.roi,occ,use_sam=self.sam_available())
                        pid=register_manual_mask(it,snapped,('freehand' if t=='Freehand particle' else 'polygon')+' · '+how)
                        merged=self.try_face_merge(it,pid) if pid else None
                        self.view.set('Overlay');self.points=[];self.start=None
                        if pid:self.selected=merged[0] if merged else pid
                        self.after_edit()
                        if pid:self.status.set(self.face_status(it,merged) or f'Particle {pid} added: {how}. Undo restores; untick "Snap to edges" to keep your exact trace.')
                        return
                    pid=register_polygon(it,self.points);merged=self.try_face_merge(it,pid) if pid else None;self.view.set('Overlay')
                    if merged and merged[1]>1:
                        self.selected=merged[0];self.points=[];self.after_edit();self.status.set(self.face_status(it,merged));return
                elif t in ('ROI polygon','Exclude ROI polygon'):
                    if it.applied and not messagebox.askyesno('Change ROI','ROI change clears segmentation and corrections. Continue?',parent=self.root):return
                    old=it.roi if it.roi is not None else np.ones(it.img.shape,bool);roi=m if t=='ROI polygon' else old&~m
                    if not roi.any():raise ValueError('ROI is empty.')
                    self.clear_analysis(it);it.roi=roi;it.history.append({'event':t,'vertices':self.points})
                else:return
                self.points=[];self.after_edit()
            except Exception as e:self.error(e)
        def find_similar_cmd(self):
            """Fit the selected (or last 1-5) manual outlines as templates over the image."""
            if not self.guard():return
            it=self.cur
            if it.labels is None or rod_mode(it) or morphology_mode(it)==FIBRILLAR:
                messagebox.showinfo('Find similar','Draw 1–5 example particles first with Freehand, Polygon or Smart, then click Find similar.',parent=self.root);return
            good=set(map(int,accepted(it).id))&set(it.manual)
            ids=[int(self.selected)] if isinstance(self.selected,(int,np.integer)) and int(self.selected) in good else sorted(good)[-5:]
            if not ids:
                messagebox.showinfo('Find similar','No accepted manual example outline. Draw 1–5 clean examples (Freehand, Polygon or Smart), then click Find similar.\nSelect one example first to use only that one.',parent=self.root);return
            import sem_vision as sv
            self.status.set(f'Find similar: fitting {len(ids)} example shape(s) at all rotations and ±25 % size…');self.root.config(cursor='watch');self.root.update_idletasks()
            try:
                masks,scores,fits=sv.find_similar(it.img,[it.labels==k for k in ids],it.roi,it.labels>0)
                n=import_ai_masks84(it,masks,0,0,'Find similar (template fit of '+', '.join(map(str,ids))+')',scores=scores)
            except Exception as e:self.root.config(cursor='');self.error(e);return
            self.root.config(cursor='');self.view.set('Overlay');self.after_edit()
            self.status.set(f'Find similar: {n} matches proposed (pending, dashed yellow). Accept with "Accept all pending" or Batch review; match score is in vision_score. Edge length comes from the fitted shape.' if n else 'Find similar: no matches above score 0.5. Draw a cleaner or more typical example.')
        def try_face_merge(self,it,pid):
            """If the new outline is another face of a recently drawn particle, merge them."""
            recent=getattr(self,'_recent_outlines',[]);self._face_reason=''
            if not pid or not getattr(self,'merge_faces',None) or not self.merge_faces.get():
                self._recent_outlines=(recent+[(id(it),pid)])[-6:];return None
            ids=set(map(int,it.df.id))
            new=it.labels==pid;self._face_reason=''
            k3=np.ones((3,3),bool)
            for iid,q in reversed(recent[-4:]):
                if iid!=id(it) or q==pid or q not in ids:continue
                if not (ndi.binary_dilation(new,k3,iterations=2)&(it.labels==q)).any():continue
                try:ok,why=faces_belong_together(it.img,it.labels==q,new,it.cal)
                except Exception as ex:ok,why=False,str(ex)
                if not ok:self._face_reason=f'Not joined with particle {q}: {why}. Right-click → "Join as face of particle {q}" to join anyway.'
                if ok:
                    n=merge_face(it,q,pid);self._recent_outlines=[(i,k) for i,k in recent if k!=pid];return q,n
            self._recent_outlines=(recent+[(id(it),pid)])[-6:]
            return pid,1
        def face_status(self,it,merged):
            if not merged or merged[1]<2:return getattr(self,'_face_reason','')
            q,n=merged;row=it.df.loc[it.df.id==q]
            e=float(row.edge_length_3d.iloc[0]) if len(row) and 'edge_length_3d' in row else np.nan
            return f'Merged as face {n} of particle {q}'+(f' · 3D edge ≈ {physical_text(e,it.cal.unit,self.opt)} ({row.edge_method.iloc[0]})' if np.isfinite(e) else '')+'. Undo separates the faces; untick "Merge faces" to keep separate outlines.'
        def particle_menu(self,it,pid,e):
            """Right-click on a particle: accept / reject / delete without changing tools."""
            state='pending' if pid in it.pending_review else 'rejected / excluded' if pid in it.excluded else 'accepted'
            menu=tk.Menu(self.root,tearoff=0)
            menu.add_command(label=f'Particle {pid} — {state}',state='disabled')
            menu.add_separator()
            def accept():
                if pid in edge_review_ids(it) and not messagebox.askyesno('Include partial region?','This region touches the image or ROI boundary. Its measured size may be truncated. Include it anyway?',parent=self.root):return
                review_particles(it,[pid],True);self.selected=pid;self.after_edit();self.status.set(f'Particle {pid} accepted.')
            def reject():
                review_particles(it,[pid],False);self.after_edit();self.status.set(f'Particle {pid} rejected (excluded). Undo restores.')
            def delete():
                lab=it.labels.copy();lab[lab==pid]=0
                record_edit(it,lab,f'delete particle {pid}',excluded=it.excluded-{pid},manual=it.manual-{pid},pending=it.pending_review-{pid});it.mask=it.labels>0;it.facets.pop(pid,None)
                self.selected=None;self.after_edit();self.status.set(f'Particle {pid} outline deleted. Undo restores.')
            def select():self.selected=pid;self.redraw_image();self.highlight_row(pid)
            menu.add_command(label='Accept',command=accept,state='disabled' if state=='accepted' else 'normal')
            menu.add_command(label='Reject',command=reject,state='disabled' if state=='rejected / excluded' else 'normal')
            menu.add_command(label='Delete outline',command=delete)
            k3=np.ones((3,3),bool);mine=it.labels==pid
            touching=sorted(set(np.unique(it.labels[ndi.binary_dilation(mine,k3,iterations=2)&~mine]))-{0,pid})
            for q in touching[:3]:
                def join(q=q):
                    keep,new=(q,pid) if (q in it.facets or q<pid) else (pid,q)
                    n=merge_face(it,keep,new,'manual face join');self._face_reason='';self.selected=keep;self.after_edit();self.status.set(self.face_status(it,(keep,n)))
                menu.add_command(label=f'Join as face of particle {q}',command=join)
            if pid in it.facets:
                def separate():
                    self.status.set('Use Undo right after a join to separate faces; otherwise delete and redraw the outline.')
                menu.add_command(label=f'{len(it.facets[pid])} faces — how to separate…',command=separate)
            menu.add_separator();menu.add_command(label='Select / show in table',command=select)
            try:menu.tk_popup(self.root.winfo_pointerx(),self.root.winfo_pointery())
            finally:menu.grab_release()
        def install_home_reset(self):
            """v101: Home always returns to the full image. Matplotlib's Home only replays its
            own view history, which wheel zoom, middle-button pan and redraws bypass."""
            def home(*_):
                try:self.nav._nav_stack.clear()
                except Exception:pass
                self._view_key84=None
                if self.cur is not None:self.redraw_image()
                else:self.canvas.draw_idle()
                try:self.nav.push_current()
                except Exception:pass
            self.nav.home=home
            try:self.nav._buttons['Home'].configure(command=home)
            except Exception:pass
        def sam_available(self):
            if not hasattr(self,'_sam_ready'):
                try:
                    import sem_vision as sv;self._sam_ready=bool(sv.pack_status()[1])
                except Exception:self._sam_ready=False
            return self._sam_ready
        def sam_radius(self):
            return max(8.,min(400.,float(self.brushsize.get())*5))
        def sam_outline(self,it,point,negatives=()):
            import sem_vision as sv
            self.status.set('MobileSAM: outlining (the first click in a new area takes about a second)…');self.root.update_idletasks()
            occ=None if it.labels is None else it.labels>0
            return sv.sam_click(it.img,point,self.sam_radius(),it.roi,occ,negatives)
        def sam_add(self,it,p,negatives=()):
            """Click-to-outline with MobileSAM; registers a manual particle (undoable)."""
            try:m,score=self.sam_outline(it,p,negatives)
            except Exception as ex:self.status.set(str(ex));return None
            if not self.sam_quick.get():
                self.ax.contour(m.astype(float),levels=[.5],colors=['yellow'],linewidths=1.5);self.canvas.draw()
                if not messagebox.askyesno('Smart particle (MobileSAM)','Accept the yellow outline as one particle? Right-click a wrongly included neighbour after accepting to redraw without it.',parent=self.root):
                    self.redraw_image();return None
            pid=register_manual_mask(it,m,'SAM click outline')
            if not pid:self.status.set('Outline overlaps registered particles; nothing added.');self.redraw_image();return None
            self._sam_last=dict(item=it,point=p,negatives=list(negatives),pid=pid,undo_tail=it.undo[-1] if it.undo else None)
            if not negatives:
                merged=self.try_face_merge(it,pid)
                if merged and merged[1]>1:
                    self._sam_last=None;self.selected=merged[0];self.after_edit();self.status.set(self.face_status(it,merged));return merged[0]
            self.selected=pid;self.start=None;self.after_edit()
            d=accepted(it);row=d.loc[d.id==pid]
            size='' if row.empty else f" · size {physical_text(float(row.ecd.iloc[0]),it.cal.unit,self.opt)}"+('' if not np.isfinite(row.edge_length.iloc[0]) else f" · edge {physical_text(float(row.edge_length.iloc[0]),it.cal.unit,self.opt)}")
            self.status.set(f'Particle {pid} added (SAM score {score:.2f}){size}. Right-click a wrongly included neighbour to redraw; Undo removes it.')
            return pid
        def sam_exclude(self,it,p):
            last=self._sam_last
            # only while the Smart outline is still the most recent edit
            if not it.undo or it.undo[-1] is not last['undo_tail'] or last['pid'] not in set(map(int,it.df.id)):
                self._sam_last=None;self.status.set('The last Smart outline was changed; right-click now toggles exclusion as usual.');return
            negatives=last['negatives']+[p]
            if not undo_edit(it):return
            pid=self.sam_add(it,last['point'],negatives)
            if pid is None:
                self.status.set(self.status.get()+' Previous outline was removed; click again or use Polygon.');self.after_edit()
        def after_edit(self):self.refresh_tree();self.redraw();self.status.set(self.cur.cache.pop('manual_notice','Correction applied. Review edge-cut and filtered regions before reporting.'))
        def undo(self):
            if not self.guard():return
            if self.cur.cache.get('rod_undo') and (rod_mode(self.cur) or not self.cur.undo):
                entry=self.cur.cache['rod_undo'].pop()
                if isinstance(entry,dict):
                    self.cur.lines=entry['lines'];self.cur.settings=entry['settings'];self.cur.applied=entry['applied'];self.refreshing=True
                    for k,v in self.svars.items():v.set(getattr(self.cur.settings,k))
                    self.refreshing=False;self.mode.set(self.cur.settings.mode)
                else:self.cur.lines=entry
                self.selected=None;self.cur.history.append({'event':'undo rod edit'});self.redraw();return
            if undo_edit(self.cur):self.after_edit()
        def clear_fft(self):
            if self.guard():self.cur.fft_spots=[];self.redraw()
        def refresh_batch96(self):
            it=self.cur;valid=it is not None and it.labels is not None and not rod_mode(it) and morphology_mode(it)!=FIBRILLAR
            ids=it.pending_review & it.excluded & set(it.df.id) if valid else set()
            self.batch_count.set(f'{len(ids)} pending')
            self.batch_accept.state(['!disabled'] if ids and not self.busy else ['disabled'])
            self.batch_open.state(['!disabled'] if valid and not self.busy else ['disabled'])
            self.batch_undo.state(['!disabled'] if it and it.undo and not self.busy else ['disabled'])
        def batch_apply_pending(self,include=True,ids=None):
            if not self.guard() or rod_mode(self.cur) or morphology_mode(self.cur)==FIBRILLAR:return False
            it=self.cur;pending=it.pending_review & it.excluded & set(it.df.id)
            ids=pending if ids is None else pending&set(ids)
            if not ids:self.status.set('No pending regions selected.');return False
            partial=len(ids&set(edge_review_ids(it)))
            if include and not messagebox.askyesno('Accept pending particles?',f'Accept {len(ids)} pending regions? {partial} touch the image/ROI edge. Size and shape filters still apply. Inspect incomplete objects before accepting.',parent=self.root):return False
            if review_particles(it,ids,include):
                self.after_edit();self.status.set(f'{len(ids)} proposals {"accepted" if include else "rejected"}. {len(accepted(it))} regions in measurements. Undo available.');return True
            return False
        def batch_particles_dialog(self):
            if not self.guard() or rod_mode(self.cur) or morphology_mode(self.cur)==FIBRILLAR:return
            it=self.cur;win=tk.Toplevel(self.root);win.title('Batch particle review');win.geometry('640x480');win.transient(self.root);set_app_icon(win)
            f=ttk.Frame(win,padding=10);f.pack(fill='both',expand=True)
            info=tk.StringVar();ttk.Label(f,textvariable=info,style='CardTitle.TLabel').pack(anchor='w')
            ttk.Label(f,text='Yellow dashed = pending. Select rows or a size range; rejected particles stay excluded. For older projects, use Review edge / excluded to restore previously excluded IDs.',wraplength=600).pack(fill='x',pady=4)
            lo=tk.StringVar();hi=tk.StringVar();row=ttk.Frame(f);row.pack(fill='x')
            ttk.Label(row,text=f'ECD range ({it.cal.unit})').pack(side='left');ttk.Entry(row,textvariable=lo,width=10).pack(side='left',padx=3);ttk.Entry(row,textvariable=hi,width=10).pack(side='left',padx=3)
            holder=ttk.Frame(f);holder.pack(fill='both',expand=True,pady=4);table=ttk.Treeview(holder,columns=('id','size','shape','edge'),show='headings',selectmode='extended')
            for k,t,w in [('id','ID',65),('size','ECD',110),('shape','Shape',180),('edge','Edge-cut',90)]:table.heading(k,text=t);table.column(k,width=w)
            sb=ttk.Scrollbar(holder,command=table.yview);table.configure(yscrollcommand=sb.set);sb.pack(side='right',fill='y');table.pack(fill='both',expand=True)
            def valid():return self.cur is it and not self.busy
            def update():
                table.delete(*table.get_children());ids=it.pending_review & it.excluded & set(it.df.id);info.set(f'{len(ids)} pending regions · {len(accepted(it))} included in statistics')
                for r in it.df.loc[it.df.id.isin(ids)].itertuples():table.insert('','end',iid=str(r.id),values=(r.id,f'{r.ecd:.5g}',getattr(r,'morphology',r.shape),'Yes' if r.touches_edge else 'No'))
            def select_range():
                try:
                    a=float(lo.get() or 0);b=float(hi.get() or 'inf')
                    if a<0 or b<a:raise ValueError()
                except ValueError:messagebox.showerror('Invalid range','Enter a nonnegative minimum and a maximum greater than or equal to it.',parent=win);return
                ids=it.df.loc[it.df.ecd.between(a,b),'id'];table.selection_set([str(i) for i in ids if table.exists(str(i))])
            ttk.Button(row,text='Select matching',command=select_range).pack(side='left');ttk.Button(row,text='Select all',command=lambda:table.selection_set(table.get_children())).pack(side='right')
            def select_roi():
                if it.roi is None:messagebox.showinfo('No ROI','No saved analysis ROI on this sample. Use the existing region review tools for a custom area.',parent=win);return
                xy=np.rint(it.df[['x_px','y_px']].to_numpy()).astype(int);h,w=it.roi.shape
                ids=[int(pid) for pid,(x,y) in zip(it.df.id,xy) if 0<=x<w and 0<=y<h and it.roi[y,x] and table.exists(str(pid))]
                table.selection_set(ids)
            def locate(_=None):
                if valid() and table.selection():self.selected=int(table.selection()[0]);self.view.set('Overlay');self.redraw_image()
            table.bind('<<TreeviewSelect>>',locate)
            def apply(include,all_ids=False):
                if not valid():messagebox.showinfo('Select original sample','Return to this sample before applying changes.',parent=win);return
                self.batch_apply_pending(include,None if all_ids else [int(i) for i in table.selection()]);update()
            def undo():
                if valid():self.undo();update()
            buttons=ttk.Frame(f);buttons.pack(fill='x')
            for text,fn in [('Accept selected',lambda:apply(True)),('Accept all pending',lambda:apply(True,True)),('Reject selected',lambda:apply(False)),('Reject all pending',lambda:apply(False,True))]:ttk.Button(buttons,text=text,command=fn).pack(side='left',fill='x',expand=True,padx=1)
            row=ttk.Frame(f);row.pack(fill='x',pady=4);ttk.Button(row,text='Select within ROI',command=select_roi).pack(side='left',padx=2);ttk.Button(row,text='Undo',command=undo).pack(side='left');ttk.Button(row,text='Close',command=win.destroy).pack(side='right')
            update()
        def edge_review_dialog(self):
            if not self.guard() or rod_mode(self.cur):return
            it=self.cur
            if it.labels is None or it.df.empty:self.status.set('Analyse an image first.');return
            win=tk.Toplevel(self.root);win.title('Review edge / excluded regions — '+it.name);win.geometry('1050x700');win.minsize(780,500);win.transient(self.root);win.grab_set();set_app_icon(win)
            ttk.Label(win,text='Review excluded regions',font=(FONTS['ui'][0],14,'bold')).pack(anchor='w',padx=12,pady=(10,3))
            ttk.Label(win,text='Click an ID on the image or select rows (Ctrl / Shift). Orange dashed = potentially incomplete. Inclusion does not restore hidden area and may bias the distribution. Size and shape limits still apply.',wraplength=980).pack(fill='x',padx=12)
            controls=ttk.Frame(win);controls.pack(fill='x',padx=10,pady=5);allrows=tk.BooleanVar(value=False);showids=tk.BooleanVar(value=True);info=tk.StringVar()
            ttk.Checkbutton(controls,text='Show all measured regions',variable=allrows,command=lambda:refresh()).pack(side='left');ttk.Checkbutton(controls,text='Show region IDs',variable=showids,command=lambda:paint()).pack(side='left',padx=12);ttk.Label(controls,textvariable=info).pack(side='right')
            pane=ttk.Panedwindow(win,orient='horizontal');pane.pack(fill='both',expand=True,padx=10);left=ttk.Frame(pane);right=ttk.Frame(pane);pane.add(left,weight=3);pane.add(right,weight=2)
            f=Figure(figsize=(5,4));ax=f.add_axes([.02,.02,.96,.96]);cv=FigureCanvasTkAgg(f,master=left);cv.get_tk_widget().pack(fill='both',expand=True);nav=NavigationToolbar2Tk(cv,left,pack_toolbar=False);nav.update();style_toolbar(nav);nav.pack(fill='x')
            tr=ttk.Treeview(right,columns=('id','size','state'),show='headings',selectmode='extended');sb=ttk.Scrollbar(right,command=tr.yview);tr.configure(yscrollcommand=sb.set);sb.pack(side='right',fill='y');tr.pack(fill='both',expand=True)
            for k,t,w in [('id','ID',45),('size','Visible size',100),('state','Status',170)]:tr.heading(k,text=t);tr.column(k,width=w,anchor='center')
            id_artists={}
            def paint():
                ids=set(int(v) for v in tr.selection());lim=(ax.get_xlim(),ax.get_ylim()) if ax.images else None;ax.clear()
                # Review-only labels follow the table, not the global export ID preference.
                local_opt={**self.opt,'ids':False,'review_ids_only':showids.get()}
                draw_micrograph(ax,it,'Overlay',local_opt,selected=next(iter(ids),None));id_artists.clear()
                visible={int(v) for v in tr.get_children()};edges=set(edge_review_ids(it));keep=set(accepted(it).id)
                h,w=it.labels.shape
                for r in it.df.itertuples():
                    pid=int(r.id)
                    if showids.get() and pid in visible:
                        x,y=float(r.x_px),float(r.y_px)
                        color='#ffe000' if pid in ids else '#ffb34d' if pid in edges and pid not in keep else '#a0e7b0' if pid in keep else '#dddddd'
                        # Align edge labels inward so even very small boundary fragments are readable.
                        ha='left' if x<w*.035 else 'right' if x>w*.965 else 'center'
                        va='top' if y<h*.035 else 'bottom' if y>h*.965 else 'center'
                        id_artists[pid]=ax.text(x,y,str(pid),ha=ha,va=va,color=color,fontsize=10,fontweight='bold',zorder=25 if pid in ids else 22,clip_on=True,bbox=dict(boxstyle='round,pad=.20',facecolor='#202a38',edgecolor=color,linewidth=1.3 if pid in ids else .65,alpha=.93))
                    elif pid in ids:
                        ax.plot(r.x_px,r.y_px,'+',ms=9,mew=2,c='#ffe000',zorder=20)
                if lim:ax.set_xlim(lim[0]);ax.set_ylim(lim[1])
                cv.draw_idle()
            def refresh():
                old=tr.selection();tr.delete(*tr.get_children());keep=set(accepted(it).id);edges=set(edge_review_ids(it))
                for r in it.df.itertuples():
                    if not allrows.get() and r.id in keep and r.id not in edges:continue
                    state='Included partial' if r.id in keep and r.id in edges else 'Accepted' if r.id in keep else 'Filtered by limits' if getattr(r,'filter_rejected',False) or getattr(r,'size_rejected',False) else 'Edge-cut / excluded' if r.id in edges else 'Excluded'
                    tr.insert('','end',iid=str(r.id),values=(r.id,physical_text(r.ecd,it.cal.unit,self.opt),state))
                valid=[x for x in old if tr.exists(x)]
                if valid:tr.selection_set(valid)
                info.set(f'{len(edges)} edge-cut | {len(keep&edges)} included | {len(keep)} accepted');paint()
            def apply(include,all_edges=False):
                if self.cur is not it or self.busy:return
                ids=edge_review_ids(it) if all_edges else [int(v) for v in tr.selection()]
                if not ids:info.set('Select regions first.');return
                if include and set(ids)&set(edge_review_ids(it)) and not messagebox.askyesno('Include potentially truncated sizes?','Include selected boundary regions? Only the visible projected area is measured. This may bias the size distribution. For quantitative publication work, keeping incomplete regions excluded is recommended.',parent=win):return
                review_particles(it,ids,include);it.warnings=quality(it);self.refresh_tree();self.redraw();refresh()
            def undo_review():
                if undo_edit(it):self.redraw();refresh()
            def next_region():
                vals=tr.get_children()
                if not vals:return
                sel=tr.selection();i=(vals.index(sel[-1])+1)%len(vals) if sel and sel[-1] in vals else 0;tr.selection_set(vals[i]);tr.see(vals[i]);paint()
            def pick(e):
                if nav.mode or e.inaxes!=ax or e.xdata is None or e.ydata is None or e.button!=1:return
                key=None
                # Text hit-testing lets users select even tiny or irregular edge fragments.
                for pid,artist in reversed(list(id_artists.items())):
                    if artist.contains(e)[0]:key=str(pid);break
                if key is None:
                    x,y=round(e.xdata),round(e.ydata)
                    if 0<=y<it.labels.shape[0] and 0<=x<it.labels.shape[1]:key=str(it.labels[y,x])
                if key is not None and tr.exists(key):
                    modifiers=str(getattr(e,'key','') or '').lower()
                    if 'ctrl' in modifiers or 'control' in modifiers:
                        if key in tr.selection():tr.selection_remove(key)
                        else:tr.selection_add(key)
                    elif 'shift' in modifiers and tr.selection():
                        rows=tr.get_children();a,b=sorted((rows.index(tr.selection()[-1]),rows.index(key)));tr.selection_set(rows[a:b+1])
                    else:tr.selection_set(key)
                    tr.focus(key);tr.see(key);paint()
            cv.mpl_connect('button_press_event',pick);tr.bind('<<TreeviewSelect>>',lambda e:paint());tr.bind('<Control-a>',lambda e:(tr.selection_set(tr.get_children()),'break')[-1])
            actions=ttk.Frame(win,padding=8);actions.pack(fill='x')
            for title,fn in [('Include selected…',lambda:apply(True)),('Exclude selected',lambda:apply(False)),('Next region',next_region),('Exclude all edge-cut',lambda:apply(False,True)),('Undo',undo_review),('Close',win.destroy)]:ttk.Button(actions,text=title,command=fn).pack(side='left',fill='x',expand=True,padx=2)
            refresh();win._edge_test=(tr,apply,undo_review);win._edge_id_test=(showids,allrows,paint,refresh,id_artists,cv,ax,pick);return win

        def rod_detection_dialog(self,append=False):
            if not self.guard():return
            from copy import deepcopy,copy
            from matplotlib.widgets import RectangleSelector
            it=self.cur;has_mask=rod_mode(it) and it.mask is not None and it.work is not None
            if append and not has_mask:self.status.set('Analyse in Rods / needles mode before searching for missed rods.');return
            try:
                q=self.parse_settings() if self.mode.get()=='Rods / needles' else deepcopy(it.settings) if rod_mode(it) else preset('Rods / needles')
            except Exception as e:self.error(e);return
            if q.mode!='Rods / needles':q=preset('Rods / needles')
            win=tk.Toplevel(self.root);win.title(('Find missed rods' if append else 'Rod detection settings')+' — '+it.name);win.geometry('1130x760');win.minsize(870,630);win.transient(self.root);win.grab_set();set_app_icon(win)
            ttk.Label(win,text='Find missed rods' if append else 'Multi-scale rod detection',font=(FONTS['ui'][0],14,'bold')).pack(anchor='w',padx=12,pady=(10,3))
            ttk.Label(win,text=('Search within the existing mask. Existing measurements and reviews are preserved.' if append else 'Preview small, medium and large rods using image edges and the skeleton. The original mask is reused when available. Replace proposals only after inspection.'),wraplength=1080).pack(fill='x',padx=12)
            outer=ttk.Panedwindow(win,orient='horizontal');outer.pack(fill='both',expand=True,padx=10,pady=6);side_outer=ttk.Frame(outer,width=310);main=ttk.Frame(outer);outer.add(side_outer,weight=0);outer.add(main,weight=1)
            sc=tk.Canvas(side_outer,width=285,highlightthickness=0,bg=C['card']);sb=ttk.Scrollbar(side_outer,command=sc.yview);sc.configure(yscrollcommand=sb.set);sb.pack(side='right',fill='y');sc.pack(fill='both',expand=True);side=ttk.Frame(sc,padding=8);wid=sc.create_window((0,0),window=side,anchor='nw');side.bind('<Configure>',lambda e:sc.configure(scrollregion=sc.bbox('all')));sc.bind('<Configure>',lambda e:sc.itemconfigure(wid,width=e.width));sc.bind('<MouseWheel>',lambda e:sc.yview_scroll(-int(e.delta/120),'units'));sc.bind('<Button-4>',lambda e:sc.yview_scroll(-1,'units'));sc.bind('<Button-5>',lambda e:sc.yview_scroll(1,'units'))
            vs={};keys=('rod_small','rod_medium','rod_large','rod_edges','rod_skeleton','rod_reconnect','rod_adaptive','rod_sensitivity','rod_connection','min_rod_length','rod_width','rod_gap','rod_strictness')
            self.label(side,'Detect rod sizes');row=ttk.Frame(side);row.pack(fill='x')
            for k,title in [('rod_small','Small'),('rod_medium','Medium'),('rod_large','Large')]:vs[k]=tk.BooleanVar(value=getattr(q,k));ttk.Checkbutton(row,text=title,variable=vs[k]).pack(side='left',padx=3)
            self.label(side,'Detection methods')
            for k,title in [('rod_edges','Parallel grayscale edges'),('rod_skeleton','Thin rods / centerlines'),('rod_reconnect','Reconnect aligned fragments'),('rod_adaptive','Adapt size limits to image width')]:vs[k]=tk.BooleanVar(value=getattr(q,k));ttk.Checkbutton(side,text=title,variable=vs[k]).pack(anchor='w',pady=2)
            self.label(side,'Sensitivity and search range')
            for k,title,sl in [('rod_sensitivity','Detection sensitivity (%)',(0,100,5)),('rod_connection','Connection strength (%)',(0,100,5)),('min_rod_length','Minimum length (px)',None),('rod_width','Expected max width (px)',None),('rod_gap','Max gap (px)',None),('rod_strictness','Auto-accept strictness (%)',(0,100,5))]:self.field(side,vs,k,title,getattr(q,k),slider=sl)
            ttk.Label(side,text='With adaptive sizes, pixel limits refer to a 1024-pixel-wide image. Disable it for exact native-pixel limits.',wraplength=275,style='Hint.TLabel').pack(fill='x',pady=4)
            ttk.Button(side,text='? Detection help',command=lambda:messagebox.showinfo('Rod detection','Parallel edges use actual grayscale side boundaries; skeleton detects thin rods at several scales. Rectangles approximate visible projected length and width. Increase sensitivity or enable small rods to recover short structures. Reconnection is an inferred proposal requiring review, not a reconstructed hidden length. Existing accepted rods are retained by Find missed rods. Draw a rectangle to restrict search to centers inside it.',parent=win)).pack(fill='x',pady=3)
            f=Figure(figsize=(6,5));ax=f.add_axes([.02,.02,.96,.96]);cv=FigureCanvasTkAgg(f,master=main);cv.get_tk_widget().pack(fill='both',expand=True);nav=NavigationToolbar2Tk(cv,main,pack_toolbar=False);nav.update();style_toolbar(nav);nav.pack(fill='x');viewvar=tk.StringVar(value='Proposals')
            row=ttk.Frame(main);row.pack(fill='x',before=cv.get_tk_widget());ttk.Label(row,text='Preview:').pack(side='left');viewbox=ttk.Combobox(row,textvariable=viewvar,values=['Proposals','Mask','Original'],state='readonly',width=12);viewbox.pack(side='left',padx=4)
            bounds=[None];result=[None];signature=[None];running=[False];closed=[False];selector=[None];area=tk.BooleanVar(value=False);info=tk.StringVar(value='Adjust settings, then Preview detection. Draw a rectangle to limit the search area.')
            def read():
                r=deepcopy(q)
                for k,v in vs.items():
                    x=getattr(r,k);setattr(r,k,bool(v.get()) if isinstance(x,bool) else int(float(v.get())) if isinstance(x,int) else float(v.get()))
                validate(r)
                if not any((r.rod_small,r.rod_medium,r.rod_large)):raise ValueError('Choose at least one rod size band.')
                if not any((r.rod_edges,r.rod_skeleton)):raise ValueError('Choose at least one detection method.')
                return r
            def sig():return tuple(str(v.get()) for v in vs.values()),bounds[0]
            def draw_preview():
                from matplotlib.patches import Rectangle
                if selector[0] is not None:selector[0].disconnect_events();selector[0]=None
                ax.clear();base=it.img if viewvar.get()!='Mask' else (result[0][2] if result[0] is not None else it.mask if has_mask else np.zeros_like(it.img))
                ax.imshow(base,cmap='gray',vmin=0,vmax=1,interpolation='nearest');ax.axis('off')
                if viewvar.get()=='Proposals':
                    if append:
                        for l in it.lines:draw_rod_shape(ax,l,it.cal,self.opt,'#22ff70' if l['status']=='accepted' else '#888888' if l['status']=='rejected' else 'orange')
                    if result[0] is not None:
                        for l in result[0][1]:draw_rod_shape(ax,l,it.cal,self.opt,'cyan' if append else '#22ff70' if l['status']=='accepted' else 'orange')
                if bounds[0]:
                    x0,y0,x1,y1=bounds[0];ax.add_patch(Rectangle((x0,y0),x1-x0,y1-y0,fill=False,color='cyan',linestyle='--',linewidth=1.6,zorder=15))
                selector[0]=RectangleSelector(ax,select_region,useblit=False,button=[1],minspanx=5,minspany=5,spancoords='pixels',props=dict(facecolor='none',edgecolor='cyan',linestyle='--'));selector[0].set_active(area.get());cv.draw_idle()
            def select_region(a,b):
                if running[0] or nav.mode or a.xdata is None or b.xdata is None:return
                x0,x1=sorted((int(round(a.xdata)),int(round(b.xdata))));y0,y1=sorted((int(round(a.ydata)),int(round(b.ydata))));x0=max(0,x0);y0=max(0,y0);x1=min(it.img.shape[1],x1);y1=min(it.crop,y1)
                if x1-x0<5 or y1-y0<5:return
                bounds[0]=(x0,y0,x1,y1);signature[0]=None;info.set('Search area selected. Preview again to update proposals.');win.after_idle(draw_preview)
            def set_area():
                if selector[0] is not None:selector[0].set_active(area.get())
                info.set('Drag a rectangle on the preview image.' if area.get() else 'Use Preview detection to update results.')
            ttk.Checkbutton(row,text='Select search area',variable=area,command=set_area).pack(side='left',padx=6)
            def clear_area():bounds[0]=None;signature[0]=None;area.set(False);draw_preview()
            ttk.Button(row,text='Whole image',command=clear_area).pack(side='left')
            viewbox.bind('<<ComboboxSelected>>',lambda e:draw_preview());ttk.Label(win,textvariable=info,wraplength=1080,font=FONTS['bold']).pack(fill='x',padx=12)
            progress=ttk.Progressbar(win,mode='indeterminate');progress.pack(fill='x',padx=12,pady=3)
            buttons=ttk.Frame(win,padding=8);buttons.pack(fill='x');out=queue.Queue()
            def preview():
                if running[0]:return
                try:r=read()
                except Exception as e:info.set(str(e));return
                snap=sig();box=bounds[0];running[0]=True;signature[0]=None;info.set('Detecting rods from grayscale edges and mask…');progress.start(12);preview_btn.configure(state='disabled');apply_btn.configure(state='disabled');add_btn.configure(state='disabled')
                def worker():
                    try:
                        if has_mask:mask=it.mask;work=it.work
                        else:_,work,mask,_,_,_=analyse_array(it.img,r,it.cal,it.roi,{})
                        search=None
                        if box:
                            search=np.zeros(mask.shape,bool);x0,y0,x1,y1=box;search[y0:y1,x0:x1]=True
                        proposed=rod_candidates(work,mask,r,it.cal,it.roi,raw=it.img,search_roi=search)
                        if append:proposed=append_missed_rods(it,proposed)
                        out.put((r,proposed,mask,snap,None))
                    except Exception as e:
                        log=report_exception('Rod detection preview: '+it.name,e);out.put((None,None,None,snap,str(e)+(f' | Diagnostic log: {log}' if log else '')))
                threading.Thread(target=worker,daemon=True).start()
                def poll():
                    if closed[0] or not win.winfo_exists():return
                    try:r,ps,mask,snap,err=out.get_nowait()
                    except queue.Empty:win.after(80,poll);return
                    running[0]=False;progress.stop();preview_btn.configure(state='normal')
                    if err:info.set(err);return
                    result[0]=(r,ps,mask);signature[0]=snap;info.set(f'{len(ps)} '+('additional review candidates' if append else f'proposals; {sum(l["status"]=="accepted" for l in ps)} provisionally auto-accepted')+'. Inspect visible endpoints and widths before accepting.');draw_preview();apply_btn.configure(state='normal');add_btn.configure(state='normal' if has_mask else 'disabled')
                win.after(80,poll)
            def persist(r,update_applied):
                for k in keys:
                    value=getattr(r,k);self.svars[k].set(value);setattr(it.settings,k,value)
                    if update_applied and it.applied is not None and rod_mode(it):it.applied[k]=value
            def apply(add=False):
                if running[0] or self.cur is not it:return
                if result[0] is None or signature[0]!=sig():info.set('Settings or search area changed. Preview detection again before applying.');return
                r,ps,mask=result[0]
                if not has_mask:
                    if append or bounds[0]:info.set('Analyse the full rod image first.');return
                    self.mode.set('Rods / needles');self.refreshing=True
                    for k,v in self.svars.items():v.set(getattr(r,k))
                    self.refreshing=False;close();self.analyse_mode();return
                if bounds[0] and not add and not append:info.set('A local search cannot replace all rods. Use Append missed rods or Whole image.');return
                if add or append:
                    new=ps if append else append_missed_rods(it,ps)
                    if not new:info.set('No additional nonduplicate proposals. Try a different setting or region.');return
                    self.remember_rods(True)
                    for l in new:l['search_settings']={k:getattr(r,k) for k in keys};l['search_region']=bounds[0]
                    it.lines.extend(new);action=f'Appended {len(new)} new pending rods; previous reviews preserved.'
                else:
                    if not messagebox.askyesno('Replace rod proposals?','Replace the rod measurements and review decisions using the current mask? Undo can restore the previous list.',parent=win):return
                    self.remember_rods(True);it.lines=list(ps);action=f'Replaced rod proposals with {len(ps)} new candidates. Mask unchanged.'
                self.refreshing=True;persist(r,not(add or append));self.refreshing=False;it.history.append({'event':'append rod proposals' if add or append else 'replace rod proposals','settings':{k:getattr(r,k) for k in keys},'search_region':bounds[0],'count':len(ps),'time':time.time()});self.selected=None;self.view.set('Rod segments');self.redraw();self.status.set(action);close()
            def close():
                closed[0]=True
                if selector[0] is not None:selector[0].disconnect_events()
                progress.stop();win.destroy()
            preview_btn=ttk.Button(buttons,text='Preview detection',command=preview,style='MicroscopyExport.TButton');preview_btn.pack(side='left',fill='x',expand=True,padx=3)
            apply_btn=ttk.Button(buttons,text='Append new proposals' if append else 'Apply / replace proposals',command=lambda:apply(append),state='disabled');apply_btn.pack(side='left',fill='x',expand=True,padx=3)
            add_btn=ttk.Button(buttons,text='Append missed rods',command=lambda:apply(True),state='disabled');
            if not append:add_btn.pack(side='left',fill='x',expand=True,padx=3)
            ttk.Button(buttons,text='Close',command=close).pack(side='right',padx=4);win.protocol('WM_DELETE_WINDOW',close);draw_preview();win._detection_test=(vs,preview,apply,result,signature,running,bounds);return win

        def batch_rod_dialog(self):
            if not self.guard() or not rod_mode(self.cur):return
            it=self.cur
            win=tk.Toplevel(self.root);win.title('Batch review — '+it.name);win.resizable(True,True);set_app_icon(win)
            # A normal decorated toplevel supports native maximize on Windows.
            # Keep the modal grab, but do not mark it transient (which can hide maximize).
            sw,sh=win.winfo_screenwidth(),win.winfo_screenheight()
            w,h=min(1200,sw-40),min(850,sh-100)
            win.geometry(f'{w}x{h}+{max(0,(sw-w)//2)}+{max(0,(sh-h)//2-20)}');win.minsize(min(680,w),min(550,h));win.grab_set()
            # Pack the fixed footer FIRST, reserving its space before the expandable preview.
            footer=ttk.Frame(win);footer.pack(side='bottom',fill='x',padx=10,pady=(3,8))
            legend=ttk.Label(footer,text='Cyan = matching pending rods  •  Blue/orange rectangle = accepted  •  Orange = other pending  •  Gray = rejected',wraplength=850);legend.pack(fill='x',pady=(0,4))
            actions=ttk.Frame(footer);actions.pack(fill='x');bottom=ttk.Frame(footer);bottom.pack(fill='x')
            for col in range(3):actions.columnconfigure(col,weight=1,uniform='review');bottom.columnconfigure(col,weight=1,uniform='review')
            def maximize_review():
                try:
                    if win.state()=='zoomed':win.state('normal')
                    else:win.state('zoomed')
                except tk.TclError:
                    try:win.attributes('-zoomed',not bool(win.attributes('-zoomed')))
                    except tk.TclError:win.geometry(f'{sw-20}x{sh-80}+0+0')
            titlebar=ttk.Frame(win);titlebar.pack(fill='x',padx=10,pady=(8,3))
            ttk.Button(titlebar,text='Maximize / restore',command=maximize_review).pack(side='right')
            unit='µm' if it.cal.unit=='nm' and self.opt.get('result_unit')=='µm' else it.cal.unit
            ttk.Label(titlebar,text='Batch review | visible rod segments',style='Title.TLabel').pack(side='left',anchor='w')
            instruction=ttk.Label(win,text='Set optional ranges, preview matching orange proposals, then accept or reject together. Zero = no limit. Dimensions alone cannot establish that a rod is complete.',wraplength=850);instruction.pack(fill='x',padx=10)
            fields=ttk.Frame(win);fields.pack(fill='x',padx=10,pady=6)
            vs=[tk.StringVar(value='0') for _ in range(5)]
            for k,label in enumerate([f'Min length ({unit})',f'Max length ({unit})',f'Min width ({unit})',f'Max width ({unit})','Min length / width']):
                col=ttk.Frame(fields);col.pack(side='left',fill='x',expand=True,padx=3);ttk.Label(col,text=label).pack(anchor='w');ttk.Entry(col,textvariable=vs[k],width=12).pack(fill='x')
            edge=tk.BooleanVar(value=True);dup=tk.BooleanVar(value=True);inferred=tk.BooleanVar(value=True)
            checks=ttk.Frame(win);checks.pack(fill='x',padx=10);ttk.Checkbutton(checks,text='Exclude near-edge / ROI-cut segments',variable=edge).grid(row=0,column=0,sticky='w');ttk.Checkbutton(checks,text='Skip probable duplicates',variable=dup).grid(row=0,column=1,sticky='w',padx=8);ttk.Checkbutton(checks,text='Skip inferred joins',variable=inferred).grid(row=1,column=0,sticky='w')
            info=tk.StringVar();info_label=ttk.Label(win,textvariable=info,wraplength=850);info_label.pack(fill='x',padx=10,pady=4)
            def resize_review(event):
                if event.widget is win:
                    for label in (legend,instruction,info_label):label.configure(wraplength=max(200,event.width-32))
            win.bind('<Configure>',resize_review,add='+')
            content=ttk.Panedwindow(win,orient='horizontal');content.pack(fill='both',expand=True,padx=10)
            imageframe=ttk.Frame(content);tableframe=ttk.Frame(content);content.add(imageframe,weight=3);content.add(tableframe,weight=2)
            fig=Figure(figsize=(5,4),dpi=90);ax=fig.add_axes([.02,.02,.96,.96]);canvas=FigureCanvasTkAgg(fig,master=imageframe);canvas.get_tk_widget().pack(fill='both',expand=True);nav=NavigationToolbar2Tk(canvas,imageframe,pack_toolbar=False);nav.update();style_toolbar(nav);nav.pack(fill='x')
            tree=ttk.Treeview(tableframe,columns=('id','length','width','ratio'),show='headings',selectmode='extended');scroll=ttk.Scrollbar(tableframe,command=tree.yview);tree.configure(yscrollcommand=scroll.set);scroll.pack(side='right',fill='y');tree.pack(fill='both',expand=True)
            for k,t in [('id','ID'),('length','Length'),('width','Width'),('ratio','L/W')]:tree.heading(k,text=t);tree.column(k,width=65,anchor='center')
            matches=[];signature=None
            def sig():return tuple(v.get() for v in vs)+(edge.get(),dup.get(),inferred.get())
            def paint():
                ax.clear();draw_micrograph(ax,it,'Rod segments',self.opt);selected=set(tree.selection())
                for j in matches:
                    l=it.lines[j];draw_rod_shape(ax,l,it.cal,self.opt,'yellow' if str(j) in selected else 'cyan',True)
                canvas.draw_idle()
            def preview():
                nonlocal signature
                try:matches[:]=batch_rod_matches(it,[v.get() for v in vs],unit,edge.get(),dup.get(),inferred.get())
                except ValueError as e:info.set(str(e));signature=None;return False
                signature=sig();tree.delete(*tree.get_children());f=.001 if unit=='µm' else 1.
                for j in matches:
                    l=it.lines[j];tree.insert('','end',iid=str(j),values=(j+1,f"{l['length']*f:.4g}",f"{l['width']*f:.4g}",f"{rod_value(l,'aspect_ratio'):.3g}"))
                pending=sum(l['status']=='unverified' for l in it.lines);info.set(f'{len(matches)} matching / {pending} pending • {sum(l["status"]=="accepted" for l in it.lines)} accepted. Select rows to highlight in yellow.');paint();return True
            def apply(state,which):
                if self.cur is not it or self.busy:return
                if which!='all' and signature!=sig():preview();info.set(info.get()+' — check updated preview, then click again.');return
                ids=[j for j,l in enumerate(it.lines) if l['status']=='unverified'] if which=='all' else [int(q) for q in tree.selection()] if which=='selected' else list(matches)
                ids=[j for j in ids if it.lines[j]['status']=='unverified']
                if not ids:info.set('No pending rods selected.');return
                if not messagebox.askyesno('Confirm batch review',f'{state.capitalize()} {len(ids)} pending visible segments?'+ (' All pending bypass range and safety filters.' if which=='all' else '')+(' Check for overlap and hidden endpoints before using as complete rod lengths.' if state=='accepted' else ''),parent=win):return
                self.remember_rods()
                for j in ids:it.lines[j]['status']=state;it.lines[j]['reviewed_by_user']=True
                it.history.append({'event':'batch rod review','status':state,'ids':[j+1 for j in ids],'limits':list(sig()),'unit':unit,'scope':which})
                self.selected=None;self.redraw();preview()
            def undo_batch():
                if self.cur is it:self.undo();preview()
            def reset():
                for v in vs:v.set('0')
                edge.set(True);dup.set(True);inferred.set(True);preview()
            for k,(title,fn) in enumerate([('Preview matching rods',preview),('Accept matching',lambda:apply('accepted','matching')),('Reject matching',lambda:apply('rejected','matching')),('Accept selected',lambda:apply('accepted','selected')),('Accept all pending…',lambda:apply('accepted','all')),('Reject all pending…',lambda:apply('rejected','all'))]):
                ttk.Button(actions,text=title,command=fn).grid(row=k//3,column=k%3,sticky='ew',padx=2,pady=2)
            for k,(title,fn) in enumerate([('Undo last review',undo_batch),('Reset limits',reset),('Close',win.destroy)]):
                ttk.Button(bottom,text=title,command=fn).grid(row=0,column=k,sticky='ew',padx=2,pady=2)
            tree.bind('<<TreeviewSelect>>',lambda e:paint());tree.bind('<Control-a>',lambda e:(tree.selection_set(tree.get_children()),'break')[-1]);preview()
            win._batch_test=(vs,preview,apply,undo_batch,tree,matches)
            return win

        def rod_table(self):
            if not self.guard():return
            it=self.cur;win=tk.Toplevel(self.root);win.title('Review visible line segments — '+it.name);win.geometry('760x480')
            ttk.Label(win,text='Only accepted visible line segments enter rod length plots. Width uses transverse samples, paired edges or approximate EDT; a manually drawn width can replace it.').pack(fill='x',padx=5,pady=5)
            frame=ttk.Frame(win);frame.pack(fill='both',expand=True);tree=ttk.Treeview(frame,columns=('id','length','width','angle','state'),show='headings',selectmode='extended');sy=ttk.Scrollbar(frame,command=tree.yview);tree.configure(yscrollcommand=sy.set);tree.pack(side='left',fill='both',expand=True);sy.pack(side='right',fill='y')
            for k,t in [('id','ID'),('length','Length ('+it.cal.unit+')'),('width','Width ('+it.cal.unit+')'),('angle','Angle (°)'),('state','Review')]:tree.heading(k,text=t);tree.column(k,width=110,anchor='center')
            def refresh():
                tree.delete(*tree.get_children())
                for j,l in enumerate(it.lines):tree.insert('','end',iid=str(j),values=(j+1,f"{l['length']:.4g}",f"{l['width']:.4g}",f"{l['angle']:.1f}",l['status']))
            def review(state):
                if self.busy or self.cur is not it:return
                self.remember_rods()
                for q in tree.selection():
                    l=it.lines[int(q)];l['status']=state;l['reviewed_by_user']=True;it.history.append({'event':'line table review','line':dict(l)})
                refresh();self.redraw()
            def locate(e=None):
                if not tree.selection() or self.cur is not it:return
                l=it.lines[int(tree.selection()[0])];self.selected=int(tree.selection()[0])+1;self.view.set('Rod segments');self.redraw_image();self.ax.plot([l['x0'],l['x1']],[l['y0'],l['y1']],color='yellow',lw=3);self.canvas.draw_idle()
            tree.bind('<<TreeviewSelect>>',locate);buttons=ttk.Frame(win);buttons.pack(fill='x')
            for t,state in [('Accept','accepted'),('Reject','rejected'),('Reset','unverified')]:ttk.Button(buttons,text=t,command=lambda x=state:review(x)).pack(side='left',padx=5,pady=4)
            ttk.Button(buttons,text='Close',command=win.destroy).pack(side='right');refresh()
        def clear_lines(self):
            if self.guard() and messagebox.askyesno('Clear measurements','Remove all line and profile measurements?',parent=self.root):self.cur.lines=[];self.cur.profiles=[];self.cur.history.append({'event':'clear lines'});self.redraw()
        def highlight_row(self,pid):
            if self.table.exists(str(pid)):self.table.selection_set(str(pid));self.table.see(str(pid))
            elif self.table.selection():self.table.selection_remove(*self.table.selection())
        def table_select(self,e):
            if self.table.selection():
                pid=int(self.table.selection()[0]);
                if self.selected!=pid:
                    # v101: keep drawing tools active (Freehand, Polygon, Smart…); a row
                    # highlighted after registering an outline must not switch to Select.
                    drawing=self.tool.get() in ('Freehand particle','Add polygon','Smart particle','Add rectangle','Add ellipse','Add circle','Remove particles brush')
                    self.selected=pid
                    if not drawing:self.tool.set('Select');self.start=None
                    if rod_mode(self.cur):self.view.set('Rod segments')
                    elif self.view.get()=='FFT':self.view.set('Overlay')
                    self.redraw_image()
        def pick_color(self,k):
            c=colorchooser.askcolor(color=self.pvars[k].get(),parent=self.root)[1]
            if c:self.pvars[k].set(c);self.apply_plot()
        def apply_plot(self):
            try:
                o={}
                for k,v in self.pvars.items():
                    old=PLOT_DEFAULTS[k];a=v.get();o[k]=bool(a) if isinstance(old,bool) else int(float(a)) if isinstance(old,int) else float(a) if isinstance(old,float) else str(a)
                if not 0<o['width']<=30 or not 0<o['height']<=30 or not 50<=o['dpi']<=1200 or o['bins']<0 or o['bins']>500 or not 0<=o['alpha']<=1:raise ValueError('Check figure dimensions, bins, DPI and opacity.')
                if not 0<=o['rod_fill']<=1:raise ValueError('Rod fill opacity must be 0–1.')
                if not 1<=o['id_font']<=72:raise ValueError('ID font size must be 1–72 pt.')
                if o['font']<=0 or o['outline_width']<=0 or o['scale_thickness']<=0 or o['scale_bar']<0:raise ValueError('Plot sizes must be positive.')
                for k in ('xmin','xmax','ymin','ymax'):
                    if o[k]!='':float(o[k])
                if o['metric']=='Particle size':o['metric']='ecd'
                self.opt={**PLOT_DEFAULTS,**o};self.redraw()
            except Exception as e:self.error(e)
        def table_dimension(self,value,unit):
            if not np.isfinite(value):return '—'
            display,factor=physical_unit(value,unit,self.opt)
            return f'{value*factor:.4g} {display}' if self.opt.get('result_unit')=='Automatic' else f'{value*factor:.4g}'
        def update_legend(self):
            mode=(self.cur.applied or {}).get('mode',self.cur.settings.mode) if self.cur else 'Generic particles'
            key=(mode,self.opt.get('outline_color'),self.cur is not None and self.cur.roi is not None)
            if key==self.legend_key:return
            self.legend_key=key
            for child in self.legend_rows.winfo_children():child.destroy()
            rods=mode=='Rods / needles';entries=[('#22ff70' if rods else self.opt.get('outline_color','#22ff70'),'Accepted',False),('#ffdf00','Selected',False),('#ff9d2e','Review' if rods else 'Edge-cut',not rods),('#999999','Excluded',False),('#00bcd4','Manual / ROI',False),('#ff35dc','Scale',True)]
            if mode==FIBRILLAR:entries=[(self.opt.get('outline_color','#22ff70'),'Included branch',False),('#ffd343','Junction',False),('#ffdf00','Selected',False),('#888888','Excluded / filtered',False),('#00bcd4','ROI',True),('#ff35dc','Scale',True)]
            if not rods and mode!=FIBRILLAR:entries.append(('#ffdf00','Pending review',True))
            if mode=='TEM ring / core-rim':entries.extend([('#ffcf40','Inner diameter',True),('#e78c42','Apparent rim',False)])
            if rods:
                entries[0]=(ROD_LENGTH_COLOR,'Length sides (accepted)',False);entries.append((ROD_WIDTH_COLOR,'Width sides',False));entries[4]=('#ff9d2e','Inferred / edge',True)
                if self.cur is not None and self.cur.roi is not None:entries.append(('#00bcd4','ROI',True))
            if mode==SPIKED:entries.extend([('#00bcd4','Body reference',True),('#22ff70','Envelope',False),('#ffda38','Spike height',False),('#b49bea','Spike width',False)])
            for index,(col,txt,dashed) in enumerate(entries):
                frame=ttk.Frame(self.legend_rows);frame.grid(row=index//3,column=index%3,sticky='w',padx=(0,10),pady=1)
                sw=tk.Canvas(frame,width=24,height=16,bg=C['card'],highlightthickness=0);sw.create_line(2,8,22,8,fill=col,width=3,dash=(4,3) if dashed else ());sw.pack(side='left',padx=(0,3));ttk.Label(frame,text=txt,style='MicroscopyLegend.TLabel').pack(side='left')
        def redraw_image(self):
            self.update_legend()
            key=(id(self.cur),self.view.get()=='FFT');old=(self.ax.get_xlim(),self.ax.get_ylim()) if getattr(self,'_view_key84',None)==key and self.ax.images else None;self._view_key84=key
            self.ax.clear();self.drag_artist=None;self.drag_text=None;self.region_artist=None;self.remove_cursor=None;self.remove_trail=None;self.ax.set_axis_off()
            c=self.cur.cal if self.cur else None
            self.cal_status.set('Calibration: no image' if c is None else 'Calibration required — pixels only' if c.unit!='nm' else f'Calibration: {c.x:.6g} nm/px'+(f' × {c.y:.6g}' if not np.isclose(c.x,c.y) else ''))
            self.cal_detail.set('Open an image and confirm its printed scale bar.' if c is None else ('Confirmed' if c.verified and c.unit=='nm' else 'VERIFY SCALE' if c.unit=='nm' else 'Draw scale in zoom calibration')+f'  |  {self.cur.raw.shape[1]} × {self.cur.raw.shape[0]} px')
            self.cal_label.configure(foreground='#284970' if c is None or c.verified else '#8b570c')
            if self.cur:
                try:
                    draw_micrograph(self.ax,self.cur,self.view.get(),self.opt,self.points,self.selected)
                except Exception as e:self.ax.text(.5,.5,str(e),ha='center',va='center',transform=self.ax.transAxes)
            else:self.ax.text(.5,.5,'Open SEM / TEM images',ha='center',va='center',transform=self.ax.transAxes)
            if old is not None:self.ax.set_xlim(old[0]);self.ax.set_ylim(old[1])
            self.canvas.draw_idle()
        def ensure_plot_space(self):
            h=self.results_pane.winfo_height()
            if h>150 and self.results_pane.sashpos(0)<min(105,h*.42):self.results_pane.sashpos(0,min(h-65,max(105,int(h*.50))))
        def emphasize_summary(self):
            self.summary.tag_remove('key_measurement','1.0','end')
            for n,line in enumerate(self.summary.get('1.0','end').splitlines(),1):
                if line.lower().startswith(('mean ','median ','surface pore area fraction')):self.summary.tag_add('key_measurement',f'{n}.0',f'{n}.end')
        def tem_feature_review(self):
            if not self.guard():return
            it=self.cur;mode=(it.applied or {}).get('mode');spiked=mode==SPIKED
            if mode not in (RING,SPIKED):return
            win=tk.Toplevel(self.root);win.title('Review projected protrusions' if spiked else 'Review inner contrast boundaries');win.geometry('1050x710');win.minsize(650,450);set_app_icon(win);win.transient(self.root);win.grab_set()
            ttk.Label(win,text='Select one or several rows to include/exclude the internal feature only. Outer particle decisions are preserved. Dimensions are projected, not a 3D reconstruction.',wraplength=900,padding=7).pack(fill='x')
            footer=ttk.Frame(win,padding=5);footer.pack(side='bottom',fill='x')
            frame=ttk.Panedwindow(win,orient='horizontal');frame.pack(fill='both',expand=True);left=ttk.Frame(frame);right=ttk.Frame(frame);frame.add(left,weight=2);frame.add(right,weight=1)
            fig=Figure(figsize=(5,5),layout='constrained');ax=fig.add_subplot(111);cv=FigureCanvasTkAgg(fig,master=left);cv.get_tk_widget().pack(fill='both',expand=True);nav=NavigationToolbar2Tk(cv,left);nav.update();style_toolbar(nav)
            cols=('particle','feature','height','width','state') if spiked else ('particle','inner','rim','state');tr=ttk.Treeview(right,columns=cols,show='headings',selectmode='extended');sb=ttk.Scrollbar(right,command=tr.yview);tr.configure(yscrollcommand=sb.set);sb.pack(side='right',fill='y');tr.pack(fill='both',expand=True)
            for c in cols:tr.heading(c,text=c.title());tr.column(c,width=86,anchor='center')
            records={};undo=[]
            def refresh():
                previous=tr.selection();tr.delete(*tr.get_children());records.clear()
                outer=set(accepted(it).id)
                for r in it.df.itertuples():
                    if int(r.id) not in outer:continue
                    if spiked:
                        g=spike_geometry(it,r)
                        if not g:continue
                        for j,z in enumerate(g[1],1):
                            key=(int(r.id),j);iid=f'{r.id}:{j}';records[iid]=(r,z,key);tr.insert('','end',iid=iid,values=(r.id,j,self.table_dimension(z['height'],it.cal.unit),self.table_dimension(z['width'],it.cal.unit),'Excluded' if key in it.spike_excluded else 'Included candidate'))
                    else:
                        iid=str(r.id);key=int(r.id);records[iid]=(r,None,key);tr.insert('','end',iid=iid,values=(r.id,self.table_dimension(r.inner_contrast_diameter,it.cal.unit),self.table_dimension(r.apparent_rim_thickness,it.cal.unit),'Excluded' if key in it.inner_excluded else 'Included candidate' if np.isfinite(r.inner_contrast_diameter) else 'Not resolved'))
                keep=[i for i in previous if tr.exists(i)]
                if keep:tr.selection_set(keep)
                elif tr.get_children():tr.selection_set(tr.get_children()[0])
                paint()
            def paint(event=None):
                ax.clear();selection=tr.selection();r=records.get(selection[0]) if selection else None
                draw_micrograph(ax,it,'Overlay',self.opt)
                if r:
                    row,z,key=r;rad=max(12,row.ecd/min(it.cal.x,it.cal.y)*.76);cx=row.x_px;cy=row.y_px
                    ax.set_xlim(cx-rad,cx+rad);ax.set_ylim(cy+rad,cy-rad)
                    if spiked:
                        g=spike_geometry(it,row)
                        for j,q in enumerate(g[1],1):
                            a=q['angle'];x=cx+q['tip']*np.cos(a)/it.cal.x;y=cy+q['tip']*np.sin(a)/it.cal.y;ax.text(x,y,str(j),color='yellow' if j==key[1] else 'white',fontsize=9,bbox=dict(facecolor='#24364d',alpha=.8,pad=1,edgecolor='none'))
                        if z:
                            a=z['angle'];ax.plot(cx+np.array([z['base'],z['tip']])*np.cos(a)/it.cal.x,cy+np.array([z['base'],z['tip']])*np.sin(a)/it.cal.y,color='#ffdf00',lw=3)
                    elif np.isfinite(row.inner_contrast_diameter):
                        from matplotlib.patches import Ellipse
                        ax.add_patch(Ellipse((cx,cy),row.inner_contrast_diameter/it.cal.x,row.inner_contrast_diameter/it.cal.y,fill=False,edgecolor='yellow',lw=2,ls='--'))
                cv.draw_idle()
            def change(include):
                target=it.spike_excluded if spiked else it.inner_excluded;undo.append(set(target))
                keys={records[i][2] for i in tr.selection() if i in records}
                if include:target.difference_update(keys)
                else:target.update(keys)
                refresh();self.redraw()
            def revert():
                if undo:
                    target=it.spike_excluded if spiked else it.inner_excluded;target.clear();target.update(undo.pop());refresh();self.redraw()
            def radial():
                sel=tr.selection();r=records.get(sel[0]) if sel else None
                if not r:return
                row=r[0];pop=tk.Toplevel(win);pop.title('Radial profile — particle '+str(row.id));pop.geometry('800x490');f=Figure(figsize=(7,4),layout='constrained');a=f.add_subplot(111)
                if spiked:
                    g=spike_geometry(it,row);_,z,(_,_,ang,base,out,valid)=g;factor=physical_unit(float(np.median(base)),it.cal.unit,self.opt)[1];unit=physical_unit(float(np.median(base)),it.cal.unit,self.opt)[0];a.plot(np.degrees(ang),np.where(valid,out,np.nan)*factor,label='Visible contour');a.plot(np.degrees(ang),np.where(valid,base,np.nan)*factor,label='Body reference',ls='--');a.set(xlabel='Angle (°)',ylabel='Radial distance ('+unit+')')
                else:
                    r,pr,_=tem_radial_profile(it,row);a.plot(r,pr,label='Intensity profile');a.set(xlabel='Normalized radius',ylabel='Grayscale intensity')
                    if np.isfinite(row.inner_contrast_diameter):a.axvline(row.inner_contrast_diameter/row.ecd,label='Inner contrast',ls='--',color='#dc8a37')
                a.legend();canvas=FigureCanvasTkAgg(f,master=pop);canvas.get_tk_widget().pack(fill='both',expand=True);canvas.draw()
            tr.bind('<<TreeviewSelect>>',paint);tr.bind('<Control-a>',lambda e:(tr.selection_set(tr.get_children()),'break')[1]);
            for label,fn in [('Include selected',lambda:change(True)),('Exclude selected',lambda:change(False)),('Radial profile',radial),('Undo',revert),('Close',win.destroy)]:ttk.Button(footer,text=label,command=fn).pack(side='left',fill='x',expand=True,padx=3)
            refresh();win._feature_test=(tr,change,revert,records,radial);return win
        def toggle_tem_details(self):
            self.tem_show_details=not self.tem_show_details;self.redraw_results()
        def arrange_tem_readout(self,mode):
            self.tem_stats_frame.pack_forget();self.tem_results_nav.pack_forget();self.rod_stats_frame.pack_forget();self.summary_frame.pack_forget();self.individual_frame.pack_forget()
            if mode in TEM_PRIMARY:
                self.tem_results_nav.pack(fill='x');self.tem_details_button.configure(text='Statistics' if self.tem_show_details else 'Measurements…');self.tem_stats_title.set('Current image details' if self.tem_show_details else 'Current image statistics')
                if not self.tem_show_details:self.tem_stats_frame.pack(fill='both',expand=True);return
            self.summary_frame.pack(fill='x');self.individual_frame.pack(fill='both',expand=True)
        def tem_statistics_dialog(self):
            it=self.cur
            if not it or (it.applied or {}).get('mode') not in TEM_PRIMARY:return
            win=tk.Toplevel(self.root);win.title('TEM dimensional statistics — '+it.sample);win.geometry('820x580');win.minsize(500,400);set_app_icon(win)
            frame=ttk.Frame(win,padding=10);frame.pack(fill='both',expand=True)
            ttk.Label(frame,text='Accepted measurements — current image; individual spikes counted separately',wraplength=740).pack(fill='x')
            grid=ttk.Frame(frame);grid.pack(fill='both',expand=True)
            for j,k in enumerate(TEM_PRIMARY[(it.applied or {})['mode']]):
                panel=ttk.Frame(grid,padding=4);panel.grid(row=j//2,column=j%2,sticky='nsew');grid.columnconfigure(j%2,weight=1);grid.rowconfigure(j//2,weight=1)
                ttk.Label(panel,text=TEM_LABELS[k],foreground=tem_text_color(k,self.opt),font=FONTS['bold']).pack(anchor='w');st=statistics(tem_values(it,k));tab=ttk.Treeview(panel,columns=('stat','value'),show='headings',height=8);tab.heading('stat',text='Statistic');tab.heading('value',text='Value');tab.column('stat',width=100);tab.column('value',width=130);tab.pack(fill='both',expand=True)
                for label,key in [('Count','n'),('Mean','mean'),('Median','median'),('SD','sd'),('Minimum','min'),('Maximum','max'),('D10','D10'),('D90','D90')]:tab.insert('','end',values=(label,st['n'] if key=='n' else physical_text(st.get(key,np.nan),it.cal.unit,self.opt)))
            ttk.Button(frame,text='Close',command=win.destroy).pack(fill='x',pady=4);return win
        def change_tem_metric(self):
            self.tem_dashboard=self.tem_metric.get()==TEM_ALL
            if self.tem_dashboard:self.redraw_results();return
            k=next((k for k,v in TEM_LABELS.items() if v==self.tem_metric.get()),self.tem_metric.get());self.opt.update(kind='Histogram',metric=k,xmin='',xmax='',ymin='',ymax='');self.pvars['kind'].set('Histogram');self.pvars['metric'].set('Particle size' if k=='ecd' else k);self.redraw_results()
        def change_morph_metric(self):
            mode=morphology_mode(self.cur)
            if mode not in MORPH_METRICS:return
            metric=next((k for k in MORPH_METRICS[mode] if MORPH_LABELS[k]==self.morph_metric.get()),MORPH_METRICS[mode][0])
            self.opt.update(kind='Histogram',metric=metric,xmin='',xmax='',ymin='',ymax='');self.pvars['kind'].set('Histogram');self.pvars['metric'].set(metric);self.redraw_results()
        def redraw_morph_results(self,it,mode):
            # Uses the existing plot canvas, result table, image viewer and sample manager.
            self.rod_tools.pack_forget();self.rod_stats_frame.pack_forget();self.tem_metric_frame.pack_forget();self.tem_stats_frame.pack_forget();self.tem_results_nav.pack_forget()
            if not self.individual_frame.winfo_manager():self.individual_frame.pack(fill='both',expand=True)
            if not self.morph_result_controls.winfo_manager():self.morph_result_controls.pack(fill='x',before=self.results_pane,pady=3)
            keys=MORPH_METRICS[mode]
            if self.opt['metric'] not in keys:
                self.opt.update(kind='Histogram',metric=keys[0],xmin='',xmax='',ymin='',ymax='');self.pvars['kind'].set('Histogram');self.pvars['metric'].set(keys[0])
            self.last_results_mode=mode;self.morph_combo.configure(values=[MORPH_LABELS[k] for k in keys]);self.morph_metric.set(MORPH_LABELS[self.opt['metric']])
            if mode==FIBRILLAR:
                self.particle_edits.pack_forget();self.filter_panel.pack_forget();self.filter_toggle.pack_forget();self.edge_review_button.pack_forget()
                if not self.review_bar.winfo_manager():self.review_bar.pack(fill='x',before=self.review_status_label)
                self.size_definition.set('Network: branch lengths and median local widths. Mask coverage is independent of branch review.')
            else:
                if not self.particle_edits.winfo_manager():self.particle_edits.pack(fill='x',before=self.results_pane)
                if not self.filter_toggle.winfo_manager():self.filter_toggle.pack(anchor='w')
                if self.filters_open.get() and not self.filter_panel.winfo_manager():self.filter_panel.pack(fill='x')
                elif not self.filters_open.get():self.filter_panel.pack_forget()
                if not self.review_bar.winfo_manager():self.review_bar.pack(fill='x',before=self.review_status_label)
                if not self.edge_review_button.winfo_manager():self.edge_review_button.pack(fill='x',before=self.review_status_label)
                for key,lab in self.size_labels.items():lab.configure(text=('Minimum' if key=='min_size' else 'Maximum')+' projected width')
                self.size_definition.set('Platelet dimensions are projected principal-axis extents; width is the size-filter metric.')
            d=accepted(it);keep=set(d.id);length,width=('platelet_length','platelet_width') if mode==PLATELET else ('branch_length','fibril_width')
            self.quick_mode.set('Results: '+mode+(' | pending: '+self.mode.get() if self.mode.get()!=mode else ''))
            self.quick_count.set(f'{len(d)} included / {len(it.df)} detected '+('outlines' if mode==PLATELET else 'branches'))
            self.review_status.set('Review every outline; exclude merged or obscured features.' if mode==PLATELET else 'Review segmented network. Right-click a branch to include/exclude; edit ROI and reanalyse to change the mask.')
            self.pfig.clear();self.pax=self.pfig.add_subplot(111);its=compatible_items(self.items,it,self.scope.get())
            draw_plot(self.pax,its,self.opt);self.pcanvas.draw_idle()
            unit=self.opt.get('result_unit','Automatic') if it.cal.unit=='nm' else 'px';suffix='' if unit=='Automatic' else f' ({unit})'
            self.table.heading('ecd',text='Length'+suffix);self.table.heading('feret',text=('Width' if mode==PLATELET else 'Med. W.')+suffix);self.table.heading('shape',text='L/W' if mode==PLATELET else 'Tortuosity');self.table.delete(*self.table.get_children())
            for r in it.df.itertuples():
                ratio=r.aspect_ratio if mode==PLATELET else r.tortuosity
                state='Manual' if r.id in keep and r.manual else 'Included' if r.id in keep else 'Filtered' if r.filter_rejected or r.size_rejected else 'Edge-cut' if r.touches_edge else 'Excluded'
                self.table.insert('','end',iid=str(r.id),values=(r.id,self.table_dimension(getattr(r,length),it.cal.unit),self.table_dimension(getattr(r,width),it.cal.unit),f'{ratio:.3g}' if np.isfinite(ratio) else '—',state))
            txt=f'{mode} | {len(d)} included / {len(it.df)} detected\n'
            for k in (length,width):
                st=statistics(d[k] if k in d else []);txt+=f'Mean {MORPH_LABELS[k].lower()}: {physical_text(st.get("mean",np.nan),it.cal.unit,self.opt)} (n={st["n"]})\n'
            if mode==FIBRILLAR:
                net=it.cache.get('network_summary',{});voids=it.cache.get('network_voids',pd.DataFrame())
                if net:txt+=f'Mask coverage: {net["coverage"]:.3g}% | Junctions: {int(net["junction_count"])}\nJunction density: {net["junction_density"]:.3g} / {it.cal.unit}² | Skeleton length: {physical_text(net["total_skeleton_length"],it.cal.unit,self.opt)}\nClosed voids: {len(voids)}; mean equivalent diameter: {physical_text(statistics(voids["Diameter"] if "Diameter" in voids else []).get("mean",np.nan),it.cal.unit,self.opt)}\n'
            txt+='\n'.join('• '+w for w in quality(it));self.summary.configure(state='normal',height=4);self.summary.delete('1.0','end');self.summary.insert('1.0',txt);self.summary.configure(state='disabled')
            if self.selected and self.table.exists(str(self.selected)):self.highlight_row(self.selected)
        def change_workflow85(self):
            stage=self.workflow.get();self.image_action_columns=None;self.fit_image_actions()
            if stage in ('Review','Results') and self.focus_image85.get():self.focus_image85.set(False);self.toggle_image_focus85()
            if stage=='Review':self.regionbar85.pack(fill='x',after=self.image_actions)
            else:self.regionbar85.pack_forget()
            if stage in ('Setup','Results'):
                self.advanced_open.set(True);self.toggle_advanced();self.book.select((self.calpage if stage=='Setup' else self.plotpage)._settings_page)
            elif stage=='Detect':
                self.book.select(self.detect._settings_page);self.advanced_open.set(False);self.toggle_advanced()
            else:
                self.book.select(self.editpage._settings_page);self.advanced_open.set(False);self.toggle_advanced()
            self.redraw_results()
        def redraw_results(self):
            self._redraw_results85()
            self.refresh_batch96()
            stage=self.workflow.get()
            if stage!='Review':
                for widget in (self.review_bar,self.edge_review_button,self.particle_edits):widget.pack_forget()
            if stage=='Results':
                if not self.result_shortcuts85.winfo_manager():self.result_shortcuts85.pack(fill='x',before=self.results_pane,pady=3)
            else:self.result_shortcuts85.pack_forget()
            if stage in ('Setup','Detect') and not (self.cur and self.cur.applied):self.individual_frame.pack_forget()
        def _redraw_results85(self):
            self.configure_control_states();self.root.after_idle(self.emphasize_summary)
            current=self.cur
            self.result_units.set(self.opt.get('result_unit','Automatic'))
            rods=rod_mode(current)
            tm=(current.applied or {}).get('mode') if current else None
            pending_mode=self.mode.get()
            if pending_mode in MORPH_METRICS:
                if not self.morph_quick.winfo_manager():self.morph_quick.pack(fill='x',pady=3,**({'before':self.filter_toggle} if self.filter_toggle.winfo_manager() else {}))
                if pending_mode==PLATELET:self.network_controls.pack_forget();self.plate_controls.pack(fill='x',before=self.morph_quick.winfo_children()[-1])
                else:self.plate_controls.pack_forget();self.network_controls.pack(fill='x',before=self.morph_quick.winfo_children()[-1])
            else:self.morph_quick.pack_forget()
            if tm not in MORPH_METRICS:
                self.morph_result_controls.pack_forget()
                if self.opt['metric'] in ('platelet_length','platelet_width','branch_length','fibril_width','tortuosity'):self.opt['metric']='ecd';self.pvars['metric'].set('Particle size')
            if current and (tm==NANO or self.mode.get()==NANO):
                if not self.nano_actions.winfo_manager():self.nano_actions.pack(fill='x',before=self.results_pane,pady=1)
            else:self.nano_actions.pack_forget()
            if tm==RING:
                for b in (self.ring_actions,self.ring_setup_action):
                    if not b.winfo_manager():b.pack(fill='x',before=self.results_pane,pady=1)
            else:
                self.ring_actions.pack_forget();self.ring_setup_action.pack_forget()
            if tm in ('TEM dark particles',RING):
                if not self.core_action.winfo_manager():self.core_action.pack(fill='x',before=self.results_pane,pady=2)
            else:self.core_action.pack_forget()
            if tm in (RING,SPIKED):
                metrics=['ecd','inner_contrast_diameter','apparent_rim_thickness'] if tm==RING else ['overall_diameter','body_diameter','spike_height','spike_width','spike_count','spike_spacing','radial_roughness']
                if self.last_results_mode!=tm:self.tem_dashboard=True;self.tem_show_details=False
                self.tem_metric_combo.configure(values=[TEM_ALL]+[TEM_LABELS[k] for k in metrics]);self.tem_metric.set(TEM_ALL if self.tem_dashboard else TEM_LABELS[self.opt['metric'] if self.opt['metric'] in metrics else metrics[0]]);
                if self.opt['metric'] not in metrics:self.opt['metric']=metrics[0];self.pvars['metric'].set('Particle size' if metrics[0]=='ecd' else metrics[0])
                if not self.tem_metric_frame.winfo_manager():self.tem_metric_frame.pack(fill='x',before=self.results_pane)
            else:
                self.tem_metric_frame.pack_forget()
                if self.opt['metric'] in (*SPIKE_METRICS,*TEM_METRICS):self.opt['metric']='ecd';self.pvars['metric'].set('Particle size')
            result_mode=tm if tm in (*TEM_PRIMARY,*MORPH_METRICS) else rods
            if self.last_results_mode!=result_mode:
                self.last_results_mode=result_mode
                def resize_results():
                    h=self.results_pane.winfo_height()
                    if h>220:self.results_pane.sashpos(0,max(120,min(h-105,int(h*(.57 if tm in TEM_PRIMARY else .44 if rods else .54)))))
                self.root.after_idle(resize_results)
            if self.mode.get()=='Rods / needles' and not self.rod_quick.winfo_manager():self.rod_quick.pack(fill='x',**({'before':self.filter_toggle} if self.filter_toggle.winfo_manager() else {}))
            elif self.mode.get()!='Rods / needles':self.rod_quick.pack_forget()
            if self.mode.get()==VISIBLE_PORES and not self.pore_controls.winfo_manager():self.pore_controls.pack(fill='x',**({'before':self.filter_panel} if self.filter_panel.winfo_manager() else {}))
            elif self.mode.get()!=VISIBLE_PORES:self.pore_controls.pack_forget()
            self.arrange_tem_readout(tm)
            if tm in MORPH_METRICS:self.redraw_morph_results(current,tm);return
            if rods:
                self.particle_edits.pack_forget();self.label_help_button.pack_forget();self.review_bar.pack_forget();self.edge_review_button.pack_forget();self.filter_panel.pack_forget();self.filter_toggle.pack_forget()
                if not self.rod_tools.winfo_manager():self.rod_tools.pack(fill='x',before=self.results_pane)
                self.size_definition.set('Visible rod length and width; overlapping / hidden ends require review.')
                self.quick_mode.set('Results: Rods / needles'+(' | pending: '+self.mode.get() if self.mode.get()!='Rods / needles' else ''));self.review_status.set('Use Batch review to preview and accept ranges of orange proposals. Only accepted rods enter plots.' if self.mode.get()=='Rods / needles' else 'Mode changed; analyse to replace previous rod results.')
                if self.opt['kind'] not in ('Rod lengths','Rod widths','Rod aspect ratios','Rod orientation','Rod length + width'):self.opt['kind']='Rod length + width';self.pvars['kind'].set('Rod length + width')
                self.rod_plot.set(self.opt['kind']);self.rod_units.set(self.opt['result_unit']);self.pfig.clear();its=compatible_items(self.items,current,self.scope.get());kinds=('Rod lengths','Rod widths') if self.opt['kind']=='Rod length + width' else (self.opt['kind'],)
                for j,k in enumerate(kinds):
                    ax=self.pfig.add_subplot(1,len(kinds),j+1);draw_plot(ax,its,{**self.opt,'kind':k,**({a:'' for a in ('xmin','xmax','ymin','ymax')} if len(kinds)>1 else {})})
                    if j==0:self.pax=ax
                self.pcanvas.draw_idle()
                it=current;auto=self.opt.get('result_unit')=='Automatic';lines=[l for l in it.lines if l['status']=='accepted'];self.summary.configure(state='normal',height=2);self.summary.delete('1.0','end');txt=f'{it.name} — Rods / needles\n{len(lines)} accepted / {len(it.lines)} proposals; {sum(l["status"]=="unverified" for l in it.lines)} awaiting review\n'
                for key in ('length','width','aspect_ratio'):
                    vals=[rod_value(l,key) for l in lines];vals=[v for v in vals if np.isfinite(v)]
                    if vals:txt+=f'Mean {key.replace("_"," ")}: {physical_text(float(np.mean(vals)),it.cal.unit if key!="aspect_ratio" else "",self.opt)} (n={len(vals)})\n'
                if it.cal.unit=='nm' and not it.cal.verified:txt+='Verify physical scale before reporting.\n'
                txt+=f'Automatic acceptances: {sum(l.get("source")=="automatic isolated compact rod" and not l.get("reviewed_by_user") for l in lines)}. Visible projections only; review endpoints and widths.';self.summary.insert('1.0',txt);self.summary.configure(state='disabled');self.table.delete(*self.table.get_children())
                u=self.opt.get('result_unit','Automatic') if it.cal.unit=='nm' else 'px';self.table.heading('ecd',text='Length' if u=='Automatic' else f'Length ({u})');self.table.heading('feret',text='Width' if u=='Automatic' else f'Width ({u})');self.table.heading('shape',text='L/W')
                for j,l in enumerate(it.lines,1):self.table.insert('','end',iid=str(j),values=(j,self.table_dimension(l['length'],it.cal.unit),self.table_dimension(l['width'],it.cal.unit),f'{rod_value(l,"aspect_ratio"):.3g}' if np.isfinite(rod_value(l,'aspect_ratio')) else '—',('Auto accepted' if l['status']=='accepted' and l.get('source')=='automatic isolated compact rod' and not l.get('reviewed_by_user') else l['status'].capitalize())))
                if not self.rod_stats_frame.winfo_manager():self.rod_stats_frame.pack(fill='x',before=self.individual_frame)
                for key,tab in zip(('length','width'),self.rod_stats_text):
                    tab.delete(*tab.get_children());st=statistics([rod_value(l,key) for l in lines]);
                    for label,k in [('Count','n'),('Mean','mean'),('Median','median'),('SD','sd')]:tab.insert('','end',values=(label,str(st['n']) if k=='n' else physical_text(st.get(k,np.nan),it.cal.unit,self.opt)))
                if self.selected:self.highlight_row(self.selected)
                return
            self.rod_tools.pack_forget();self.rod_stats_frame.pack_forget()
            if not self.edge_review_button.winfo_manager():self.edge_review_button.pack(fill='x',before=self.review_status_label,pady=(0,3))
            if not self.review_bar.winfo_manager():self.review_bar.pack(fill='x',before=self.review_status_label)
            if not self.filter_toggle.winfo_manager():self.filter_toggle.pack(anchor='w',**({'before':self.filter_panel} if self.filter_panel.winfo_manager() else {}))
            if self.filters_open.get() and not self.filter_panel.winfo_manager():self.filter_panel.pack(fill='x')
            elif not self.filters_open.get():self.filter_panel.pack_forget()
            if not self.particle_edits.winfo_manager():self.particle_edits.pack(fill='x',before=self.results_pane)
            for k,lab in self.size_labels.items():lab.configure(text=('Minimum' if k=='min_size' else 'Maximum')+(' pore size' if current and is_pore_item(current) else ' particle size'))
            self.size_definition.set(('Visible pore size' if current and is_pore_item(current) else 'Particle size')+' = diameter of a circle with the same projected area.')
            if current:
                applied=(current.applied or {}).get('mode');pending=self.mode.get();self.quick_mode.set('Results: '+(applied or ('Pore surface — not analysed' if is_pore_item(current) else 'Not analysed'))+(' | pending: '+pending if applied and pending!=applied else ''))
                n=len(accepted(current));self.quick_count.set(f'{n} accepted / {len(current.df)} measured {"pore candidates" if is_pore_item(current) else "regions"}. Limits filter results, not outlines.')
                msg='Inspect pore candidates inside cyan surface ROI. Compare magnifications separately.' if is_pore_item(current) else 'Inspect Labels and Overlay before using results.'
                if applied and pending!=applied:msg='Preset changed: displayed results still use '+applied+'. Run analysis.'
                elif current.applied and n>10 and applied not in (*PORE_MODES,'Rods / needles','Porous aggregates'):
                    sizes=accepted(current).ecd
                    if sizes.quantile(.9)>5*max(sizes.median(),1e-9):msg='Possible fragments / merged regions. For dark TEM spheres, use select TEM dark particles and Analyse current image.'
                if tm in TEM_PRIMARY and pending==applied:msg='Review inner contrast / projected spikes. n differs by metric.'
                if applied==MIXED and pending==applied:msg='Yellow dashed = pending review; gray = excluded. Solid colors identify accepted morphologies.'
                self.review_status.set(msg)
            else:self.quick_mode.set('No image selected');self.quick_count.set('Limits filter results; they do not repair segmentation.');self.review_status.set('Inspect final labels before using the histogram.')
            self.pfig.clear();self.pax=self.pfig.add_subplot(111);its=compatible_items(self.items,self.cur,self.scope.get());
            try:
                if tm in TEM_PRIMARY and self.tem_dashboard:
                    self.pfig.clear();fits=[]
                    for j,o in enumerate(tem_plot_options(current,self.opt)):
                        ax=self.pfig.add_subplot(2,2,j+1);fits.extend(draw_plot(ax,its,{**o,'font':min(9,self.opt['font']),'legend':self.opt['legend'] and len({i.sample for i in its})>1}));
                        if j==0:self.pax=ax
                else:fits=draw_plot(self.pax,its,self.opt)
            except Exception as e:fits=[];self.pax.text(.5,.5,str(e),ha='center',va='center',transform=self.pax.transAxes)
            if tm in TEM_PRIMARY:
                self.tem_stats_tree.delete(*self.tem_stats_tree.get_children())
                for k in TEM_PRIMARY[tm]:
                    st=statistics(tem_values(current,k));self.tem_stats_tree.tag_configure(k,foreground=tem_text_color(k,self.opt));self.tem_stats_tree.insert('','end',values=(TEM_SHORT[k],st['n'],*(physical_text(st.get(v,np.nan),current.cal.unit,self.opt) for v in ('mean','median','sd'))),tags=(k,))
                self.tem_stats_tree.configure(height=len(TEM_PRIMARY[tm]))
            self.pcanvas.draw_idle();self.summary.configure(state='normal',height=3 if self.root.winfo_screenheight()<950 else 5);self.summary.delete('1.0','end');self.table.delete(*self.table.get_children());it=self.cur
            if it:
                actual=it;d=accepted(it);s=image_summary(it);st=s.get('ecd',{});txt=f'{it.name} — {(it.applied or {}).get("mode",it.settings.mode)}\n{len(d)} accepted / {len(it.df)} regions; {s.get("border_regions",len(edge_review_ids(it)))} edge-cut ({s.get("accepted_edge_regions",0)} included)\n{it.cal.x:.5g} × {it.cal.y:.5g} {it.cal.unit}/px\n'
                if len(d) and tm!=SPIKED and st.get("n",0):txt+=f"Mean {'visible pore' if is_pore_item(it) else 'particle'} size {physical_text(st['mean'],it.cal.unit,self.opt)} | median {physical_text(st['median'],it.cal.unit,self.opt)}\nD10 / D90 {physical_text(st['D10'],it.cal.unit,self.opt)} / {physical_text(st['D90'],it.cal.unit,self.opt)}\n"
                if morphology_mode(it)==MIXED:
                    txt+='Mixed morphology: review dashed proposals before including them.\n'
                    for label,key in [('Elongated length','mixed_length'),('Elongated width','mixed_width'),('Granular diameter','granular_diameter'),('Faceted projected width','faceted_projected_width'),('Aggregate diameter','aggregate_diameter')]:
                        ms=s['morphology_statistics'][key]
                        if ms['n']:txt+=f'{label}: {physical_text(ms["mean"],it.cal.unit,self.opt)} (n={ms["n"]})\n'
                if tm==SPIKED:
                    for label,key in [('Overall envelope','overall_diameter'),('Main body','body_diameter')]:
                        st2=statistics(d[key]);txt+=f'{label}: {physical_text(st2.get("mean",np.nan),it.cal.unit,self.opt)} (n={st2["n"]})\n'
                    for label,key in [('Spike height','spike_height'),('Spike width','spike_width')]:
                        st2=statistics([v for _,_,v in spike_values(it,key)]);txt+=f'{label}: {physical_text(st2.get("mean",np.nan),it.cal.unit,self.opt)} (n={st2["n"]})\n'
                    txt+='Whole-envelope estimates require at least 65% usable boundary. Review projected protrusions.\n'
                if (it.applied or {}).get('mode')=='TEM ring / core-rim' and len(d) and d.inner_contrast_diameter.notna().any():
                    n=int(d.inner_contrast_diameter.notna().sum());txt+=f'Inner contrast: {n} proposals; mean diameter {physical_text(d.inner_contrast_diameter.mean(),it.cal.unit,self.opt)}\nApparent rim: {physical_text(d.apparent_rim_thickness.mean(),it.cal.unit,self.opt)} (mean)\n'
                if it.mask is not None:txt+=f"{'Candidate pore area / selected surface' if is_pore_item(it) else 'Foreground mask area'} {s['projected_mask_fraction_percent']:.2f}%\n"
                if is_pore_item(it):txt+=f"Accepted pore area / selected surface {s['accepted_area_fraction_percent']:.2f}%\n"
                if it.applied and (it.applied.get('background_reject') or it.applied.get('teach_marks')):txt+=f"Background rejection: {it.applied.get('background_reject',0):.0f}% | Teaching marks: {len(it.applied.get('teach_marks',[]))}\n"
                if it.lines:txt+=f"Visible lines: {s.get('rod_accepted',sum(l['status']=='accepted' for l in it.lines))} accepted, {s.get('rod_candidates',sum(l['status']=='unverified' for l in it.lines))} unverified\n"
                if fits:txt+='Fit: '+', '.join(f"{f['model']} AIC={f['AIC']:.3g}, KS={f['KS_distance']:.3g}" for f in fits)+'\n'
                txt+='\n'.join('• '+w for w in s['warnings']);self.summary.insert('1.0',txt);keep=set(d.id) if 'id' in d else set()
                ring=(it.applied or {}).get('mode')=='TEM ring / core-rim';spiked=(it.applied or {}).get('mode')==SPIKED;u=self.opt.get('result_unit','Automatic') if it.cal.unit=='nm' else 'px';suffix='' if u=='Automatic' else f' ({u})';self.table.heading('ecd',text=('Pore size' if is_pore_item(it) else 'Envelope' if spiked else 'Particle size')+suffix);self.table.heading('feret',text=('Inner' if ring else 'Body' if spiked else 'Feret')+suffix);self.table.heading('shape',text='Rim'+suffix if ring else 'Spikes' if spiked else 'Shape')
                for r in it.df.itertuples():
                    third=self.table_dimension(np.nan if ring and r.id in it.inner_excluded else r.inner_contrast_diameter if ring else r.body_diameter if spiked else r.feret_max,it.cal.unit);fourth=self.table_dimension(np.nan if r.id in it.inner_excluded else r.apparent_rim_thickness,it.cal.unit) if ring else (str(max(0,int(r.spike_count)-sum(pid==r.id for pid,j in it.spike_excluded))) if np.isfinite(r.spike_count) else '—') if spiked else r.shape
                    self.table.insert('','end',iid=str(r.id),values=(r.id,self.table_dimension(r.overall_diameter if spiked else r.ecd,it.cal.unit),third,fourth,'Partial included' if r.id in keep and r.touches_edge else 'Manual' if r.id in keep and r.manual else 'Accepted' if r.id in keep else 'Pending review' if r.id in it.pending_review else 'Size filtered' if getattr(r,'size_rejected',False) else 'Edge-cut' if r.touches_edge else 'Excluded'))
            if self.selected and self.table.exists(str(self.selected)):self.highlight_row(self.selected)
            self.summary.configure(state='disabled')
        def redraw(self):self.redraw_image();self.redraw_results()
        def detach_plot(self):
            win=tk.Toplevel(self.root);win.title('Editable plot preview');win.geometry('850x650');f=Figure(figsize=(self.opt['width'],self.opt['height']),layout='constrained');its=compatible_items(self.items,self.cur,self.scope.get());options=tem_plot_options(self.cur,self.opt) if self.cur and (self.cur.applied or {}).get('mode') in TEM_PRIMARY and self.tem_dashboard else [{**self.opt,'kind':k} for k in (('Rod lengths','Rod widths') if rod_mode(self.cur) and self.opt['kind']=='Rod length + width' else (self.opt['kind'],))];[draw_plot(f.add_subplot(2 if len(options)>2 else 1,2 if len(options)>1 else 1,j+1),its,o) for j,o in enumerate(options)];c=FigureCanvasTkAgg(f,master=win);c.get_tk_widget().pack(fill='both',expand=True);nav=NavigationToolbar2Tk(c,win);nav.update();style_toolbar(nav);set_app_icon(win);c.draw()
        def save_proj(self):
            if self.busy or not self.items:return
            p=filedialog.asksaveasfilename(defaultextension='.semproj',filetypes=[('Microscopy project','*.semproj')]);
            if p:
                try:
                    if self.mode.get()!=VISIBLE_PORES or is_pore_item(self.cur):self.cur.settings=self.parse_settings()
                    self.commit_group();save_project(p,self.items,self.opt);self.status.set('Saved '+p)
                except Exception as e:self.error(e)
        def open_proj(self):
            if self.busy:return
            p=filedialog.askopenfilename(filetypes=[('Microscopy project','*.semproj'),('All files','*.*')]);
            if p:self.load_project_file(p)
        def load_project_file(self,p):
            try:
                self.items,self.opt=load_project(p)
                for k,v in self.pvars.items():v.set('Particle size' if k=='metric' and self.opt[k]=='ecd' else self.opt[k])
                if self.items:self.set_current(self.items[0])
            except Exception as e:self.error(e)
        def export(self):
            if self.busy or not self.items:return
            folder=filedialog.askdirectory(title='Choose results folder');
            if not folder:return
            try:
                self.commit_group();p=Path(folder)/('Microscopy_results_'+time.strftime('%Y%m%d_%H%M%S'));export_results(p,[it for it in self.items if it.include],self.opt);self.status.set('Exported '+str(p)+' (applied segmentation settings)')
            except Exception as e:self.error(e)
        @releases_origin
        def origin(self):
            if self.busy or not self.items:return
            try:
                its=self.export_selection();parts=[];pore_sources={}
                rods=[it for it in its if rod_mode(it)];others=[it for it in its if not rod_mode(it)]
                groups={}
                for it in others:
                    if it.applied is None:continue
                    for o in export_plot_options(it,self.opt,self.opt.get('export_all_metrics',False)):
                        groups.setdefault(((it.applied or {}).get('mode'),o['metric']),([],o))[0].append(it)
                for members,o in groups.values():
                    try:
                        part=histogram_export_table(members,o);parts.append(part)
                        for _,r in part[part['mode'].isin(PORE_MODES)].drop_duplicates(['sample','unit','mode','metric','image','analysis_id']).iterrows():
                            pore_sources[tuple(r[k] for k in ('sample','unit','mode','metric','image','analysis_id'))]=members[int(r.analysis_id)-1]
                    except ValueError:pass
                for k in ('Rod lengths','Rod widths'):
                    if rods:
                        try:parts.append(histogram_export_table(rods,{**self.opt,'kind':k}))
                        except ValueError:pass
                if not parts:raise ValueError('No accepted histogram measurements.')
                data=pd.concat(parts,ignore_index=True)
                import originpro as op
                origin_begin(op)
                w=op.new_book('w',lname='Microscopy histograms');w[0].name='Histogram';w[0].from_df(data);append_pore_origin_tables(w[0],data)
                for i,((sample,unit,mode,metric,image,analysis_id),d) in enumerate(data.groupby(['sample','unit','mode','metric','image','analysis_id'],sort=False),1):
                    ws=w.add_sheet(f'H{i:03d}');ws.from_df(d.reset_index(drop=True));ws.lname=str(sample)+' | '+str(metric)+' | '+str(unit)+((' | '+image) if image else '');origin_histogram_graph(op,ws,d.reset_index(drop=True),self.opt);append_pore_origin_tables(ws,d.reset_index(drop=True),pore_sources.get((sample,unit,mode,metric,image,analysis_id)))
                summary=[]
                for it in its:
                    for label,n,mean,sd,median in slide_summary_rows(it,self.opt):summary.append(dict(image=it.name,sample=it.sample,measurement=label,n=n,mean=mean,sd=sd,median=median))
                w.add_sheet('Summary').from_df(pd.DataFrame(summary))
                rodrows=[dict(image=it.name,sample=it.sample,rod_id=j+1,unit=it.cal.unit,length=l['length'],width=l['width'],aspect_ratio=rod_value(l,'aspect_ratio')) for it in rods for j,l in enumerate(it.lines) if l['status']=='accepted']
                if rodrows:w.add_sheet('Rod dimensions').from_df(pd.DataFrame(rodrows))
                raw=[accepted(it).assign(image=it.name,sample=it.sample,mode=morphology_mode(it) or it.settings.mode) for it in others if len(accepted(it))]
                network=network_summary_frame(others)
                if len(network):w.add_sheet('Network summary').from_df(network);w.add_sheet('Closed voids').from_df(network_void_frame(others))
                if raw:w.add_sheet('Accepted regions').from_df(pd.concat(raw,ignore_index=True))
                spikes=[]
                for it in others:
                    if (it.applied or {}).get('mode')==SPIKED:
                        for row in accepted(it).itertuples():
                            g=spike_geometry(it,row)
                            if g:spikes.extend(dict(image=it.name,sample=it.sample,particle_id=row.id,spike_id=j+1,unit=it.cal.unit,height=r['height'],width=r['width']) for j,r in enumerate(g[1]) if (int(row.id),j+1) not in it.spike_excluded)
                if spikes:w.add_sheet('Spikes').from_df(pd.DataFrame(spikes))
                op.set_show(True);self.status.set('Origin histogram worksheets and native graphs created. Automatic detach requested; save in OriginPro.')
            except Exception as e:self.error('OriginPro export requires installed Windows OriginPro and originpro package. CSV export is available separately. '+str(e))
        @releases_origin
        def origin_measurements(self):
            if self.busy or not self.items:return
            try:
                its=self.export_selection();import originpro as op
                origin_begin(op)
                w=op.new_book('w',lname='Microscopy measurements');frames=[it.df.assign(image=it.name,sample=it.sample,mode=(it.applied or {}).get('mode',it.settings.mode),accepted=it.df.id.isin(accepted(it).id)) for it in its if len(it.df) and not rod_mode(it)]
                if frames:w[0].from_df(pd.concat(frames,ignore_index=True));w[0].name='Regions'
                rodrows=[dict(image=it.name,sample=it.sample,unit=it.cal.unit,aspect_ratio=rod_value(l,'aspect_ratio'),**l) for it in its if rod_mode(it) for l in it.lines]
                if rodrows:w.add_sheet('Rod segments').from_df(pd.DataFrame(rodrows))
                rows=[]
                for it in its:
                    d=accepted(it);mode=morphology_mode(it)
                    for k in (('length','width','aspect_ratio') if rod_mode(it) else MORPH_METRICS.get(mode,('ecd',))):
                        vals=[rod_value(l,k) for l in it.lines if l['status']=='accepted'] if rod_mode(it) else d[k] if k in d else []
                        rows.append(dict(image=it.name,sample=it.sample,mode=mode or it.settings.mode,unit=it.cal.unit+'²' if k=='area' else it.cal.unit if k in (*LENGTH_COLUMNS,'length','width') else '°' if k=='orientation_deg' else 'dimensionless',metric=k,**statistics(vals)))
                w.add_sheet('Summary').from_df(pd.DataFrame(rows));network=network_summary_frame(its)
                if len(network):w.add_sheet('Network summary').from_df(network);w.add_sheet('Closed voids').from_df(network_void_frame(its))
                op.set_show(True);self.status.set('Origin workbook created. Automatic detach requested after export; save in OriginPro.')
            except Exception as e:self.error('OriginPro export requires installed Windows OriginPro and originpro package. '+str(e))
        def help(self):
            messagebox.showinfo('Workflow','1. Import images. Each has independent metadata calibration. Check Full original crop.\n2. Pick a preset, tune threshold, mask and marker settings, then Analyse.\n3. Inspect Original / Processed / Mask / Markers / Overlay. Correct boundaries manually.\n4. For rods, verify automatically accepted isolated segments and review orange rectangles. Use Detection settings / Find missed rods and Batch review. Rectangles approximate visible rod envelopes; hidden ends are unknown. For particles and pores, Review edge / excluded allows reversible inclusion of selected regions; partial regions bias size estimates. For pores, draw a surface ROI first.\n5. Use Plot settings and sample groups. Save project and export.\n\nParticle size is the equivalent circle diameter: the diameter of a circle with the same projected area. Feret is the maximum caliper dimension. Measurements are 2D projections. Conventional SEM grayscale is not a height map. No true overlap reconstruction or automatic phase identification.',parent=self.root)
        def back(self):
            global return_to_launcher
            if self.busy:
                self.status.set('Cancel the analysis and wait for it to finish before returning.')
                return
            if self.items and not back_smoke and not messagebox.askyesno('Return to main','Return to AiSight? Save your project first if you need to keep the current analysis.',parent=self.root):return
            return_to_launcher=True
            self.close()
        def close(self):
            if self.busy:self.cancel.set()
            if self.pending:
                self.root.after_cancel(self.pending);self.pending=None
            self.root.destroy()
        def smoke_v92(self):
            import sem_vision as v
            from PIL import ImageGrab
            from unittest.mock import patch
            try:
                im=np.full((256,256),.1,np.float32);im[30:70,20:140]=.8;im[100:150,60:110]=.75
                it=Item('synthetic Vision sample',im,Calibration(2,2,'nm','test',True),256,sample='Vision test');self.items.append(it);self.set_current(it)
                win=self.ai_settings84();self.root.update_idletasks();win.update();assert win.title()=='AiSight Vision — offline microscopy'
                controls=win._vision_controls;assert controls['method'].get()==v.METHODS[0]
                # Screenshot of the genuine new native Tk dialog, when explicitly requested by the test.
                import os
                dest=os.environ.get('AISIGHT_VISION_SCREENSHOT')
                if dest:
                    win.lift();win.update();x,y=win.winfo_rootx(),win.winfo_rooty()
                    ImageGrab.grab(bbox=(x,y,x+win.winfo_width(),y+win.winfo_height())).save(dest)
                controls['quality'].set('Fast')
                if smoke=='v94':
                    controls['guidance'].insert('1.0','Cubic particles, 80–250 nm. Prefer whole crystals.');controls['interpret']()
                controls['start']()
                t0=time.monotonic()
                def check():
                    if self.busy:
                        if time.monotonic()-t0>40:raise RuntimeError('Vision GUI test timed out')
                        self.root.after(100,check);return
                    try:
                        assert self.workflow.get()=='Review' and self.cur is not it
                        assert self.cur.cal.x==2 and len(self.cur.df)==2 and len(accepted(self.cur))==0
                        assert any(isinstance(w,tk.Toplevel) and w.title()=='AiSight Vision — review report' for w in self.root.winfo_children())
                        review_particles(self.cur,[int(self.cur.df.id.iloc[0])],True);self.after_edit();assert len(accepted(self.cur))==1
                        assert undo_edit(self.cur) and len(accepted(self.cur))==0
                        if smoke=='v96':
                            from unittest.mock import patch
                            report=next(w for w in self.root.winfo_children() if isinstance(w,tk.Toplevel) and w.title()=='AiSight Vision — review report');report.destroy()
                            self.root.update_idletasks();assert self.batch_accept.winfo_ismapped() and self.batch_open.winfo_ismapped() and len(self.cur.pending_review)==2
                            first=min(self.cur.pending_review);assert self.batch_apply_pending(False,[first]);assert len(self.cur.pending_review)==1
                            with patch('tkinter.messagebox.askyesno',return_value=True):self.batch_accept.invoke()
                            assert len(accepted(self.cur))==1 and first in self.cur.excluded and not self.cur.pending_review
                            self.batch_undo.invoke();assert len(accepted(self.cur))==0 and len(self.cur.pending_review)==1
                            self.batch_open.invoke();self.root.update_idletasks();assert any(isinstance(w,tk.Toplevel) and w.title()=='Batch particle review' for w in self.root.winfo_children())
                            print('V96 GUI PASS: report closed, visible batch buttons, reject protected, accept and undo, batch dialog opened',flush=True)
                        if smoke in ('v93','v94'):
                            from types import SimpleNamespace
                            old=self.cur.labels.copy();pid=int(self.cur.df.id.iloc[0]);y,x=np.argwhere(old==pid)[len(np.argwhere(old==pid))//2];self.brushsize.set('2');self.set_tool('Remove particles brush','Overlay');self.root.update_idletasks()
                            e=SimpleNamespace(inaxes=self.ax,xdata=float(x),ydata=float(y),button=1,x=0,y=0)
                            self.press(e);self.motion(e);self.release(e)
                            assert not np.any(self.cur.labels==pid) and len(self.cur.df)==1
                            self.undo();assert np.array_equal(old,self.cur.labels) and len(self.cur.df)==2
                            print('V93 GUI PASS: actual brush press/motion/release removed whole unreviewed particle; undo restored it.',flush=True)
                        if smoke=='v94':
                            from unittest.mock import patch
                            r=next(w for w in self.root.winfo_children() if isinstance(w,tk.Toplevel) and w.title()=='AiSight Vision — review report');first=self.cur;first_labels=first.labels.copy()
                            assert first.vision_guidance.startswith('Cubic')
                            r._vision_review['retry']();w=self._vision_window;assert w._vision_controls['guidance'].get('1.0','end-1c').startswith('Cubic');w._vision_controls['feedback']['Particle boundaries are inaccurate'].set(True);w._vision_controls['start']()
                            def verify_retry():
                                if self.busy:
                                    self.root.after(100,verify_retry);return
                                try:
                                    assert self.cur is not first and np.array_equal(first.labels,first_labels)
                                    r=next(w for w in self.root.winfo_children() if isinstance(w,tk.Toplevel) and w.title()=='AiSight Vision — review report');assert r._vision_review['previous'] is not None
                                    assert 'Particle boundaries are inaccurate' in r._vision_review['report']['guidance']['feedback']
                                    with patch('sem_vision_ui.messagebox.askyesno',return_value=True):r._vision_review['accept']()
                                    assert self.workflow.get()=='Results' and len(accepted(self.cur))>0 and len(accepted(first))==0
                                    assert undo_edit(self.cur) and len(accepted(self.cur))==0
                                    print('V94 GUI PASS: guidance, retry feedback, prior result preservation, direct acceptance and undo',flush=True)
                                except Exception:traceback.print_exc();self.root.destroy();raise SystemExit(1)
                                self.root.destroy()
                            self.root.after(150,verify_retry);return
                        print('V92 GUI PASS: native dialog, real local detection, review report, calibration, acceptance and undo',flush=True)
                    except Exception:traceback.print_exc();self.root.destroy();raise SystemExit(1)
                    self.root.destroy()
                self.root.after(100,check)
            except Exception:traceback.print_exc();self.root.destroy();raise SystemExit(1)
        def smoke_v85(self):
            from unittest.mock import patch
            import sem_local_ai as ai
            try:
                im=np.zeros((768,1024),np.float32);it=Item('synthetic image',im,Calibration(2,2,'nm','test',True),768,sample='AI test');self.items.append(it);self.set_current(it)
                for stage in ('Setup','Detect','Review','Results','Detect'):
                    self.workflow.set(stage);self.change_workflow85();self.root.update_idletasks()
                    assert bool(self.regionbar85.winfo_manager())==(stage=='Review')
                    assert bool(self.result_shortcuts85.winfo_manager())==(stage=='Results')
                assert not self.book.winfo_manager()
                self.focus_image85.set(True);self.toggle_image_focus85();self.root.update_idletasks();self.focus_image85.set(False);self.toggle_image_focus85();self.root.update_idletasks()
                with patch.object(ai,'models',return_value=['vision-test']),patch.object(ai,'available_ram',return_value=16):
                    self.legacy_ai_settings84();self.root.update_idletasks()
                    wins=[w for w in self.root.winfo_children() if isinstance(w,tk.Toplevel) and w.title()=='AI particle detection'];assert len(wins)==1
                    win=wins[0]
                    def go():
                        try:
                            win.destroy();self._ai84_settings=('Ollama vision polygons','Eco','','','vision-test');self._ai85_scope='Entire image'
                            def fake(tile,*args):
                                mask=np.zeros(tile.shape,bool);mask[20:30,20:30]=True;return [mask]
                            self._mock85=[patch.object(messagebox,'showinfo',return_value=None),patch.object(ai,'verify_model',return_value={}),patch.object(ai,'available_ram',return_value=16),patch.object(ai,'ollama_tile',side_effect=fake)]
                            for m in self._mock85:m.start()
                            self.ai_run84();self.root.after(100,check)
                        except Exception:traceback.print_exc();self.root.destroy();raise SystemExit(1)
                    def check():
                        if self.busy:self.root.after(100,check);return
                        try:
                            assert self.workflow.get()=='Review' and len(it.df)>1 and len(accepted(it))==0
                            assert it.cal.x==2 and len(it.excluded)==len(it.df)
                            toggle_particle(it,int(it.df.id.iloc[0]));assert len(accepted(it))==1
                            assert np.isclose(accepted(it).area.iloc[0],400)
                            assert undo_edit(it) and len(accepted(it))==0
                            print('V85 GUI PASS: stages, settings dialog, simulated entire image inference, pending review, calibrated area and undo',flush=True)
                        except Exception:traceback.print_exc();raise SystemExit(1)
                        finally:
                            for m in self._mock85:m.stop()
                            self.root.destroy()
                    self.root.after(400,go)
            except Exception:traceback.print_exc();self.root.destroy();raise SystemExit(1)
        def smoke_v81(self):
            from unittest.mock import patch
            from types import SimpleNamespace
            import os
            def fail():
                traceback.print_exc();self.root.destroy();raise SystemExit(1)
            try:
                im=np.zeros((180,240),np.float32);im[25:43,25:130]=1;im[80:100,70:180]=1
                it=Item('known platelets',im,Calibration(2,2,'nm','synthetic',True),180,sample='Morph test');self.items.append(it);self.set_current(it)
                root_children=set(self.root.winfo_children());cal=asdict(it.cal);viewer=self.canvas;table=self.table;plot=self.pcanvas
                self.mode.set(PLATELET);self.choose_preset();assert self.mode.get()==PLATELET and self.morph_quick.winfo_manager() and self.plate_controls.winfo_manager();assert not getattr(self.root,'_morph_host',None)
                self.svars['smooth'].set('0');self.svars['threshold'].set('Manual');self.svars['manual_threshold'].set('.5');self.analyse_mode()
                def platelet_check():
                    if self.busy:self.root.after(100,platelet_check);return
                    try:
                        assert it.applied['mode']==PLATELET and len(accepted(it))==2 and asdict(it.cal)==cal
                        assert self.canvas is viewer and self.table is table and self.pcanvas is plot and self.morph_result_controls.winfo_manager()
                        assert len(self.table.get_children())==2 and 'Length' in self.table.heading('ecd')['text'] and self.view.get()=='Overlay'
                        self.morph_metric.set(MORPH_LABELS['platelet_width']);self.change_morph_metric();assert self.opt['metric']=='platelet_width' and 'width' in self.pax.get_xlabel().lower()
                        self.table.selection_set('1');self.table_select(None);assert self.selected==1
                        self.set_tool('Exclude / restore','Overlay');row=it.df.loc[it.df.id==1].iloc[0];self.press(SimpleNamespace(inaxes=self.ax,xdata=row.x_px,ydata=row.y_px,button=1));assert len(accepted(it))==1;self.undo();assert len(accepted(it))==2
                        if os.getenv('AISIGHT_V81_PLATE_SCREENSHOT'):
                            from PIL import ImageGrab
                            self.root.update();ImageGrab.grab().save(os.environ['AISIGHT_V81_PLATE_SCREENSHOT'])
                        # A second image can hold a completely independent mode and calibration.
                        a=np.zeros((160,160),np.float32);a[20:140,75:85]=1;a[75:85,20:140]=1
                        net=Item('known network',a,Calibration(3,3,'nm','synthetic',True),160,sample='Network');self.items.append(net);self.set_current(net)
                        self.mode.set(FIBRILLAR);self.choose_preset();assert self.network_controls.winfo_manager() and not self.plate_controls.winfo_manager()
                        self.svars['smooth'].set('0');self.svars['threshold'].set('Manual');self.svars['manual_threshold'].set('.5');self.analyse_mode()
                        def network_check():
                            if self.busy:self.root.after(100,network_check);return
                            try:
                                assert net.applied['mode']==FIBRILLAR and net.cache['network_summary']['junction_count']==1 and len(accepted(net))>=4
                                assert self.canvas is viewer and self.table is table and self.pcanvas is plot and self.network_controls.winfo_manager()
                                assert 'Tortuosity' in self.table.heading('shape')['text'] and not self.particle_edits.winfo_manager()
                                self.morph_metric.set(MORPH_LABELS['fibril_width']);self.change_morph_metric();assert self.opt['metric']=='fibril_width' and 'width' in self.pax.get_xlabel().lower()
                                if os.getenv('AISIGHT_V81_NETWORK_SCREENSHOT'):
                                    from PIL import ImageGrab
                                    self.root.update();ImageGrab.grab().save(os.environ['AISIGHT_V81_NETWORK_SCREENSHOT'])
                                self.set_current(it);assert self.mode.get()==PLATELET and len(accepted(it))==2 and asdict(it.cal)==cal
                                self.set_current(net);assert self.mode.get()==FIBRILLAR and self.canvas is viewer
                                # EDX is the existing same-root workspace; switching back preserves analysis.
                                import sem_edx_studio
                                host=sem_edx_studio.open_studio(self.root);self.root.update_idletasks();assert host.winfo_manager() and len(host._edx_studio.settings_book.tabs())==3
                                self.root._edx_back();self.root.update_idletasks();assert self.cur is net and self.canvas is viewer and not host.winfo_manager()
                                self.mode.set('Faceted crystals');self.choose_preset();assert not self.morph_quick.winfo_manager() and self.mode.get()=='Faceted crystals'
                                print('V81 GUI PASS: actual native mode selection and worker; shared viewer, table, plot and calibration; metric selection; exclusions/undo; independent sample modes; EDX return',flush=True);self.root.destroy()
                            except BaseException:fail()
                        self.root.after(100,network_check)
                    except BaseException:fail()
                self.root.after(100,platelet_check)
            except BaseException:fail()
        def smoke_v66(self):
            import os
            try:
                it=self.cur;assert it is not None
                self.mode.set(NANO);self.choose_preset();win=self.nano_setup();self.root.update_idletasks();assert win.winfo_exists()
                values,click,preview,apply=win._nano_test;preview();apply();assert it.labels is None
                self.analyse_mode()
                def check():
                    try:
                        if self.busy:self.root.after(120,check);return
                        assert it.applied['mode']==NANO and len(accepted(it))>100 and self.nano_actions.winfo_manager()
                        if os.getenv('AISIGHT_V66_SCREENSHOT'):
                            from PIL import ImageGrab
                            self.root.update();ImageGrab.grab().save(os.environ['AISIGHT_V66_SCREENSHOT'])
                        old=it.labels.copy();self.nano_agglomerates()
                        def finish():
                            if self.busy:self.root.after(120,finish);return
                            assert self.cur.applied['mode']==NANO_AGG and np.array_equal(it.labels,old)
                            print('V66 GUI PASS: preview, nanoparticle analysis, separate agglomerate entry, source retained',flush=True);self.root.destroy()
                        self.root.after(120,finish)
                    except Exception:traceback.print_exc();self.root.destroy();raise SystemExit(1)
                self.root.after(120,check)
            except Exception:traceback.print_exc();self.root.destroy();raise SystemExit(1)
        def smoke_v65(self):
            from unittest.mock import patch
            import os
            try:
                it=self.cur;assert it is not None
                bar=printed_jpg_bar(it.raw);assert bar
                x,y,u,v=bar;it.cal=Calibration(1000/(u-x),1000/(u-x),'nm','Test printed scale',False,bar)
                h,w=it.img.shape;it.roi=np.ones(it.img.shape,bool);it.roi[max(0,int(y-h*.09)):,:min(w,int(u+w*.09))]=False
                self.mode.set(RING);self.choose_preset();win=self.ring_setup();self.root.update_idletasks();assert win.winfo_exists()
                values,click,preview,apply=win._ring_test;values['ring_diameter_px'].set('0');preview();apply();assert it.labels is None
                with patch.object(messagebox,'askyesno',return_value=True):self.analyse_mode()
                def check():
                    try:
                        if self.busy:self.root.after(120,check);return
                        assert it.applied['ring_detector_used'] and len(accepted(it))>=100
                        assert self.ring_actions.winfo_manager() and self.ring_setup_action.winfo_manager() and self.core_action.winfo_manager()
                        assert len(self.pfig.axes)==3 and len(self.tem_stats_tree.get_children())==3
                        old=it.labels.copy();self.selected=int(accepted(it).id.iloc[0]);self.ring_reference();assert float(self.svars['ring_diameter_px'].get())>0
                        self.inner_only();assert np.array_equal(old,it.labels)
                        if os.getenv('AISIGHT_V65_SCREENSHOT'):
                            from PIL import ImageGrab
                            self.root.update();ImageGrab.grab().save(os.environ['AISIGHT_V65_SCREENSHOT'])
                        print('V65 GUI PASS: real crowded ring analysis, preview dialog, reference selection, three histograms, outer label preservation',flush=True);self.root.destroy()
                    except Exception:traceback.print_exc();self.root.destroy();raise SystemExit(1)
                self.root.after(120,check)
            except Exception:traceback.print_exc();self.root.destroy();raise SystemExit(1)
        def smoke_v63(self):
            from unittest.mock import patch
            from tempfile import TemporaryDirectory
            from pathlib import Path
            import os
            # Real supplied spiked image, entered via the public mode selector.
            it=self.cur;assert it is not None
            bar=printed_jpg_bar(it.raw);assert bar
            x,y,u,v=bar;it.cal=Calibration(200/(u-x),200/(u-x),'nm','Test printed scale',False,bar)
            self.mode.set(SPIKED);self.choose_preset()
            with patch.object(messagebox,'askyesno',return_value=True):self.analyse_mode()
            def check():
                if self.busy:self.root.after(100,check);return
                assert (it.applied or {}).get('mode')==SPIKED
                n=len(spike_values(it,'spike_height'));assert n>0
                assert self.tem_metric_frame.winfo_manager();assert self.tem_dashboard and len(self.pfig.axes)==4;assert len(self.tem_stats_tree.get_children())==4
                wstats=self.tem_statistics_dialog();assert wstats;wstats.destroy();self.toggle_tem_details();assert self.individual_frame.winfo_manager();self.toggle_tem_details();assert self.tem_stats_frame.winfo_manager()
                self.tem_metric.set('Spike height');self.change_tem_metric();assert self.opt['metric']=='spike_height' and len(self.pfig.axes)==1;self.tem_metric.set(TEM_ALL);self.change_tem_metric();assert len(self.pfig.axes)==4
                w=self.tem_feature_review();tr,change,revert,records,radial=w._feature_test;self.root.update_idletasks();assert len(records)==n
                tr.selection_set(tr.get_children()[0]);change(False);assert len(spike_values(it,'spike_height'))==n-1;revert();assert len(spike_values(it,'spike_height'))==n;w.destroy()
                if os.getenv('AISIGHT_V63_SPIKE_SCREENSHOT'):
                    from PIL import ImageGrab
                    self.root.update();ImageGrab.grab().save(os.environ['AISIGHT_V63_SPIKE_SCREENSHOT'])
                # Dense synthetic ring labels: exercise the UI conversion and independent review.
                yy,xx=np.indices((320,320));a=np.ones((320,320),np.float32)*.8;labels=np.zeros(a.shape,np.int32)
                for j,(cy,cx) in enumerate([(80,80),(80,180),(180,80),(180,180)],1):
                    rr=np.hypot(xx-cx,yy-cy);a[rr<49]=.17;a[rr<22]=.52;labels[rr<49]=j
                q=preset('TEM dark particles');q.min_area=10;q.min_solidity=.8;ring=Item('synthetic crowded ring',a,Calibration(2,2,'nm','synthetic',True),320,q,sample='Crowded ring');ring.labels=labels;ring.mask=labels>0;ring.applied=asdict(q);measure_item(ring);self.items.append(ring);self.set_current(ring);ring.excluded.add(4);old=ring.labels.copy();self.inner_only();assert np.array_equal(ring.labels,old) and ring.excluded=={4};assert len(accepted(ring))==3 and accepted(ring).inner_contrast_diameter.notna().sum()==3;assert self.tem_dashboard and len(self.pfig.axes)==3;assert len(self.tem_stats_tree.get_children())==3
                w=self.tem_feature_review();tr,change,revert,records,radial=w._feature_test;assert len(records)==3;tr.selection_set(tr.get_children()[0]);change(False);assert len(accepted(ring))==3 and accepted(ring).inner_contrast_diameter.notna().sum()==2;revert();assert accepted(ring).inner_contrast_diameter.notna().sum()==3;w.destroy()
                if os.getenv('AISIGHT_V64_RING_SCREENSHOT'):
                    from PIL import ImageGrab
                    self.root.update();ImageGrab.grab().save(os.environ['AISIGHT_V64_RING_SCREENSHOT'])
                print('V64 GUI TEST PASS: real spike analysis, metric selection, feature review exclusion/undo, core-label reuse and independent inner review',flush=True);self.root.destroy()
            def safe_check():
                try:check()
                except Exception:traceback.print_exc();self.root.destroy();raise SystemExit(1)
            self.root.after(100,safe_check)
        def smoke_style(self):
            st=ttk.Style(self.root)
            assert str(st.lookup('TButton','relief'))=='raised' and str(st.lookup('TButton','relief',['pressed']))=='sunken'
            assert self.ppt_button.cget('style')=='MicroscopyPowerpoint.TButton'
            assert self.action_icons and self.origin_button.cget('image')
            self.view.set('Mask');assert self.view_buttons['Mask'].cget('style')=='MicroscopyActiveView.TButton'
            self.view.set('Overlay');assert self.view_buttons['Overlay'].cget('style')=='MicroscopyActiveView.TButton'
            for name in ('Compact','Large','Standard'):
                self.ui_size.set(name);self.resize_ui();self.root.update_idletasks()
                assert tkfont.Font(root=self.root,font=st.lookup('TButton','font')).actual()['size']=={'Compact':10,'Large':12,'Standard':11}[name]
            self.advanced_open.set(False);self.toggle_advanced();assert not self.book.winfo_manager()
            self.advanced_open.set(True);self.toggle_advanced();assert self.book.winfo_manager()=='pack'
            self.focus_settings();assert not self.manager_card.winfo_manager() and self.book.winfo_manager()=='pack' and self.focus_run_button.winfo_manager()=='pack'
            self.focus_settings();assert self.manager_card.winfo_manager()=='pack'
            self.sample_options.set(True);self.toggle_sample_options();assert self.sample_options_frame.winfo_manager()=='pack'
            self.sample_options.set(False);self.toggle_sample_options();assert not self.sample_options_frame.winfo_manager()
            self.open_settings_page(self.detect);self.root.update_idletasks();assert self.book.select()==str(self.detect._settings_page)
            self.jump_settings_section(self.detect,'TEM core / rim');assert self.detect._settings_canvas.yview()[0]>0
            self.open_settings_page(self.calpage);assert self.book.select()==str(self.calpage._settings_page)
            self.open_settings_page(self.quickpage);assert self.filters_open.get() and self.filter_panel.winfo_manager()=='pack'
            self.filters_open.set(False);self.redraw_results();self.open_settings_page(self.detect);self.detect._settings_canvas.yview_moveto(0)
            if self.cur:
                self.start_roi_tool('ROI polygon');assert self.tool.get()=='ROI polygon' and self.view.get()=='Original'
                self.start_roi_tool('Exclude ROI polygon');assert self.tool.get()=='Exclude ROI polygon'
                self.start_roi_tool('ROI polygon');self.points=[(10,10),(100,10),(100,100),(10,100)];self.finish_polygon();assert self.cur.roi is not None and self.cur.roi[50,50] and not self.cur.roi[0,0]
                self.clear_roi();assert self.cur.roi is None
                self.set_tool('Select','Overlay')
                self.cur.settings=preset('TEM dark particles');run_analysis(self.cur);self.set_current(self.cur);self.redraw();self.root.update_idletasks()
                assert not self.origin_button.instate(['disabled']);assert self.edge_review_button.instate(['!disabled'])
                win=self.edge_review_dialog();self.root.update_idletasks();assert win.winfo_exists();win.destroy()
            else:assert self.origin_button.instate(['disabled'])
            print('STYLE GUI TEST PASS: raised/pressed buttons, icons, active views, font scaling, advanced collapse, control states, sample drawer, settings navigation, section jump, ROI polygon creation and review window',flush=True)
            # optional screenshot path used only in the development test
            import os
            path=os.getenv('AISIGHT_STYLE_SCREENSHOT')
            if path:
                from PIL import ImageGrab;self.root.update();ImageGrab.grab().save(path)
                expanded=os.getenv('AISIGHT_EXPANDED_SCREENSHOT')
                if expanded:
                    self.focus_settings();self.open_settings_page(self.calpage);self.root.update();ImageGrab.grab().save(expanded)
            self.root.after(250,self.root.destroy)
        def smoke_export(self):
            """Test GUI exports with actual images and a simulated Origin COM lifecycle."""
            from unittest.mock import patch
            from types import SimpleNamespace
            from tempfile import TemporaryDirectory
            from pptx import Presentation
            for it in self.items:
                if it.applied is None:run_analysis(it)
            self.set_current(self.items[0]);self.export_scope.set('Included images')
            events=[];books=[]
            class Sheet:
                def from_df(self,data):self.data=data.copy();events.append('worksheet')
            class Book:
                def __init__(self):self.sheets=[Sheet()]
                def __getitem__(self,i):return self.sheets[i]
                def add_sheet(self,name):ws=Sheet();self.sheets.append(ws);return ws
            def new_book(*a,**kw):
                b=Book();books.append(b);events.append('new_book');return b
            class Layer:
                def add_plot(self,ws,**kw):assert 'colx' in kw and 'coly' in kw;events.append('graph');return SimpleNamespace()
                def rescale(self):pass
                def axis(self,key):return SimpleNamespace()
            fake=SimpleNamespace(oext=True,attach=lambda:events.append('attach'),detach=lambda:events.append('detach'),set_show=lambda x:events.append('show'),new_book=new_book,new_graph=lambda **kw:[Layer()])
            errors=[]
            with patch.dict(sys.modules,{'originpro':fake}),patch.object(messagebox,'showerror',side_effect=lambda *a,**k:errors.append(a)):
                self.origin();assert events[0]=='attach' and events[-1]=='detach' and len(books)==1 and not errors, (events,errors)
                assert books[0].sheets[0].data['count'].sum()>0 and 'graph' in events
                self.origin_measurements();assert events[-1]=='detach' and len(books)==2 and not errors
                def fail(*a,**k):raise RuntimeError('simulated Origin failure')
                fake.new_book=fail;self.origin();assert events[-1]=='detach' and len(errors)==1, (events,errors)
                self.detach_origin();assert events[-1]=='detach'
            self.export_scope.set('Current image');assert self.export_selection()==[self.cur]
            self.export_scope.set('Included images');assert len(self.export_selection())==len(self.items)
            with TemporaryDirectory() as tmp:
                path=Path(tmp)/'summary.pptx'
                with patch.object(filedialog,'asksaveasfilename',return_value=str(path)):
                    self.powerpoint()
                deck=Presentation(path);assert len(deck.slides)==len(self.items)
                for slide,it in zip(deck.slides,self.items):
                    assert sum(sh.shape_type==13 for sh in slide.shapes)>=2
                    table=next(sh.table for sh in slide.shapes if sh.has_table);assert len(table.rows)==len(slide_summary_rows(it,self.opt))+1
                    assert table.cell(1,1).text==str(slide_summary_rows(it,self.opt)[0][1])
                    assert any(sh.has_text_frame and sh.text==it.sample for sh in slide.shapes)
                    assert any(sh.shape_type==13 for sh in slide.shapes)
                    assert all(table.cell(i,j).text==str(v) for i,row in enumerate(slide_summary_rows(it,self.opt),1) for j,v in enumerate(row))
            print('EXPORT GUI TEST PASS: real PPTX images, editable tables, scope; mocked Origin attach/detach, workbook creation, failure cleanup and manual detach',flush=True)
            self.root.destroy()
        def smoke_v57(self):
            from unittest.mock import patch
            from copy import deepcopy
            it=self.cur;it.settings=preset('Rods / needles');run_analysis(it);self.set_current(it);self.view.set('Rod segments');self.redraw()
            assert self.opt['result_unit']=='Automatic' and self.opt['rod_style']=='Rectangles'
            assert physical_text(1250,'nm',self.opt)=='1.25 µm' and physical_text(999,'nm',self.opt)=='999 nm'
            assert len(it.lines)>0 and len(self.ax.patches)>0
            old=deepcopy(it.lines);mask=it.mask.copy();pop=self.rod_detection_dialog(True);vs,preview,apply,result,signature,running,bounds=pop._detection_test
            bounds[0]=(0,0,it.img.shape[1]//2,it.crop);vs['rod_sensitivity'].set(90);preview()
            def check():
                if running[0]:self.root.after(100,check);return
                assert result[0] is not None
                ps=result[0][1];assert all(l['status']=='unverified' for l in ps)
                if ps:
                    apply(True);assert len(it.lines)==len(old)+len(ps);assert np.array_equal(it.mask,mask);assert [l['status'] for l in it.lines[:len(old)]]==[l['status'] for l in old];self.undo();assert len(it.lines)==len(old)
                else:pop.destroy()
                print('V57 detection dialog: preview, selected-area append, preserved mask and reviews, undo; additional candidates:',len(ps),flush=True)
                a=np.zeros((120,140),np.float32);a[30:60,40:70]=1;a[80:105,:20]=1
                st=preset('Generic particles');st.threshold='Manual';st.manual_threshold=.5;st.background=0;st.smooth=0;st.opening=st.closing=0;st.split=False;st.low_ratio=1;st.min_area=4
                e=Item('edge test',a,Calibration(2,2,'nm','synthetic',True),120,st);run_analysis(e);self.items.append(e);self.set_current(e);self.redraw();ids=edge_review_ids(e);assert ids and not set(ids)&set(accepted(e).id)
                pop2=self.edge_review_dialog();tr,apply2,undo2=pop2._edge_test
                showids,allrows,paint,refresh,artists,cv,ax,pick=pop2._edge_id_test
                assert showids.get() and set(artists)==set(map(int,tr.get_children()))==set(ids)
                showids.set(False);paint();assert not artists
                showids.set(True);allrows.set(True);refresh();assert set(artists)==set(e.df.id)
                allrows.set(False);refresh();assert set(artists)==set(ids)
                self.root.update_idletasks();cv.draw()
                from matplotlib.backend_bases import MouseEvent
                xy=ax.transData.transform(artists[ids[0]].get_position());event=MouseEvent('button_press_event',cv,*xy,button=1);pick(event);assert tr.selection()==(str(ids[0]),)
                before=len(accepted(e))
                print('V58 review ID overlay: default on, table scope, toggle, all rows, image click selection',flush=True)
                with patch.object(messagebox,'askyesno',return_value=True):apply2(True)
                assert len(accepted(e))==before+1;undo2();assert len(accepted(e))==before;pop2.destroy();print('V57 edge review GUI: include selected edge, undo, correct accepted counts',flush=True);self.root.destroy()
            self.root.after(100,check)
        def smoke_rod(self):
            from types import SimpleNamespace
            from tempfile import TemporaryDirectory
            it=self.cur;self.mode.set('Rods / needles');self.choose_preset();self.analyse_mode()
            def check():
                if self.busy:self.root.after(100,check);return
                assert rod_mode(it) and len(it.lines)>0
                assert self.rod_tools.winfo_manager() and not self.particle_edits.winfo_manager()
                assert 'Length' in self.table.heading('ecd')['text'] and 'Width' in self.table.heading('feret')['text']
                pop=self.batch_rod_dialog();vs,preview,apply,undo_batch,tree,matches=pop._batch_test
                # Verify every footer action remains visible when the preview shrinks.
                def descendants(w):
                    for child in w.winfo_children():
                        yield child
                        yield from descendants(child)
                texts={'Preview matching rods','Accept matching','Reject matching','Accept selected','Accept all pending…','Reject all pending…','Undo last review','Reset limits','Close'}
                for width,height in [(960,680),(740,550)]:
                    pop.geometry(f'{width}x{height}+10+10');self.root.update()
                    buttons=[w for w in descendants(pop) if isinstance(w,ttk.Button) and w.cget('text') in texts]
                    assert len(buttons)==len(texts)
                    for w in buttons:
                        assert w.winfo_ismapped() and w.winfo_height()>10,(w.cget('text'),width,height)
                        assert w.winfo_rooty()+w.winfo_height()<=pop.winfo_rooty()+pop.winfo_height(),(w.cget('text'),width,height)
                        assert w.winfo_rootx()+w.winfo_width()<=pop.winfo_rootx()+pop.winfo_width(),(w.cget('text'),width,height)
                print('V62 batch review: all nine action buttons visible at 960x680 and 740x550.',flush=True)
                assert len(matches)>0;before=[l['status'] for l in it.lines];n=len(matches)
                original=messagebox.askyesno;messagebox.askyesno=lambda *a,**kw:True
                try:
                    apply('accepted','matching');assert sum(l['status']=='accepted' for l in it.lines)==before.count('accepted')+n
                    undo_batch();assert [l['status'] for l in it.lines]==before
                    vs[0].set('99999999');assert preview() and not matches
                finally:messagebox.askyesno=original;pop.destroy()
                print('BATCH REVIEW GUI TEST PASS: preview, bulk acceptance, undo, range filter.',flush=True)
                self.next_rod();idx=self.selected;assert idx and it.lines[idx-1]['status']=='unverified';self.review_rod('accepted');assert it.lines[idx-1]['status']=='accepted'
                self.rod_plot.set('Rod widths');self.change_rod_plot();assert 'Width' in self.pax.get_xlabel()
                self.rod_units.set('µm');self.change_rod_units();assert 'µm' in self.table.heading('ecd')['text']
                self.set_tool('Rod width','Rod segments');self.start=(50,50);self.release(SimpleNamespace(inaxes=self.ax,xdata=60.,ydata=50.));assert abs(it.lines[idx-1]['width']-10*it.cal.x)<1e-6
                self.undo();assert not it.lines[idx-1].get('width_points');self.selected=idx;self.set_tool('Rod endpoints','Rod segments');self.start=(40,40);self.release(SimpleNamespace(inaxes=self.ax,xdata=100.,ydata=40.));assert it.lines[idx-1]['status']=='unverified' and np.isnan(it.lines[idx-1]['width'])
                self.undo();assert it.lines[idx-1]['status']=='accepted';self.selected=idx;self.review_rod('rejected');assert it.lines[idx-1]['status']=='rejected'
                self.rod_units.set('nm');self.change_rod_units();self.root.update_idletasks()
                # Verify switching pending mode does not destroy applied rod measurements.
                self.mode.set(VISIBLE_PORES);self.choose_preset();assert rod_mode(it);self.mode.set('Rods / needles');self.choose_preset()
                import os
                if os.environ.get('AISIGHT_TEST_SCREENSHOT'):
                    from PIL import ImageGrab
                    self.root.update();self.mode.set('Rods / needles');self.redraw();self.root.update();ImageGrab.grab().save(os.environ['AISIGHT_TEST_SCREENSHOT'])
                print('ROD GUI TEST PASS: unified mode, rod table, review, metric and unit switches, width and endpoint edits, undo and pending pore mode.',flush=True);self.root.destroy()
            self.root.after(100,check)
        def smoke_pore(self):
            source=self.cur;source.settings=preset('Generic particles');self.set_current(source);run_analysis(source);old=source.labels.copy();oldcal=asdict(source.cal)
            self.mode.set(VISIBLE_PORES);self.choose_preset();self.analyse_mode()
            def check():
                if self.busy:self.root.after(100,check);return
                it=self.cur;assert it is not source and len(self.items)==2 and np.array_equal(source.labels,old) and asdict(it.cal)==oldcal
                assert it.applied['mode']==VISIBLE_PORES and it.roi is not None and len(accepted(it))>0
                assert 'Pore size' in self.table.heading('ecd')['text'] and 'Visible pore size' in self.pax.get_xlabel()
                print('PORE GUI TEST PASS: one-click pore analysis, retained particle data, calibration, table and histogram labels',flush=True);self.root.destroy()
            self.root.after(100,check)
        def smoke_background(self):
            from types import SimpleNamespace
            it=self.cur;oldcal=asdict(it.cal);pop=self.background_dialog();strength,mode,marks,update,uneven,apply,click,preview=pop._background_test
            uneven();strength.set(20);update();assert np.asarray(preview.get_array()).mean()<.4
            for x,y,k in [[320,55,1],[385,487,1],[875,70,1],[90,190,0],[570,440,0],[1110,200,0],[810,900,0]]:
                mode.set('Particle' if k else 'Background');click(SimpleNamespace(inaxes=preview.axes.figure.axes[0],button=1,xdata=x,ydata=y))
            assert len(marks)==7
            update();expected=np.asarray(preview.get_array()).copy();assert expected.mean()<.4
            apply()
            def check():
                if self.busy:self.root.after(100,check);return
                assert it.applied['background_reject']==20 and len(it.applied['teach_marks'])==7 and np.array_equal(it.mask,expected) and asdict(it.cal)==oldcal
                assert float(self.svars['background'].get())==it.settings.background
                print('BACKGROUND GUI TEST PASS: preview, marks, uneven background, apply, preserved calibration, same mask',flush=True);self.root.destroy()
            self.root.after(100,check)
        def smoke_quick(self):
            if not self.cur:raise RuntimeError('Quick test requires an image')
            it=self.cur;oldcal=asdict(it.cal);self.mode.set('Generic particles');self.choose_preset();self.mode.set('TEM dark particles');self.choose_preset();self.analyse_mode()
            def check():
                if self.busy:self.root.after(150,check);return
                assert it.applied['mode']=='TEM dark particles' and asdict(it.cal)==oldcal
                assert len(accepted(it))==17, len(accepted(it))
                assert 'TEM dark particles' in self.quick_mode.get()
                old=it.labels.copy();self.svars['min_size'].set('100');self.svars['max_size'].set('300');self.quick_filter();assert len(accepted(it))==17 and np.array_equal(old,it.labels)
                pop=self.zoom_scale();self.root.update_idletasks();assert pop.winfo_exists();pop.destroy()
                print('QUICK GUI TEST PASS: actual quick-analysis callback, preserved calibration, 17 particles, visible status, size limits and calibration window',flush=True);self.root.destroy()
            self.root.after(150,check)
        def smoke_v90(self):
            try:
                it=self.items[0];it.settings=preset(MIXED);run_analysis(it);self.set_current(it);self.redraw()
                assert len(it.df)>0 and len(accepted(it))==0
                assert len(self.table.get_children())==len(it.df)
                assert 'Mixed morphology:' in self.summary.get('1.0','end')
                assert 'border_regions' in image_summary(it)
                review_particles(it,[int(it.df.id.iloc[0])],True);self.redraw()
                assert len(accepted(it))==1 and len(self.table.get_children())==len(it.df)
                assert '1 accepted' in self.summary.get('1.0','end')
                print('V90 GUI PASS: unreviewed and accepted mixed morphology results',flush=True)
            finally:self.root.destroy()
        def smoke_run(self):
            # Noninteractive GUI construction and rendering smoke test.
            popup=self.labels_help();self.root.update_idletasks();assert popup.winfo_exists();popup.destroy();self.open_labels();assert self.view.get()=='Labels' and self.tool.get()=='Select';print('LABELS HELP GUI TEST PASS',flush=True)
            for it in self.items:
                if it.applied is None and it.settings.mode not in ('HRTEM FFT','Profile / thickness'):run_analysis(it)
                self.set_current(it);self.view.set('Mask');self.redraw();self.view.set('Overlay');self.redraw();self.root.update_idletasks()
            if self.items:
                from types import SimpleNamespace
                from unittest.mock import patch
                it=self.items[-1];self.set_current(it);self.view.set('Overlay');self.redraw_image();assert self.ax.get_ylim()==(it.raw.shape[0]-.5,-.5)
                assert self.ax.images[0].get_array().shape==it.raw.shape
                popup=self.zoom_scale();self.root.update_idletasks();assert popup.winfo_exists();popup.destroy()
                old=it.labels.copy();self.svars['size_unit'].set('px');self.svars['min_size'].set('1000000');self.quick_filter();assert len(accepted(it))==0 and np.array_equal(old,it.labels);self.reset_size_filter();assert np.array_equal(old,it.labels)
                self.set_tool('Scale line','Full original');self.root.update_idletasks()
                if len(it.df):
                    pid=int(it.df.id.iloc[0]);self.table.selection_set(str(pid));self.table_select(None)
                    assert self.selected==pid and any(t.get_text().startswith(f'Particle {pid} |') for t in self.ax.texts)
                    self.set_tool('Scale line','Full original')
                y=it.raw.shape[0]-5.;x=10.;end=x+100.
                a=SimpleNamespace(inaxes=self.ax,xdata=x,ydata=y,button=1);b=SimpleNamespace(inaxes=self.ax,xdata=end,ydata=y,button=1)
                self.press(a);self.motion(b);assert self.drag_artist is not None;assert np.allclose(self.drag_artist.get_xdata(),[x,end]);assert '100.0 px' in self.drag_text.get_text()
                with patch.object(simpledialog,'askstring',return_value='200 nm'),patch.object(messagebox,'askyesno',return_value=True):self.release(b)
                assert abs(it.cal.x-2.)<1e-9 and it.cal.bar==[x,y,end,y];assert any(line.get_color()=='#ff35dc' for line in self.ax.lines)
                self.set_tool('Select','Overlay');assert self.ax.get_ylim()==(it.raw.shape[0]-.5,-.5);assert any(line.get_color()=='#ff35dc' for line in self.ax.lines)
                self.pvars['result_unit'].set('µm');self.apply_plot();assert self.opt['result_unit']=='µm';assert 'µm' in self.table.heading('ecd')['text']
                print('GUI TEST PASS: full image extent, live scale line, calibrated endpoints, persistent scale line',flush=True)
            self.root.after(300,self.root.destroy)
    root=tk.Tk();Studio(root);
    from aisight_theme import maximize_window
    maximize_window(root);root.mainloop()

# -------- Example-specific starting configurations (not automatic identification) --------
EXAMPLE_MODES={'CvB_OH-crystals_003.tif':'Low contrast crystal','LD-MIL101-1_01.tif':'Rods / needles','LD-MIL101-3_2n_04.tif':'Faceted crystals','LD-MIL101-6_09.tif':'Pores','MIL101-17-BPA_03.tif':'Pores'}
# Hand-selected polygons on the two submitted micrographs; only for exact original dimensions.
EXAMPLE_ROIS={'LD-MIL101-6_09.tif':[(344,255),(408,204),(488,215),(561,253),(615,331),(608,428),(561,514),(477,543),(397,510),(333,446),(311,357)],'MIL101-17-BPA_03.tif':[(298,197),(364,161),(459,186),(532,227),(620,293),(651,375),(613,475),(535,555),(434,611),(346,586),(291,516),(265,415),(271,295)]}

EXAMPLE_HASHES={'MIL101-17-BPA_03.tif':'e069fa8d84d6bc66212063f4654a061649e174b219765f41d7b5d4ce5d6ad3a8','CvB_OH-crystals_003.tif':'9fc7f42ac5f19dafbae96731d7fd35c3104dda20824e4a693b537588f3e7206f','LD-MIL101-6_09.tif':'963414fe2e831248fac3e29e85e3d21b0c677713a2492fa18ad1caab056d2f86','LD-MIL101-1_01.tif':'47f9bb6c21c25c8fab08f9ccd6e14348546c2d616c9eabe0bc99f8178e7554e5','LD-MIL101-3_2n_04.tif':'4f440b3a6f1e4ead4ffbfd41b718c6d26be4abdda3b2575994133a3adc2abeea'}
TEM_EXAMPLE_HASHES={'CoEi081_200nm.jpg': '449a1e9e6aff008dd03de3b543d2d3c2bc4bae907d19db1ee969a3771590de0c', 'CoEi026_200m_1.jpg': 'b3ef1135cda51e2a557c1db68964e596ed657c44f40cdce355eca47934c83620', 'CoEi026_100nm_5.jpg': '5f29a9824f46b3c947d80f86c27b7fb39cc3af36aaa50b08369c05da31e0db1c'}
def tem_example_name(it):
    # Only use reference settings for an identical file, never a resized/re-encoded copy.
    try:digest=hashlib.sha256(Path(it.path).read_bytes()).hexdigest()
    except OSError:return None
    return next((name for name,h in TEM_EXAMPLE_HASHES.items() if h==digest),None)

def tem_sphere_settings(it):
    """Dark spherical TEM starting point. Adapt pixel settings to the image, not its filename."""
    s=preset('TEM dark particles')
    name=tem_example_name(it)
    if name=='CoEi026_100nm_5.jpg':s.split=False;s.min_area=20000
    if name in ('CoEi026_100nm_5.jpg','CoEi026_200m_1.jpg'):return s
    # For other images derive a conservative characteristic radius from dark foreground cores.
    # This is a proposal, not a physical size filter. No assumption of monodispersity.
    h,w=it.img.shape; f=min(1.,768/max(h,w)); small=cv2.resize(it.img,None,fx=f,fy=f,interpolation=cv2.INTER_AREA) if f<1 else it.img
    a=ndi.gaussian_filter(small,1.2);roi=np.ones(a.shape,bool)
    if it.roi is not None:roi=cv2.resize(it.roi.astype(np.uint8),(a.shape[1],a.shape[0]),interpolation=cv2.INTER_NEAREST).astype(bool)
    v=a[roi]
    if len(v) and np.ptp(v)>1e-6:
        mask=(a<filters.threshold_otsu(v))&roi;dist=ndi.distance_transform_edt(mask)
        peaks=feature.peak_local_max(dist,min_distance=5,threshold_abs=3,exclude_border=False)
        if len(peaks):
            radii=dist[tuple(peaks.T)]/f;r=float(np.percentile(radii,70));r=max(3,min(r,min(h,w)/2))
            s.smooth=min(5.,max(.7,r*.025));s.opening=max(1,min(3,round(r*.012)));s.closing=max(1,min(5,round(r*.022)));s.seed_spacing=max(3,round(r*.55));s.seed_depth=max(1.,r*.09);s.min_area=max(12,round(np.pi*r*r*.025));s.threshold='Otsu';s.low_ratio=1.;s.min_solidity=.80
    return s

def printed_jpg_bar(raw):
    """Candidate bright horizontal annotation near bottom-left; no physical length inferred."""
    h,w=raw.shape;y0=int(.86*h);x1=int(.62*w);a=raw[y0:,:x1];m=(a>.95).astype(np.uint8)
    k=max(12,int(w*.035));b=cv2.morphologyEx(m,cv2.MORPH_OPEN,np.ones((1,k),np.uint8));n,lab,st,cent=cv2.connectedComponentsWithStats(b)
    candidates=[]
    for x,y,ww,hh,area in st[1:]:
        if ww>=w*.06 and ww<w*.58 and hh<=max(4,h*.025) and x<w*.15 and ww/max(hh,1)>12 and area/(ww*hh)>.7:
            candidates.append((ww,[float(x),float(y0+y+(hh-1)/2),float(x+ww-1),float(y0+y+(hh-1)/2)]))
    return max(candidates,key=lambda p:p[0])[1] if candidates else None

def configure_tem_example(it):
    name=tem_example_name(it)
    if name is None:return False
    single=name=='CoEi026_100nm_5.jpg'; ring=name=='CoEi081_200nm.jpg'
    it.settings=preset('TEM ring / core-rim' if ring else 'TEM dark particles')
    length=100. if single else 200.; end=674 if single else 397; start=37
    it.cal=Calibration(length/(end-start),length/(end-start),'nm','Visible JPG scale bar (square pixels assumed; check manually)',False,[start,1992,end,1992])
    it.roi=np.ones(it.img.shape,bool);it.roi[1850:,:max(end+8,540)]=False
    it.history.append({'event':'Exclude burned-in annotation rectangle','bounds':[0,1850,max(end+8,540),it.img.shape[0]],'scale_bar_nm':length,'scale_bar_px':end-start})
    if single:it.settings.split=False;it.settings.min_area=20000
    return True

def configure_example(it):
    if configure_tem_example(it):return
    if it.name not in EXAMPLE_MODES:return
    if hashlib.sha256(Path(it.path).read_bytes()).hexdigest()!=EXAMPLE_HASHES[it.name]:return
    it.settings=preset(EXAMPLE_MODES[it.name]);
    if it.name in EXAMPLE_ROIS and it.img.shape==(692,1024):
        it.roi=polygon_mask(it.img.shape,EXAMPLE_ROIS[it.name]);it.settings.background=20.;it.settings.sensitivity=-.035;it.settings.min_area=12;it.settings.split=True;it.settings.seed_depth=2.5;it.settings.seed_spacing=7;it.settings.closing=1;it.settings.holes=0;it.history.append({'event':'Illustrative manually selected surface ROI','vertices':EXAMPLE_ROIS[it.name]})
    if it.name=='LD-MIL101-3_2n_04.tif':it.settings.min_area=250

def self_test():
    from tempfile import TemporaryDirectory
    # v59 regressions: never index an empty measurement frame as if it lacked a schema.
    from matplotlib.figure import Figure
    empty=Item('blank',np.zeros((32,48),np.float32),Calibration(),32)
    empty.labels=np.zeros(empty.img.shape,np.int32);empty.df=pd.DataFrame()
    assert 'id' in accepted(empty) and accepted(empty).empty
    draw_micrograph(Figure().add_subplot(111),empty,'Overlay',selected=1)
    assert not review_particles(empty,[1],True)
    measure_item(empty);assert 'size_rejected' in empty.df
    endpoints=np.array([[2,4,12,4],[2,9,12,9]],np.float32)
    for arr in (endpoints,endpoints[:,None,:],endpoints.reshape(-1,2,2)):
        assert np.array_equal(line_array(arr),endpoints)
    assert np.array_equal(grayscale_line_array((endpoints,None,None,None)),endpoints)
    assert np.array_equal(grayscale_line_array(endpoints),endpoints)
    assert np.array_equal(line_array(endpoints[0]),endpoints[:1])
    assert grayscale_line_array((None,None,None,None)).shape==(0,4)
    print('V59 SELF-TEST PASS: blank measurement table, overlay, empty review, detector endpoint array shapes.')
    a=np.zeros((160,180),np.float32);rr,cc=draw.disk((60,55),20,shape=a.shape);a[rr,cc]=1;rr,cc=draw.disk((100,125),9,shape=a.shape);a[rr,cc]=1
    s=preset('Generic particles');s.smooth=0;s.opening=s.closing=0;s.split=False;s.low_ratio=1;s.min_area=4;s.threshold='Manual';s.manual_threshold=.5
    cal=Calibration(2,2,'nm','synthetic',True);lab,w,m,mark,e,t=analyse_array(a,s,cal);d=measurements(lab,a,cal);assert len(d)==2;assert abs(max(d.ecd)-80)<2;assert abs(min(d.ecd)-36)<2
    # Anisotropic calibration and independent scales.
    d2=measurements(lab,a,Calibration(3,4,'nm','synthetic',True));assert np.allclose(d2.area/d.area,3)
    # Hole preservation, blank image, edge exclusion, smaller object preservation.
    b=a.copy();rr,cc=draw.disk((60,55),7,shape=a.shape);b[rr,cc]=0;lab2,*_=analyse_array(b,s,cal);assert not lab2[60,55];s.holes=-1;lab3,*_=analyse_array(b,s,cal);assert lab3[60,55];s.holes=0;assert not analyse_array(np.zeros_like(a),s,cal)[0].any()
    c=a.copy();c[:15,:15]=1;assert len(measure.regionprops(analyse_array(c,s,cal)[0]))==2
    it=Item('synthetic.tif',a,cal,a.shape[0],s);run_analysis(it);old=it.labels.copy();toggle_particle(it,1);assert len(accepted(it))==1;undo_edit(it);assert len(accepted(it))==2;paint_mask(it,polygon_mask(a.shape,[(5,25),(10,25),(10,30),(5,30)]));assert len(it.df)==3;undo_edit(it);assert np.array_equal(it.labels,old)
    # Solid dark disk and a bright-center/dark-rim ring of known size.
    yy,xx=np.indices((300,300));rr=np.hypot(xx-150,yy-150);ring=np.where(rr<40,.48,np.where(rr<80,.18,.8)).astype(np.float32)
    ts=preset('TEM ring / core-rim');ts.smooth=1;ts.min_area=100;ts.holes=6000;ts.seed_depth=5;ts.seed_spacing=20;ts.opening=ts.closing=1;ts.manual_threshold=.5;ts.split=False
    ti=Item('synthetic ring',ring,Calibration(1,1,'nm','synthetic',True),300,ts);run_analysis(ti);td=accepted(ti);assert len(td)==1;assert abs(td.ecd.iloc[0]-160)<3;assert abs(td.inner_contrast_diameter.iloc[0]-80)<4;assert abs(td.apparent_rim_thickness.iloc[0]-40)<3
    solid=np.where(rr<80,.18,.8).astype(np.float32);si=Item('solid dark disk',solid,ti.cal,300,ts);run_analysis(si);assert len(accepted(si))==1 and accepted(si).inner_contrast_diameter.isna().all()
    # FFT with calibrated 8-pixel period, expected 16 nm.
    fringe=np.tile((np.cos(2*np.pi*np.arange(128)/8)+1)/2,(128,1)).astype(np.float32);fi=Item('fringes',fringe,cal,128,preset('HRTEM FFT'));sp=fft_spot(fi,1/16,0);assert abs(sp['spacing']-16)<1e-9
    with TemporaryDirectory() as tmp:
        f=Path(tmp)/'test.semproj';save_project(f,[it,fi],PLOT_DEFAULTS);its,opt=load_project(f);assert np.array_equal(its[0].labels,it.labels);assert its[0].cal.x==2;assert len(its[0].df)==2
        export_results(Path(tmp)/'out',[it],{**PLOT_DEFAULTS,'dpi':80});assert (Path(tmp)/'out'/'particles.csv').exists()
    assert scale_nm_from_text('1 µm')==1000 and scale_nm_from_text('200 nm')==200
    footer=np.zeros((300,400),np.float32);footer[:250]=.4;footer[274:276,15:66]=1;footer[268:282,15:17]=1;footer[268:282,64:66]=1
    bar=locate_scale_bar(footer,250,Calibration(20,20,'nm','Zeiss synthetic'));assert bar and abs(bar[0]-15)<3 and abs(bar[2]-65)<3,bar
    from matplotlib.figure import Figure
    ax=Figure().add_subplot(111);draw_micrograph(ax,it,'Full original',PLOT_DEFAULTS,selected=1);assert any(t.get_text().startswith('Particle 1 |') for t in ax.texts)
    # Surface pore candidates: two dark disks inside a bright face, dark outside.
    im=np.full((220,240),.15,np.float32);im[25:195,25:215]=.8
    for center,r in [((75,75),7),((140,160),10)]:
        yy,xx=draw.disk(center,r,shape=im.shape);im[yy,xx]=.25
    src=Item('synthetic surface',im,Calibration(4,4,'nm','synthetic',True),220,sample='Same sample');src.settings=preset('Generic particles');run_analysis(src);original=src.labels.copy()
    po=new_pore_item(src);po.roi=propose_pore_surface(po,po.settings);run_analysis(po)
    assert len(accepted(po))==2 and np.allclose(sorted(accepted(po).ecd),[56,80],atol=5)
    assert not po.roi[0,0] and not np.any((po.labels>0)&~po.roi) and np.array_equal(src.labels,original)
    h=histogram_export_table([src,po],PLOT_DEFAULTS);assert set(h['sample'])=={'Same sample'} and 'Visible pore size' in set(h.metric) and 'Particle size' in set(h.metric)
    with TemporaryDirectory() as tmp:
        f=Path(tmp)/'pores.semproj';save_project(f,[src,po],PLOT_DEFAULTS);its,_=load_project(f);assert len(its)==2 and np.array_equal(its[1].roi,po.roi) and np.array_equal(its[0].labels,original)
    # Isolated rods: known projected dimensions; overlapping Hough segments must stay pending.
    rod=np.zeros((180,220),np.float32);rod[45:55,30:130]=1;rc=Calibration(2,2,'nm','synthetic',True);rs=preset('Rods / needles');rr=rod_candidates(rod,rod>0,rs,rc);auto=[l for l in rr if l['status']=='accepted'];assert len(auto)==1 and abs(auto[0]['length']-198)<3 and abs(auto[0]['width']-20)<2
    crossed=rod.copy();crossed[10:110,75:85]=1;rr=rod_candidates(crossed,crossed>0,rs,rc);assert not any(l['status']=='accepted' for l in rr)
    ri=Item('synthetic rod',rod,rc,180,rs,sample='Rod test');ri.lines=auto;ri.applied=asdict(rs);hist=histogram_export_table([ri],{**PLOT_DEFAULTS,'kind':'Rod widths'});assert hist['count'].sum()==1 and set(hist.metric)=={'width'}
    print('ROD SELF-TEST PASS: isolated known length/width, crossing withheld, rod width histogram export.')
    print('PORE SELF-TEST PASS: dark exterior excluded, two known interior openings, particle data retained, separated histogram and project round-trip.')
    print('SELF-TEST PASS: size, mixed calibration, anisotropic area, hole handling, blank image, edge exclusion, edit undo, TEM ring and dark solid disk, FFT, project round-trip, export.')

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('images',nargs='*');p.add_argument('--batch',action='store_true');p.add_argument('--examples',action='store_true',help='Use demonstration presets/ROIs for exact submitted filenames');p.add_argument('--mode',choices=MODES,default='Generic particles');p.add_argument('--out',default='microscopy_results');p.add_argument('--project');p.add_argument('--self-test',action='store_true');p.add_argument('--gui-smoke',action='store_true');p.add_argument('--gui-style-test',action='store_true');p.add_argument('--gui-quick-test',action='store_true');p.add_argument('--gui-background-test',action='store_true');p.add_argument('--gui-pore-test',action='store_true');p.add_argument('--gui-rod-test',action='store_true');p.add_argument('--gui-export-test',action='store_true');p.add_argument('--gui-v57-test',action='store_true');p.add_argument('--gui-v63-test',action='store_true');p.add_argument('--gui-v65-test',action='store_true');p.add_argument('--gui-v66-test',action='store_true');p.add_argument('--gui-v81-test',action='store_true');a=p.parse_args()
    if a.self_test:self_test();return
    if a.batch:
        import matplotlib;matplotlib.use('Agg');its=[]
        for path in a.images:
            it=open_item(path);it.settings=preset(a.mode)
            if a.examples:configure_example(it)
            elif a.mode in (RING,SPIKED):it.settings=textured_settings(it,a.mode)
            if it.settings.mode==VISIBLE_PORES:
                it.settings=visible_pore_settings(it);it.roi=propose_pore_surface(it,it.settings)
            start=time.perf_counter()
            if it.settings.mode not in ('HRTEM FFT','Profile / thickness'):run_analysis(it)
            its.append(it);print(f'{it.name}: {it.crop} retained rows; {it.cal.x:g} {it.cal.unit}/px; {it.settings.mode}; {len(accepted(it))} accepted regions; {len(it.lines)} line proposals; {time.perf_counter()-start:.2f} s',flush=True)
        if not its:raise SystemExit('Specify input images.')
        export_results(a.out,its,{**PLOT_DEFAULTS,'dpi':160});return
    launch_gui(a.images,a.project,'v81' if a.gui_v81_test else 'v66' if a.gui_v66_test else 'v65' if a.gui_v65_test else 'v63' if a.gui_v63_test else 'style' if a.gui_style_test else 'v57' if a.gui_v57_test else 'export' if a.gui_export_test else 'rod' if a.gui_rod_test else 'pore' if a.gui_pore_test else 'background' if a.gui_background_test else 'quick' if a.gui_quick_test else a.gui_smoke)
if __name__=='__main__':main()
