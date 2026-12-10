"""Experimental whole-field, multiscale morphology proposals. No trained AI model."""
import numpy as np
import cv2
from scipy import ndimage as ndi
from skimage import filters, measure, morphology, segmentation, feature

MODE='Mixed morphology (review required)'
COLORS={'Elongated':'#36d5f5','Faceted':'#b4e56b','Granular':'#52df96','Unresolved':'#f5cb59'}

def classify(region):
    pts=region.coords[:,::-1].astype(np.float32)
    (_, _),(a,b),_=cv2.minAreaRect(pts)
    aspect=max(a,b)/max(1,min(a,b)); rect=region.area/max(1,(a+1)*(b+1))
    if aspect>=2.6 and region.solidity>=.72 and rect>=.56:return 'Elongated'
    if region.solidity<.78 or rect<.52:return 'Unresolved'
    if rect>=.76 and region.solidity>=.88:return 'Faceted'
    return 'Granular'

def descriptor(region):
    return [float(np.sqrt(region.area)),float(region.axis_major_length/max(1,region.axis_minor_length)),float(region.solidity)]

def propose(img,roi,examples=(),progress=lambda *a:None,guidance="mixed"):
    # Native intensity precision retained. Percentile normalization only for working view.
    lo,hi=np.percentile(img[roi],(1,99)); w=np.clip((img-lo)/max(float(hi-lo),1e-8),0,1).astype(np.float32)
    h,ww=w.shape; scale=max(1.,min(h,ww)/692.)
    # Coarse envelope before fine segmentation; suppress ridges inside elongated envelopes.
    progress(15,'Whole-field envelope recognition')
    coarse=ndi.gaussian_filter(w,(5.0 if guidance=="elongated" else 3.8)*scale); threshold=filters.threshold_otsu(coarse[roi]); fg=(coarse>threshold)&roi
    fg=ndi.binary_closing(fg,iterations=max(1,round(3*scale)))&roi
    fg=ndi.binary_fill_holes(fg)&roi
    coarse_labels=measure.label(fg); labels=np.zeros(w.shape,np.int32); n=0
    for r in measure.regionprops(coarse_labels):
        if r.area<max(100,160*scale**2):continue
        typ=classify(r)
        if typ=='Elongated' and r.axis_major_length>=45*scale:
            n+=1; labels[r.slice][r.image]=n
    progress(40,'Separating remaining faceted and granular regions')
    fine=ndi.gaussian_filter(w,1.8*scale); t=filters.threshold_otsu(fine[roi]); mask=(fine>t)&roi&(labels==0)
    mask=ndi.binary_opening(mask,iterations=max(1,round(scale))); mask=ndi.binary_fill_holes(mask)&roi&(labels==0)
    dist=ndi.distance_transform_edt(mask).astype(np.float32)
    spacing=max(5,round((13 if guidance=="faceted" else 9)*scale))
    if examples:
        sizes=[float(x[0]) for x in examples if len(x)==3 and x[0]>0 and x[1]<2.6]
        if sizes:spacing=int(np.clip(np.median(sizes)*.55,5,80))
    # One marker per persistent distance maximum, rather than many points on a flat ridge.
    maxima=morphology.h_maxima(dist,max(1.5,spacing*.17)) & mask & (dist>=max(2.5,2.5*scale))
    markers=measure.label(maxima).astype(np.int32)
    local=segmentation.watershed(-dist,markers,mask=mask)
    # Keep uncertain connected objects as a single proposal if no seed was found.
    missed=measure.label(mask&(local==0)); local=np.where(missed>0,missed+int(local.max()),local)
    counts=np.bincount(local.ravel()); keep=counts>=max(25,35*scale**2);keep[0]=False
    local=np.where(keep[local],local,0); local=segmentation.relabel_sequential(local)[0].astype(np.int32)
    labels[local>0]=local[local>0]+n
    progress(70,'Classifying projected outlines')
    return labels,w,labels>0,markers,np.zeros_like(labels),float(t)
