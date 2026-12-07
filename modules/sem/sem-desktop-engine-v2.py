from __future__ import annotations
import json, math
from dataclasses import dataclass
from types import SimpleNamespace
import numpy as np
from scipy import ndimage as ndi
from skimage import filters, morphology, measure, segmentation, exposure, draw, transform
import cv2
MODES = ['Generic particles','Faceted crystals','Low contrast crystal','Rods / needles','Porous aggregates','Pores','Grains','Contrast regions','HRTEM FFT','Profile / thickness','TEM dark particles','TEM ring / core-rim']
PRESETS = {
 'TEM dark particles': dict(smooth=4.,background=0.,threshold='Manual',manual_threshold=.42,low_ratio=1.,opening=2,closing=4,holes=0,min_area=4000,split=True,seed_depth=16.,seed_spacing=100,edge_weight=0.,min_solidity=.85),
 'TEM ring / core-rim': dict(smooth=4.,background=0.,threshold='Manual',manual_threshold=.52,low_ratio=1.,opening=4,closing=4,holes=48000,min_area=20000,split=True,seed_depth=20.,seed_spacing=120,edge_weight=0.,min_solidity=.90),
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
    min_rod_length:int=25
    rod_width:int=9
    rod_gap:int=8
    tem_inner_contrast:float=.06 # minimum normalized center-to-rim contrast
    tem_core_level:float=.5 # fraction of contrast drop at internal interface
    min_solidity:float=0.
    max_aspect:float=0.

def preset(mode):
    return Settings(mode=mode, polarity='Dark' if mode in ('Pores','TEM dark particles','TEM ring / core-rim') else 'Bright', **PRESETS.get(mode,{}))

@dataclass
class Calibration:
    x:float=1.
    y:float=1.
    unit:str='px'
    source:str='Uncalibrated'
    verified:bool=False
    bar:list|None=None

def validate(s):
    for k in ('smooth','background','opening','closing','min_area','max_area','seed_depth','seed_spacing','min_rod_length','rod_width','rod_gap','min_solidity','max_aspect'):
        if not np.isfinite(getattr(s,k)) or getattr(s,k)<0: raise ValueError(k+' must be nonnegative')
    if not 0<=s.tem_inner_contrast<=1 or not .1<=s.tem_core_level<=.9: raise ValueError('TEM minimum inner contrast must be 0–1.')
    if not 0<=s.low_ratio<=1 or not 0<=s.edge_weight<=1 or not 0<=s.manual_threshold<=1 or not 0<=s.min_solidity<=1: raise ValueError('Ratios and manual threshold must be 0–1.')
    if not -.5<=s.sensitivity<=.5: raise ValueError('Sensitivity must be -0.5 to +0.5.')
    if s.holes < -1 or s.local_block<3 or s.seed_spacing<1 or s.min_rod_length<2 or s.rod_width<1: raise ValueError('Invalid morphology / marker / rod setting.')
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

def analyse_array(img,s,cal=None,roi=None,cache=None):
    validate(s); cal=cal or Calibration(); roi=np.ones(img.shape,bool) if roi is None else roi.astype(bool)
    if roi.shape!=img.shape or not roi.any(): raise ValueError('Empty or invalid ROI.')
    if s.area_unit=='nm²' and cal.unit!='nm': raise ValueError('Calibrate image before using nm² limits.')
    w=prepare(img,s,cache); mask,t=threshold_image(w,s,roi); mask=clean_mask(mask,s,roi)
    if s.mode=='Pores' and np.all(roi):
        # The user needs to restrict this to a particle surface; do not imply exterior voids are pores.
        pass
    labels,markers=split_mask(mask,w,s)
    factor=cal.x*cal.y if s.area_unit=='nm²' else 1.
    counts=np.bincount(labels.ravel()); keep=(counts*factor>=s.min_area)
    if s.max_area: keep &= counts*factor<=s.max_area
    keep[0]=False; labels=np.where(keep[labels],labels,0).astype(np.int32)
    edge=np.zeros_like(labels)
    if s.exclude_edge:
        border=roi&~ndi.binary_erosion(roi,border_value=0); ids=np.unique(labels[border]); ids=ids[ids>0]
        hit=np.isin(labels,ids); edge=np.where(hit,labels,0); labels[hit]=0
    labels=segmentation.relabel_sequential(labels)[0].astype(np.int32)
    return labels,w,mask,markers,edge,t

def rod_candidates(w,mask,s,cal):
    """Visible straight segments, not reconstructed hidden primary particles."""
    # Hough line proposals on the foreground skeleton and intensity ridge edges.
    sk=morphology.skeletonize(mask)
    # probabilistic Hough is deterministic with a seeded RNG where supported.
    kwargs=dict(threshold=max(8,s.min_rod_length//3),line_length=s.min_rod_length,line_gap=s.rod_gap)
    try: lines=transform.probabilistic_hough_line(sk,**kwargs,rng=0)
    except TypeError: lines=transform.probabilistic_hough_line(sk,**kwargs,seed=0)
    dt=ndi.distance_transform_edt(mask,sampling=(cal.y,cal.x)); proposals=[]
    for (x0,y0),(x1,y1) in lines:
        dx=x1-x0;dy=y1-y0; L=np.hypot(dx*cal.x,dy*cal.y)
        if L<=0: continue
        rr,cc=draw.line(y0,x0,y1,x1); vals=dt[rr,cc]; supported=vals>0
        if supported.mean()<.75: continue
        width=2*float(np.median(vals[supported])); angle=float(np.degrees(np.arctan2(-dy*cal.y,dx*cal.x))%180)
        if L<2.5*width or width>2*s.rod_width*max(cal.x,cal.y): continue
        proposals.append(dict(x0=x0,y0=y0,x1=x1,y1=y1,length=float(L),width=width,angle=angle,status='unverified',source='skeleton Hough'))
    proposals.sort(key=lambda p:-p['length']); kept=[]
    for p in proposals:
        a=np.array([p['x0'],p['y0']],float); b=np.array([p['x1'],p['y1']],float); d=b-a; l=np.linalg.norm(d); u=d/l; duplicate=False
        for q in kept:
            da=min(abs(p['angle']-q['angle']),180-abs(p['angle']-q['angle']))
            if da>12: continue
            c=np.array([q['x0'],q['y0']],float); e=np.array([q['x1'],q['y1']],float); proj=np.array([(c-a)@u,(e-a)@u]); overlap=max(0,min(l,proj.max())-max(0,proj.min())); v=(c+e)/2-a; perp=abs(u[0]*v[1]-u[1]*v[0])
            if perp<s.rod_width and overlap>.55*min(l,np.linalg.norm(e-c)): duplicate=True; break
        if not duplicate: kept.append(p)
    return kept


TEM_MODES=('TEM dark particles','TEM ring / core-rim')
TEM_METRICS=['inner_contrast_diameter','apparent_rim_thickness','inner_contrast','inner_radius_px']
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


def run_web(raw, w, h, options, report):
    img=np.frombuffer(raw.to_py(),dtype=np.float32).reshape(h,w) if hasattr(raw,'to_py') else np.frombuffer(raw,dtype=np.float32).reshape(h,w)
    o=json.loads(options)
    s=preset(o['mode'])
    requested=o.copy()
    if o.get('desktopDefaults'):
        o={'mode':requested['mode'],'roi':requested.get('roi')}
    s.polarity=('Dark' if o.get('dark') else 'Bright') if 'dark' in o else s.polarity
    for k,j in [('smooth','smooth'),('background','background'),('opening','opening'),('closing','closing'),('min_area','min'),('max_area','max'),('seed_spacing','spacing'),('seed_depth','depth'),('split','split'),('exclude_edge','exclude'),('min_rod_length','rodMin'),('rod_gap','rodGap'),('tem_inner_contrast','innerContrast'),('tem_core_level','coreLevel')]:
        if o.get(j) is not None:setattr(s,k,o[j])
    s.seed_spacing=int(s.seed_spacing);s.min_rod_length=int(s.min_rod_length);s.rod_gap=int(s.rod_gap)
    if o.get('rodWidth') is not None:s.rod_width=max(1,float(o['rodWidth'])/2)
    if o.get('solidity') is not None:s.min_solidity=o['solidity']
    if 'holes' in o:s.holes=(int(o.get('holeArea',48000)) if s.mode=='TEM ring / core-rim' else -1) if o.get('holes') else 0
    if not requested.get('desktopDefaults'):
        s.threshold='Local' if o.get('local') else 'Manual' if o.get('threshold') is not None else 'Otsu'
        if s.threshold=='Manual':s.manual_threshold=o['threshold']
    roi=np.ones(img.shape,bool)
    if o.get('roi'):
        p=np.asarray(o['roi']);roi=draw.polygon2mask(img.shape,p[:,::-1])
    validate(s)
    report(.12,'Desktop Python preprocessing')
    work=prepare(img,s)
    mask,t=threshold_image(work,s,roi);mask=clean_mask(mask,s,roi)
    report(.42,'Foreground mask ready')
    out=[]
    diagnostics=dict(engine='desktop-python',width=w,height=h,threshold=float(t),foreground_pixels=int(mask.sum()),roi_pixels=int(roi.sum()),settings=vars(s).copy(),regions_before_filter=None,rejected_edge=0,rejected_area=0,rejected_solidity=0,rejected_contour=0)
    if s.mode=='Rods / needles':
        for q in rod_candidates(work,mask,s,Calibration()):
            a=np.array([q['x0'],q['y0']],float);b=np.array([q['x1'],q['y1']],float);d=b-a;v=np.array([-d[1],d[0]])/np.linalg.norm(d)*q['width']/2
            pts=np.array([a+v,b+v,b-v,a-v])
            if s.exclude_edge and (np.any(pts<0) or np.any(pts[:,0]>=w) or np.any(pts[:,1]>=h)):continue
            if o.get('roi') and not all(roi[int(np.clip(y,0,h-1)),int(np.clip(x,0,w-1))] for x,y in pts):continue
            out.append(dict(points=pts.tolist(),pixelArea=float(q['length']*q['width']),rod=dict(a=a.tolist(),b=b.tolist(),width=q['width'])))
    else:
        report(.5,'Desktop watershed separation')
        labels,_=split_mask(mask,work,s)
        border=roi&~ndi.binary_erosion(roi,border_value=0)
        excluded=set(np.unique(labels[border])) if s.exclude_edge else set()
        regions=measure.regionprops(labels)
        it=SimpleNamespace(img=img,cal=Calibration(),settings=s,applied=None)
        diagnostics['regions_before_filter']=len(regions)
        for i,r in enumerate(regions):
            if i%10==0:report(.7+.28*i/max(1,len(regions)),'Measuring particles')
            if r.label in excluded:
                diagnostics['rejected_edge']+=1;continue
            if r.area<s.min_area or (s.max_area and r.area>s.max_area):
                diagnostics['rejected_area']+=1;continue
            if r.solidity<s.min_solidity:
                diagnostics['rejected_solidity']+=1;continue
            cs=measure.find_contours(np.pad(r.image,1).astype(float),.5)
            if not cs:
                diagnostics['rejected_contour']+=1;continue
            c=max(cs,key=len);p=np.c_[c[:,1]-1+r.bbox[1],c[:,0]-1+r.bbox[0]]
            p=measure.approximate_polygon(p,.35)
            if len(p)<4:
                diagnostics['rejected_contour']+=1;continue
            d=2*np.sqrt(r.area/np.pi);row=SimpleNamespace(ecd=d,x_px=r.centroid[1],y_px=r.centroid[0],solidity=r.solidity,elongation=r.axis_major_length/max(r.axis_minor_length,1e-9))
            rec=dict(points=p[:-1].tolist(),pixelArea=float(r.area))
            if s.mode=='TEM ring / core-rim':
                inner,rim,contrast,_=tem_inner_metrics(it,row)
                rec['ring']=dict(outer=float(d),cx=float(row.x_px),cy=float(row.y_px),inner=float(inner) if np.isfinite(inner) else None,rim=float(rim) if np.isfinite(rim) else None)
            out.append(rec)
    report(1,'Python analysis complete')
    diagnostics['returned']=len(out)
    diagnostics['resolved_inner']=sum(p.get('ring',{}).get('inner') is not None for p in out)
    return json.dumps(dict(particles=out,diagnostics=diagnostics),allow_nan=False)
