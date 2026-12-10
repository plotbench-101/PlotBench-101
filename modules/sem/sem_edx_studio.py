"""Standalone SEM–EDX Mapping Studio, local DOCX review and presentation export."""
from __future__ import annotations
import io, math, re, json, os, sys
from edx_header import recognize as recognize_header, find_scale as find_edax_scale
from dataclasses import dataclass, field
from pathlib import Path
import tkinter as tk
from tkinter import ttk, filedialog, messagebox, colorchooser, simpledialog
from PIL import Image, ImageTk, ImageDraw, ImageFont, ImageOps, ImageEnhance
import numpy as np
from docx import Document
from docx.oxml.ns import qn
from docx.table import Table
from docx.text.paragraph import Paragraph
from pptx import Presentation
from pptx.util import Inches, Pt
from pptx.dml.color import RGBColor
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR
from pptx.enum.shapes import MSO_SHAPE_TYPE
import tkinter.font as tkfont

SYMBOLS=set('H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og'.split())
PALETTE=['#EF5350','#43D17B','#36A9FF','#FFD54F','#D66BFF','#28D8D8','#FF914D','#F5F5F5']
ELEMENT_COLORS={'C':'#36A9FF','N':'#43D17B','O':'#EF5350','Zr':'#D66BFF','Mo':'#FF914D','S':'#FFD54F','Br':'#28D8D8','Fe':'#FF6D96'}
NAVY='#172337'; BLUE='#284970'; BG='#EDF1F6'

def flatten_image(im):
    rgba=im.convert('RGBA')
    bg=Image.new('RGBA',rgba.size,'white'); bg.alpha_composite(rgba)
    return bg.convert('RGB')


def report_sample(p):
    anchors=p._p.xpath('.//wp:anchor')
    boxes=[]
    for a in anchors:
        t=' '.join((x.text or '') for x in a.xpath('.//w:t')).strip()
        coords=a.xpath('.//wp:posOffset')
        if t and len(coords)>=2:
            try: boxes.append((int(coords[0].text),int(coords[1].text),t))
            except (TypeError,ValueError): pass
    for x,y,t in boxes:
        if re.fullmatch(r'Sample Name\s*:',t,re.I):
            candidates=[(abs(yy-y),xx,tt) for xx,yy,tt in boxes if xx>x and abs(yy-y)<100000 and tt!=t]
            if candidates: return min(candidates)[2]
    return None


def ordered_blips(p):
    def key(b):
        a=b
        while a is not None and a.tag.split('}')[-1] not in ('anchor','inline'): a=a.getparent()
        if a is not None:
            xy=list(a.iter(qn('wp:posOffset')))
            if len(xy)>=2:
                try: return (round(int(xy[1].text)/100000),int(xy[0].text))
                except (TypeError,ValueError): pass
        return (0,0)
    return sorted(p._p.xpath('.//a:blip'),key=key)

@dataclass
class Map:
    data: bytes
    sample: str='Unassigned'
    label: str='Unclassified'
    kind: str='Review'
    color: str='#43D17B'
    channel: str='Max RGB'
    crop: tuple[int,int,int,int]|None=None
    nm_px: float|None=None
    bar_nm: float=1000
    bar_color: str='White'
    bar_position: str='Bottom left'
    original: str=''
    included: bool=True
    recolor: bool=True
    dark_signal: bool=False
    scale_proposal: tuple|None=None
    auto_scale: bool=False
    brightness: float=100.0
    contrast: float=100.0
    label_pct: float=7.0
    scale_pct: float=5.0
    thickness_pct: float=1.2
    show_label: bool=True
    show_scale: bool=True
    def image(self):
        with Image.open(io.BytesIO(self.data)) as im:
            return flatten_image(ImageOps.exif_transpose(im))
    def dimensions(self):
        with Image.open(io.BytesIO(self.data)) as im: return im.size

@dataclass
class Report:
    maps: list[Map]=field(default_factory=list)
    tables: list[tuple[str,list[list[str]]]]=field(default_factory=list)
    notes: list[str]=field(default_factory=list)


def classify(s):
    s=s.strip()
    if re.search(r'\b(SEM|BSE|SE image|electron image|micrograph)\b',s,re.I): return 'SEM','SEM image'
    if re.search(r'\b(combined|overlay|composite|all elements)\b',s,re.I): return 'Composite','Combined map'
    m=re.fullmatch(r'(?:element\s*[:=-]?\s*)?([A-Z][a-z]?)(?:\s*[- ]?\s*(?:K|L|M)(?:α|β|a|b|\d+)?)?(?:\s+(?:map|mapping))?',s)
    if m and m[1] in SYMBOLS: return 'Element',m[1]
    return 'Review','Unclassified'


def read_docx(path):
    doc=Document(path); out=Report(); sample=Path(path).stem; caption=''; seen=0
    out.notes.append('Image and sample assignments are suggestions. Word display cropping/rotation is not reproduced; review the extracted original raster. Header/footer and unsupported vector or linked images are not imported.')
    def paragraph(p,context=''):
        nonlocal sample,caption,seen
        t=p.text.strip(); style=p.style.name if p.style else ''
        declared=report_sample(p)
        if declared: sample=declared; caption=''
        match=re.match(r'^(?:sample(?:\s+(?:name|id))?|specimen)\s*[:=]\s*(.+)$',t,re.I)
        if match: sample=match[1].strip(); caption=''
        elif t and style.startswith('Heading') and classify(t)[0]=='Review' and not re.search(r'EDX|EDS|report|analysis|results|composition|quantification',t,re.I):
            sample=t; caption=''
        elif t: caption=t
        for blip in ordered_blips(p):
            rid=blip.get(qn('r:embed'))
            if not rid: out.notes.append('Linked image skipped (no embedded data).'); continue
            try:
                part=p.part.related_parts[rid]; data=part.blob
                with Image.open(io.BytesIO(data)) as im: im.verify()
            except Exception as e: out.notes.append(f'Image {rid} skipped: {e}'); continue
            seen+=1; kind,label=classify(t or context or caption)
            if kind=='Review': label=f'Image {seen}'
            mp=Map(data,sample,label,kind,PALETTE[(seen-1)%len(PALETTE)],original=(t or context or caption)[:240])
            try:
                meta=infer_image_metadata(mp.image())
                if meta.get('sample') and mp.sample=='Unassigned': mp.sample=meta['sample']
                if meta.get('kind') and mp.kind=='Review': mp.kind=meta['kind']; mp.label=meta['label']
                if meta.get('element'):
                    mp.kind='Element'; mp.label=meta['element']
                    if meta.get('ocr'): mp.original=((mp.original + ' | ' if mp.original else '') + 'OCR: ' + meta['ocr'])[:240]
            except Exception:
                pass
            if mp.kind=='Element':
                mp.color=next((x.color for x in out.maps if x.kind=='Element' and x.label==mp.label), ELEMENT_COLORS.get(mp.label, next((c for c in PALETTE if c not in {x.color for x in out.maps if x.kind=='Element'}),mp.color)))
            mp.recolor=mp.kind=='Element'
            if mp.kind!='Spectrum':
                try:mp.scale_proposal=find_edax_scale(mp.image())
                except Exception:pass
            prepare_map(mp)
            out.maps.append(mp)
            if mp.kind=='Review': out.notes.append(f'{mp.sample}: {mp.label} needs manual image type/element confirmation.')
    for node in doc.element.body.iterchildren():
        if node.tag==qn('w:p'): paragraph(Paragraph(node,doc))
        elif node.tag==qn('w:tbl'):
            table=Table(node,doc); rows=[]; has_image=False; visited=set()
            for row in table.rows:
                vals=[]
                for cell in row.cells:
                    vals.append(cell.text.strip())
                    if cell._tc in visited: continue
                    visited.add(cell._tc)
                    for p in cell.paragraphs:
                        if p._p.xpath('.//a:blip'): has_image=True
                        paragraph(p,cell.text.strip())
                rows.append(vals)
            if not has_image and any(any(v for v in row) for row in rows): out.tables.append((sample,rows))
            elif has_image: out.notes.append('Image-layout table imported as images; any composition values mixed into it must be reviewed manually.')
    return out


def spatial(m):
    return m.kind in ('SEM','Element','Composite','Review')

def prepare_map(m):
    """Only crop when a bright EDAX header/footer and field bounds agree."""
    if not spatial(m):return
    im=m.image(); a=np.asarray(im); h,w=a.shape[:2]
    if not m.scale_proposal:return
    val,unit,line=m.scale_proposal
    dark=a.max(axis=2)<225
    # Field is a contiguous dark rectangle, separated from header/footer by white rows.
    def runs(mask):
        e=np.flatnonzero(np.diff(np.r_[False,mask,False].astype(np.int8)))
        return list(zip(e[::2],e[1::2]))
    rr=runs(dark[:,int(w*.05):int(w*.70)].mean(axis=1)>.65)
    rr=[(int(y),int(z)) for y,z in rr if y<=h*.09 and z>=h*.85 and z<line[1]]
    if not rr:return
    y,z=max(rr,key=lambda v:v[1]-v[0]); cc=runs(dark[y:z].mean(axis=0)>.75)
    cc=[(int(x),int(t)) for x,t in cc if 1<x<w*.04 and t-x>w*.65]
    if not cc:return
    x,t=max(cc,key=lambda v:v[1]-v[0]);
    if not (.95<(t-x)/(z-y)<1.6):return
    m.crop=(x,y,t,z)
    if val and unit in ('nm','µm','mm'):
        length=float(val)*{'nm':1,'µm':1000,'mm':1e6}[unit]; dist=math.dist(line[:2],line[2:])
        if math.isfinite(length) and length>0 and 0.06*(t-x)<dist<.65*(t-x):
            m.nm_px=length/dist;m.bar_nm=length;m.auto_scale=True

def scale_state(m):
    if not m.included:return 'Excluded'
    if not spatial(m):return 'N/A'
    if m.nm_px:return 'Auto' if m.auto_scale else 'OK'
    return 'Verify'

def parse_scale_label(text):
    # Reject multiple distinct values; never treat an OCR or caption suggestion as calibration.
    found=[]
    for value,unit in re.findall(r'(?<![\w.])(\d+(?:[.,]\d+)?)\s*(nm|[µμu]m|mm)\b',text):
        val=value.replace(',','.'); u='µm' if unit in ('um','μm','µm') else unit
        if float(val)>0 and (val,u) not in found:found.append((val,u))
    return found[0] if len(found)==1 else None



def infer_image_metadata(im):
    w,h=im.size
    if w/h>2.0:
        a=np.asarray(im.resize((160,80)))
        if np.mean(np.min(a,axis=2)>220)>.55:
            return {'kind':'Spectrum','label':'EDX spectrum','element':None,'sample':None,'ocr':'Wide chart / light background'}
    match=recognize_header(im)
    if match:return match
    return {'kind':None,'label':None,'element':None,'sample':None,'ocr':''}


def suggest_line(im):
    """Find long near-white or near-black horizontal runs near bottom corners; proposal only."""
    a=np.asarray(im.convert('L')); h,w=a.shape
    best=None
    for y in range(int(h*.72),max(int(h*.72)+1,int(h*.99))):
        row=a[y]
        for mask in (row>=245,row<=10):
            edges=np.flatnonzero(np.diff(np.r_[False,mask,False].astype(np.int8)))
            for x1,x2 in zip(edges[::2],edges[1::2]):
                n=x2-x1
                if not (.045*w<=n<=.45*w) or not (x1<.45*w or x2>.55*w): continue
                if y<3 or y>=h-3: continue
                contrast=abs(float(row[x1:x2].mean())-float(a[y-3:y+4:6,x1:x2].mean()))
                score=n*contrast
                if contrast>35 and (best is None or score>best[0]): best=(score,(int(x1),y,int(x2-1),y))
    return best[1] if best else None


def font(size):
    # Matplotlib ships a scalable font on all supported platforms, including frozen builds.
    from matplotlib import get_data_path
    size=max(1,int(size))
    candidates=(Path(get_data_path())/'fonts'/'ttf'/'DejaVuSans-Bold.ttf',
                Path(os.environ.get('WINDIR',r'C:\Windows'))/'Fonts'/'arialbd.ttf',
                '/System/Library/Fonts/Supplemental/Arial Bold.ttf','DejaVuSans-Bold.ttf')
    for name in candidates:
        try:return ImageFont.truetype(str(name),size)
        except OSError:pass
    # Recent Pillow ships a scalable default; never silently use a fixed-size font.
    try:return ImageFont.load_default(size=size)
    except TypeError:raise RuntimeError('No scalable font available. Reinstall AiSight dependencies.')


def render(m:Map, limit=None, original=False, ppt=False):
    im=m.image()
    if original:
        if limit:im.thumbnail((limit,limit),Image.Resampling.LANCZOS)
        return im
    if m.crop: im=im.crop(m.crop)
    full_width=im.width
    if limit: im.thumbnail((limit,limit),Image.Resampling.LANCZOS)
    ratio=im.width/full_width
    should_recolor = m.recolor and m.kind in ('Element','Review')
    if should_recolor:
        a=np.asarray(im,dtype=np.uint8)
        if m.channel=='Max RGB': v=a.max(axis=2)
        elif m.channel=='Luminance': v=np.asarray(im.convert('L'))
        else: v=a[:,:,{'Red':0,'Green':1,'Blue':2}[m.channel]]
        if m.dark_signal: v=255-v
        rgb=np.array([int(m.color[i:i+2],16) for i in (1,3,5)],dtype=np.uint16)
        result=((v.astype(np.uint16)[:,:,None]*rgb[None,None,:]+127)//255).astype(np.uint8)
        if not m.crop:
            # EDAX report margins are outside the field of view; preserve neutral text and frames.
            h,w=a.shape[:2]; neutral=(a.max(axis=2).astype(int)-a.min(axis=2).astype(int))<8
            border=np.zeros((h,w),dtype=bool); border[:round(h*.04)]=True; border[round(h*.93):]=True; border[:,round(w*.80):]=True
            preserve=neutral & border; result[preserve]=a[preserve]
        im=Image.fromarray(result,'RGB')
    if spatial(m):
        if m.brightness != 100: im=ImageEnhance.Brightness(im).enhance(m.brightness/100)
        if m.contrast != 100: im=ImageEnhance.Contrast(im).enhance(m.contrast/100)
    if not ppt and m.crop and m.show_label and m.kind=='Element':
        d=ImageDraw.Draw(im); fg='white' if m.bar_color=='White' else 'black'; d.text((round(im.width*.045),round(im.width*.035)),m.label,font=font(max(12,round(im.width*m.label_pct/100))),fill=fg,stroke_width=1,stroke_fill='black' if fg=='white' else 'white')
    if m.show_scale and m.nm_px is not None and spatial(m):
        w,h=im.size; px=m.bar_nm/m.nm_px*ratio
        if px>0 and px<=w*.88:
            d=ImageDraw.Draw(im); margin=max(4,round(w*.045));
            thick=max(2,round(w*m.thickness_pct/100)); f=font(max(10,round(w*m.scale_pct/100)))
            x=margin if m.bar_position=='Bottom left' else w-margin-px; y=h-margin-thick
            val=m.bar_nm; label=f'{val/1000:g} µm' if val>=1000 else f'{val:g} nm'
            fg='white' if m.bar_color=='White' else 'black'; stroke='black' if fg=='white' else 'white'
            d.line((x,y,x+px,y),fill=stroke,width=thick+2*max(1,thick//5))
            d.line((x,y,x+px,y),fill=fg,width=thick)
            if not ppt: d.text((x+px/2,y-thick-2),label,font=f,fill=fg,anchor='ms',stroke_width=max(1,thick//4),stroke_fill=stroke)
    return im


def presentation_table(data):
    """Keep the full original report in the editor; extract only named composition columns for slides."""
    for i,row in enumerate(data):
        keys=[re.sub(r'[^a-z%]','',str(v).lower()) for v in row]
        if 'element' not in keys:continue
        wt=next((j for j,k in enumerate(keys) if k in ('wt%','weight%','wtpercent','weightpercent')),None)
        at=next((j for j,k in enumerate(keys) if k in ('at%','atomic%','atpercent','atomicpercent')),None)
        if wt is None or at is None:continue
        ix=keys.index('element'); result=[['Element','Weight %','Atomic %']]
        for r in data[i+1:]:
            if len(r)>max(ix,wt,at) and str(r[ix]).strip():result.append([r[ix],r[wt],r[at]])
        return result
    return data


def export_ppt(report,path):
    """Large native slides; scale line embedded in raster, labels native editable text."""
    prs=Presentation(); prs.slide_width=Inches(13.333); prs.slide_height=Inches(7.5)
    def text(slide,x,y,w,h,t,size=14,bold=False,color='172337',center=False):
        box=slide.shapes.add_textbox(Inches(x),Inches(y),Inches(w),Inches(h)); tf=box.text_frame; tf.clear(); tf.word_wrap=False
        tf.margin_left=tf.margin_right=tf.margin_top=tf.margin_bottom=0
        tf.vertical_anchor=MSO_ANCHOR.MIDDLE
        p=tf.paragraphs[0]; p.text=str(t); p.font.name='Arial'; p.font.size=Pt(size); p.font.bold=bold; p.font.color.rgb=RGBColor.from_string(color)
        if center:p.alignment=PP_ALIGN.CENTER
        return box
    def newslide(sample,subtitle):
        slide=prs.slides.add_slide(prs.slide_layouts[6]); slide.background.fill.solid(); slide.background.fill.fore_color.rgb=RGBColor(255,255,255)
        title=text(slide,.35,.15,12.63,.43,sample,22,True);title.text_frame.word_wrap=True
        text(slide,.35,.65,12.63,.32,subtitle,16,True)
        text(slide,.35,7.15,12.63,.22,'EDX images: display colors and intensity may be adjusted; reported composition unchanged.',9)
        return slide
    def picture(slide,m,x,y,w,h):
        im=render(m,limit=2200,ppt=True); factor=min(w/im.width,h/im.height); iw=im.width*factor; ih=im.height*factor; x+=(w-iw)/2; y+=(h-ih)/2
        buf=io.BytesIO();im.save(buf,format='PNG');buf.seek(0)
        slide.shapes.add_picture(buf,Inches(x),Inches(y),Inches(iw),Inches(ih))
        fg='FFFFFF' if m.bar_color=='White' else '000000'
        if m.kind=='Element' and m.crop and m.show_label:
            fs=max(10,iw*72*m.label_pct/100); box=text(slide,x+iw*.045,y+iw*.035,iw*.55,fs/72*1.25,m.label,fs,True,fg);box.name='Editable element label'
        if spatial(m) and m.show_scale and m.nm_px:
            ow=m.crop[2]-m.crop[0] if m.crop else m.dimensions()[0]; px=m.bar_nm/m.nm_px*im.width/ow
            if 0<px<=im.width*.88:
                margin=max(4,round(im.width*.045)); thick=max(2,round(im.width*m.thickness_pct/100)); bx=margin if m.bar_position=='Bottom left' else im.width-margin-px; by=im.height-margin-thick
                fs=max(9,iw*72*m.scale_pct/100); bw=min(iw,max(px*factor,fs/72*4)); cx=x+(bx+px/2)*factor; lx=max(x,min(cx-bw/2,x+iw-bw)); ly=max(y,y+(by-thick-2)*factor-fs/72*1.15)
                label=f'{m.bar_nm/1000:g} µm' if m.bar_nm>=1000 else f'{m.bar_nm:g} nm'
                box=text(slide,lx,ly,bw,fs/72*1.15,label,fs,True,fg,True);box.name='Editable scale label (keep value unchanged)'
        return slide
    samples=list(dict.fromkeys(m.sample for m in report.maps if m.included))
    for sample in samples:
        maps=[m for m in report.maps if m.sample==sample and m.included]; tables=[presentation_table(t) for s,t in report.tables if s==sample and t]
        images=[m for m in maps if m.kind!='Spectrum']; spectra=[m for m in maps if m.kind=='Spectrum']
        for start in range(0,len(images),4):
            group=images[start:start+4]; slide=newslide(sample,f'SEM / elemental maps  •  {start//4+1} of {math.ceil(len(images)/4)}')
            cols=2 if len(group)>1 else 1; rows=math.ceil(len(group)/cols); cw=12.63/cols; ch=5.95/rows
            for i,m in enumerate(group):
                x=.35+(i%cols)*cw;y=1.02+(i//cols)*ch
                text(slide,x+.06,y,cw-.12,.28,m.label,15,True)
                picture(slide,m,x+.10,y+.32,cw-.20,ch-.42)
        for m in spectra:
            slide=newslide(sample,m.label);picture(slide,m,.5,1.1,12.33,5.85)
        for data in tables:
            if not data:continue
            for start in range(1,max(2,len(data)),12):
                chunk=[data[0]]+data[start:start+12]; slide=newslide(sample,'Reported composition'); n=len(chunk); nc=max(map(len,chunk)); rh=min(.58,5.6/n)
                tab=slide.shapes.add_table(n,nc,Inches(.65),Inches(1.15),Inches(12.03),Inches(n*rh)).table
                for r,row in enumerate(chunk):
                    tab.rows[r].height=Inches(rh)
                    for c in range(nc):
                        cell=tab.cell(r,c);cell.text=str(row[c]) if c<len(row) else '';cell.fill.solid();cell.fill.fore_color.rgb=RGBColor.from_string('284970' if r==0 else ('EDF1F6' if r%2 else 'FFFFFF'))
                        for par in cell.text_frame.paragraphs:
                            par.font.name='Arial';par.font.size=Pt(min(21, max(9, int(75/nc)),int(rh*38)));par.font.bold=r==0;par.font.color.rgb=RGBColor.from_string('FFFFFF' if r==0 else '172337')
    if not samples:raise ValueError('No included images.')
    prs.save(path)


class Studio:
    def __init__(self,root,host=None,on_back=None):
        self.root=root; self.host=host or root; self.report=Report(); self.index=None; self.photo=None; self.original_photo=None; self.pick=None; self.points=[]; self.display=None; self.busy=False
        if host is None:root.title('AiSight | SEM–EDX Mapping Studio'); root.geometry(f'{min(1500,root.winfo_screenwidth()-30)}x{min(900,root.winfo_screenheight()-70)}'); root.minsize(850,600); root.configure(bg=BG)
        from aisight_theme import apply_theme,build_header,set_app_icon,FONTS,C,visible_scale_style
        if host is None:apply_theme(root); set_app_icon(root)
        visible_scale_style(root,'EDX.Horizontal.TScale')
        self.header=build_header(self.host,'SEM / EDX Mapping Studio','Element maps & composition',actions=[('+ Import Word',self.open_doc),('Add images',self.open_images),('Export PowerPoint',self.export),('← SEM / TEM',on_back or root.destroy)])
        pane=ttk.Panedwindow(self.host,orient='horizontal'); pane.pack(fill='both',expand=True,padx=7,pady=7)
        left=ttk.Frame(pane,width=270,padding=7,style='Card.TFrame'); middle=ttk.Frame(pane,width=650,padding=7,style='Card.TFrame'); right=ttk.Frame(pane,width=335,padding=7,style='Card.TFrame');pane.add(left,weight=0);pane.add(middle,weight=3);pane.add(right,weight=0)
        for panel in (left,middle,right):panel.pack_propagate(False)
        initialized=[False]
        def split(e=None):
            width=pane.winfo_width()
            if width<650 or initialized[0]:return
            initialized[0]=True;l=min(300,max(220,int(width*.21)));r=min(350,max(280,int(width*.26)));pane.sashpos(0,l);pane.sashpos(1,width-r)
        pane.bind('<Configure>',split,add='+');root.after_idle(split)
        ttk.Label(left,text='Images / samples',style='CardTitle.TLabel').pack(anchor='w',pady=(0,5))
        ttk.Label(left,text='Select a map to edit or review.',style='Hint.TLabel',wraplength=230).pack(anchor='w',pady=(0,5))
        treeframe=ttk.Frame(left);treeframe.pack(fill='both',expand=True)
        self.tree=ttk.Treeview(treeframe,columns=('sample','label','state'),show='headings',selectmode='extended',height=15)
        for c,t,w in [('sample','Sample',100),('label','Element',95),('state','Scale',58)]:self.tree.heading(c,text=t); self.tree.column(c,width=w,minwidth=45)
        scrolltree=ttk.Scrollbar(treeframe,orient='vertical',command=self.tree.yview);self.tree.configure(yscrollcommand=scrolltree.set);scrolltree.pack(side='right',fill='y');self.tree.pack(side='left',fill='both',expand=True);self.tree.bind('<<TreeviewSelect>>',self.select)
        ttk.Button(left,text='Rename / assign selected image',command=self.assign).pack(fill='x',pady=3)
        ttk.Button(left,text='Assign selected images to sample…',command=self.batch_sample).pack(fill='x',pady=3)
        ttk.Button(left,text='Review / confirm suggested scales…',command=self.confirm_scales,style='Accent.TButton').pack(fill='x',pady=3)
        ttk.Button(left,text='Composition tables…',command=self.table_editor).pack(fill='x',pady=3)
        ttk.Button(left,text='Review import notes…',command=self.notes).pack(fill='x',pady=3)
        self.info=tk.StringVar(value='Import a Word report or images.'); ttk.Label(left,textvariable=self.info,wraplength=280).pack(fill='x',pady=8)
        # Comparison is lightweight: one raster preview at a time.
        top=ttk.Frame(middle); top.pack(fill='x'); self.view=tk.StringVar(value='Styled');
        self.view_buttons={}
        for t in ['Original','Styled','Side by side','Sample layout']:
            b=ttk.Button(top,text=t,command=lambda t=t:(self.view.set(t),self.preview()),style='EDX.View.TButton');b.pack(side='left',padx=(0,3));self.view_buttons[t]=b
        self.view.trace_add('write',lambda *_:self.update_view_buttons())
        self.canvas=tk.Canvas(middle,bg='#F0F4F9',highlightthickness=1,highlightbackground='#B6C5D7'); self.canvas.pack(fill='both',expand=True); self.canvas.bind('<Button-1>',self.canvas_click); self.canvas.bind('<Configure>',self.resize); self.resize_id=None
        self.status=tk.StringVar(value='Select an image.'); ttk.Label(middle,textvariable=self.status,wraplength=600).pack(fill='x',pady=5)
        # Scrollable editor.
        ttk.Label(right,text='Map settings',style='CardTitle.TLabel').pack(anchor='w',pady=(0,5))
        self.settings_book=ttk.Notebook(right);self.settings_book.pack(fill='both',expand=True)
        self.forms={};pages={}
        for title in ('Image / color','Scale','Style / crop'):
            page=ttk.Frame(self.settings_book);self.settings_book.add(page,text=title)
            sc=tk.Canvas(page,bg=BG,highlightthickness=0,width=300);sy=ttk.Scrollbar(page,orient='vertical',command=sc.yview);sc.configure(yscrollcommand=sy.set);sy.pack(side='right',fill='y');sc.pack(side='left',fill='both',expand=True)
            form=ttk.Frame(sc);win=sc.create_window((0,0),window=form,anchor='nw');form.bind('<Configure>',lambda e,sc=sc:sc.configure(scrollregion=sc.bbox('all')));sc.bind('<Configure>',lambda e,sc=sc,win=win:sc.itemconfigure(win,width=e.width));self.forms[title]=form;pages[title]=sc
        def bind_scroll(w,sc):
            def scroll(e):
                sc.yview_scroll(-1 if (getattr(e,'delta',0)>0 or getattr(e,'num',0)==4) else 1,'units');return 'break'
            for event in ('<MouseWheel>','<Button-4>','<Button-5>'):w.bind(event,scroll,add='+')
            for ch in w.winfo_children():bind_scroll(ch,sc)
        self.vars={};self.form=self.forms['Image / color']
        def group(title):
            tab='Scale' if title=='Calibrated scale bar' else 'Style / crop' if title in ('Publication styling','Crop / export') else 'Image / color'
            f=ttk.Labelframe(self.forms[tab],text=title,padding=7);f.pack(fill='x',padx=3,pady=4);return f
        def entry(f,key,label,default,choices=None):
            ttk.Label(f,text=label).pack(anchor='w'); v=tk.StringVar(value=default); self.vars[key]=v
            w=ttk.Combobox(f,textvariable=v,values=choices,state='readonly') if choices else ttk.Entry(f,textvariable=v); w.pack(fill='x',pady=(0,5)); return w
        def check(f,key,label,default):
            v=tk.BooleanVar(value=default); self.vars[key]=v; ttk.Checkbutton(f,text=label,variable=v).pack(anchor='w')
        g=group('Image and element'); entry(g,'sample','Sample name','Unassigned'); entry(g,'label','Image / element label',''); entry(g,'kind','Type','Review',['Review','SEM','Element','Composite','Spectrum','Other']); check(g,'included','Include in export',True); ttk.Button(g,text='Auto-detect from image header',command=self.auto_detect_current).pack(fill='x',pady=(0,3)); ttk.Button(g,text='Apply image assignment',command=self.apply).pack(fill='x')
        g=group('Map color (display only)'); entry(g,'color','Color (#RRGGBB)','#43D17B'); ttk.Button(g,text='Choose element color…',command=self.choose_color).pack(fill='x'); ttk.Button(g,text='Use color for same element…',command=self.same_color).pack(fill='x',pady=2); entry(g,'channel','Source intensity channel','Max RGB',['Max RGB','Luminance','Red','Green','Blue']); check(g,'recolor','Recolor map (also unidentified maps)',True); check(g,'dark_signal','Dark signal on light background',False); ttk.Button(g,text='Apply color / update preview',command=self.apply_color,style='Accent.TButton').pack(fill='x',pady=3)
        g=group('Calibrated scale bar'); entry(g,'scale_value','Original scale length','1'); entry(g,'scale_unit','Original scale unit','µm',['nm','µm','mm']); ttk.Button(g,text='Suggest original scale line',command=self.suggest).pack(fill='x'); ttk.Button(g,text='Read EDAX scale label',command=self.read_scale_text).pack(fill='x',pady=2); ttk.Button(g,text='Click both ends of original scale',command=lambda:self.start_pick('scale')).pack(fill='x',pady=3); ttk.Button(g,text='Set calibration from selected line',command=self.calibrate).pack(fill='x'); entry(g,'bar_nm','New bar length (nm)','1000'); entry(g,'bar_color','Bar color','White',['White','Black']); entry(g,'bar_position','Bar position','Bottom left',['Bottom left','Bottom right']); ttk.Button(g,text='Copy scale to same-field images…',command=self.copy_scale).pack(fill='x'); ttk.Button(g,text='Clear calibration',command=self.clear_scale).pack(fill='x',pady=3)
        g=group('Publication styling'); entry(g,'label_pct','Element font (% image width)','7'); entry(g,'scale_pct','Scale font (% image width)','5'); entry(g,'thickness_pct','Scale thickness (% image width)','1.2'); check(g,'show_label','Show element symbol',True); check(g,'show_scale','Show scale bar',True); ttk.Button(g,text='Apply publication styling',command=self.apply).pack(fill='x'); ttk.Button(g,text='Apply styling to all maps',command=self.apply_all_style).pack(fill='x'); ttk.Button(g,text='Auto crop selected',command=self.auto_crop).pack(fill='x')
        g=group('Crop / export'); ttk.Button(g,text='Crop to image area (two corners)',command=lambda:self.start_pick('crop')).pack(fill='x'); ttk.Button(g,text='Reset crop (full original)',command=self.reset_crop).pack(fill='x',pady=3); ttk.Button(g,text='Apply / update preview',command=self.apply).pack(fill='x'); ttk.Button(g,text='Export selected map (PNG)',command=self.export_image).pack(fill='x',pady=3)
        quick=ttk.Labelframe(middle,text='Publication styling  •  selected map',padding=8)
        quick.pack(fill='x',before=self.canvas,pady=(4,4))
        self.live_vars={};self.live_values={};self.live_id=None
        for i,(key,title,lo,hi,initial) in enumerate([('label_pct','Element font (% width)',1,20,7),('scale_pct','Scale font (% width)',1,15,5),('brightness','Brightness (%)',25,250,100),('contrast','Contrast (%)',25,250,100)]):
            f=ttk.Frame(quick);f.grid(row=i//2,column=i%2,sticky='ew',padx=5,pady=2);quick.columnconfigure(i%2,weight=1)
            v=tk.DoubleVar(value=initial);self.live_vars[key]=v;value=tk.StringVar(value=str(initial));self.live_values[key]=value
            row=ttk.Frame(f);row.pack(fill='x');ttk.Label(row,text=title).pack(side='left');ttk.Label(row,textvariable=value,width=5,anchor='e',style='Readout.TLabel').pack(side='right')
            ttk.Scale(f,from_=lo,to=hi,variable=v,style='EDX.Horizontal.TScale',command=lambda val,k=key:self.live_adjust(k,val)).pack(fill='x',expand=True,pady=(1,3))
        colors=ttk.Frame(quick);colors.grid(row=2,column=0,columnspan=2,sticky='ew',pady=3)
        ttk.Label(colors,text='Map color').pack(side='left',padx=4)
        self.swatches={}
        for color in PALETTE:
            b=tk.Button(colors,bg=color,activebackground=color,width=2,relief='flat',bd=1,highlightthickness=1,highlightbackground='#b9c8db',command=lambda c=color:self.quick_color(c));b.pack(side='left',padx=2);self.swatches[color]=b
        ttk.Button(colors,text='Custom…',command=self.choose_color).pack(side='left',padx=4)
        ttk.Button(colors,text='Reset B/C',command=self.reset_tone).pack(side='right')
        self.ui_size=tk.StringVar(value='Standard');ui=ttk.Combobox(top,textvariable=self.ui_size,values=['Compact','Standard','Large','Extra large'],state='readonly',width=10);ui.pack(side='right');ui.bind('<<ComboboxSelected>>',lambda e:self.change_ui_font())
        ttk.Label(top,text='Text size').pack(side='right',padx=3)
        family=FONTS.get('ui',('TkDefaultFont',10))[0]
        self.edx_font=tkfont.Font(root=root,family=family,size=11);self.edx_bold=tkfont.Font(root=root,family=family,size=11,weight='bold')
        self.change_ui_font();self.update_view_buttons()
        for title,form in self.forms.items():bind_scroll(form,pages[title])
        root.after_idle(self.preview)
        if host is None:root.protocol('WM_DELETE_WINDOW',root.destroy)
    def update_view_buttons(self):
        for key,b in self.view_buttons.items():b.configure(style='EDX.ActiveView.TButton' if key==self.view.get() else 'EDX.View.TButton')
    def update_swatches(self):
        m=self.current()
        for c,b in self.swatches.items():
            selected=bool(m and c.lower()==m.color.lower());b.configure(relief='sunken' if selected else 'flat',bd=2 if selected else 1,highlightbackground='#284970' if selected else '#b9c8db')
    def change_ui_font(self):
        from aisight_theme import C
        size={'Compact':10,'Standard':11,'Large':12,'Extra large':14}[self.ui_size.get()];self.edx_font.configure(size=size);self.edx_bold.configure(size=size)
        style=ttk.Style(self.root);family=self.edx_font.actual()['family']
        for name,bg,fg in [('EDX.View.TButton','#f0f4f9','#284970'),('EDX.ActiveView.TButton','#dce7f5','#284970')]:
            style.configure(name,font=(family,size,'bold'),padding=(6,4),background=bg,foreground=fg,bordercolor='#9ab1cf',relief='raised')
            style.map(name,background=[('pressed','#c6d8ed'),('active','#e1eaf5')])
        def visit(w):
            cls=w.winfo_class()
            if cls in ('TLabel','TButton','TCheckbutton','TRadiobutton','TEntry','TCombobox','Treeview','TLabelframe'):
                try:
                    base=str(w.cget('style')) or cls
                    if base in ('EDX.View.TButton','EDX.ActiveView.TButton'):return
                    if base.startswith('EDX.'):base=base[4:]
                    name='EDX.'+base
                    if base=='Header.TLabel':font_value=(family,size+4,'bold')
                    elif base=='HeaderSub.TLabel':font_value=(family,max(9,size-1))
                    elif base.startswith('Header') and cls=='TButton':font_value=(family,max(9,size-1),'bold')
                    elif base=='CardTitle.TLabel':font_value=(family,size+1,'bold')
                    elif base in ('Hint.TLabel','Status.TLabel'):font_value=(family,max(9,size-1))
                    else:font_value=self.edx_bold if base in ('Accent.TButton','TLabelframe','Readout.TLabel') else self.edx_font
                    style.configure(name,font=font_value)
                    # Copy role colours explicitly, preserving the SEM navy header and card palette.
                    if base.startswith('Header') and cls=='TLabel':style.configure(name,background=C['header'],foreground=C['header_text'] if base=='Header.TLabel' else C['header_muted'])
                    if cls=='Treeview':style.configure(name,rowheight=size+14);style.configure(name+'.Heading',font=(family,size,'bold'))
                    if cls=='TLabelframe':style.configure(name+'.Label',font=(family,size,'bold'),foreground='#284970')
                    w.configure(style=name)
                    if cls=='TLabel':w.configure(font=font_value)
                    if cls in ('TEntry','TCombobox'):w.configure(font=self.edx_font)
                except tk.TclError:pass
            for ch in w.winfo_children():visit(ch)
        visit(self.host)
        style.configure('EDX.TNotebook.Tab',font=(family,size,'bold'),padding=(6,5));self.settings_book.configure(style='EDX.TNotebook')
        self.update_view_buttons()
    def sync_live(self):
        m=self.current()
        if m and hasattr(self,'live_vars'):
            for k,v in self.live_vars.items():v.set(getattr(m,k));self.live_values[k].set(f'{getattr(m,k):g}')
            self.update_swatches()
    def live_adjust(self,key,value):
        m=self.current()
        if not m:return
        v=round(float(value),1);setattr(m,key,v);self.live_values[key].set(f'{v:g}')
        if key in self.vars:self.vars[key].set(v)
        if self.view.get()=='Original' and not self.pick:self.view.set('Styled')
        if self.live_id:self.root.after_cancel(self.live_id)
        self.live_id=self.root.after(100,self.live_preview)
    def live_preview(self):
        self.live_id=None;self.preview()
    def reset_tone(self):
        if self.current():
            self.current().brightness=self.current().contrast=100;self.sync_live();self.preview()
    def quick_color(self,color):
        if self.current():self.vars['color'].set(color);self.apply_color(force=True)
    def current(self):return self.report.maps[self.index] if self.index is not None else None
    def error(self,e):messagebox.showerror('SEM–EDX Studio',str(e),parent=self.root)
    def open_doc(self):
        paths=filedialog.askopenfilenames(filetypes=[('Word document','*.docx')]);
        if not paths:return
        try:
            r=Report()
            for p in paths:
                item=read_docx(p)
                for m in item.maps:
                    if m.kind=='Element':
                        prior=next((x for x in self.report.maps+r.maps if x.kind=='Element' and x.label==m.label),None)
                        if prior:m.color=prior.color
                r.maps.extend(item.maps); r.tables.extend(item.tables); r.notes.extend(item.notes)
            self.report.maps.extend(r.maps); self.report.tables.extend(r.tables); self.report.notes.extend(r.notes); self.refresh(); self.info.set(f'{len(r.maps)} images, {len(r.tables)} tables imported. Review all sample / element assignments.');
            if not r.maps:messagebox.showwarning('Import','No supported embedded images found. Export images separately if needed.')
        except Exception as e:self.error(e)
    def open_images(self):
        paths=filedialog.askopenfilenames(filetypes=[('Images','*.png *.jpg *.jpeg *.tif *.tiff *.bmp'),('All files','*')]);
        for p in paths:
            try:
                data=Path(p).read_bytes(); kind,label=classify(Path(p).stem); m=Map(data,label=label if kind!='Review' else Path(p).stem,kind=kind,color=PALETTE[len(self.report.maps)%len(PALETTE)],original=Path(p).name); m.dimensions()
                try:
                    meta=infer_image_metadata(m.image())
                    if meta.get('sample') and m.sample=='Unassigned': m.sample=meta['sample']
                    if meta.get('kind') and m.kind=='Review': m.kind=meta['kind']; m.label=meta['label']
                    if meta.get('element'):
                        m.kind='Element'; m.label=meta['element']
                        if meta.get('ocr'): m.original=((m.original + ' | ' if m.original else '') + 'OCR: ' + meta['ocr'])[:240]
                except Exception:
                    pass
                m.recolor=m.kind=='Element'
                if m.kind!='Spectrum':
                    try:m.scale_proposal=find_edax_scale(m.image())
                    except Exception:pass
                prepare_map(m)
                self.report.maps.append(m)
            except Exception as e:self.error(e)
        self.refresh()
    def refresh(self):
        prev=self.index; self.tree.delete(*self.tree.get_children())
        for i,m in enumerate(self.report.maps):self.tree.insert('','end',iid=str(i),values=(m.sample,m.label,scale_state(m)))
        if self.report.maps:
            self.index=prev if prev is not None and prev<len(self.report.maps) else 0; self.tree.selection_set(str(self.index)); self.tree.focus(str(self.index)); self.load()
    def select(self,e=None):
        sel=self.tree.selection()
        focus=self.tree.focus(); chosen=focus if focus in sel else (sel[0] if sel else None)
        if chosen is not None and self.index!=int(chosen): self.index=int(chosen); self.load()
    def load(self):
        m=self.current(); self.pick=None; self.points=[]
        if not m:return
        for k in ('sample','label','kind','included','color','channel','recolor','dark_signal','bar_nm','bar_color','bar_position','label_pct','scale_pct','thickness_pct','show_label','show_scale'):self.vars[k].set(getattr(m,k))
        self.sync_live(); self.vars['scale_value'].set('1'); self.vars['scale_unit'].set('µm'); self.info.set(f'Source caption: {m.original or "(none)"}\n{m.dimensions()[0]} × {m.dimensions()[1]} px\n'+(f'Calibrated: {m.nm_px:.5g} nm/px' if m.nm_px else 'Scale unverified.')); self.preview()
        guess=(m.scale_proposal[:2] if m.scale_proposal and m.scale_proposal[0] else parse_scale_label(m.original))
        if guess:self.vars['scale_value'].set(guess[0]);self.vars['scale_unit'].set(guess[1]); self.status.set(('Automatically calibrated: ' if m.auto_scale else 'Scale label: ')+guess[0]+' '+guess[1]+(' — review original if needed.' if m.nm_px else ' — verify before calibration.'))
    def apply(self):
        m=self.current()
        if not m:return
        try:
            c=self.vars['color'].get(); b=float(self.vars['bar_nm'].get());
            if not re.fullmatch(r'#[0-9a-fA-F]{6}',c) or not math.isfinite(b) or b<=0:raise ValueError('Use #RRGGBB color and positive bar length.')
            for k in ('sample','label','kind','included','color','channel','recolor','dark_signal','bar_color','bar_position'):setattr(m,k,self.vars[k].get())
            m.sample=m.sample.strip() or 'Unassigned'; m.label=m.label.strip() or 'Image'
            if m.kind=='Review' and m.label in SYMBOLS: m.kind='Element'; self.vars['kind'].set('Element')
            for k,lo,hi in [('label_pct',1,20),('scale_pct',1,15),('thickness_pct',.2,5)]:
                v=float(self.vars[k].get());
                if not lo<=v<=hi:raise ValueError(f'{k}: use {lo}–{hi}')
                setattr(m,k,v)
            m.show_label=self.vars['show_label'].get();m.show_scale=self.vars['show_scale'].get()
            self.sync_live(); m.bar_nm=b; self.pick=None; self.points=[]; self.tree.item(str(self.index),values=(m.sample,m.label,scale_state(m)));
            if self.view.get()=='Original':self.view.set('Styled')
            self.preview()
        except Exception as e:self.error(e)
    def auto_crop(self):
        m=self.current()
        if m:
            old=(m.nm_px,m.bar_nm,m.auto_scale);prepare_map(m)
            if old[0]:m.nm_px,m.bar_nm,m.auto_scale=old
            self.refresh()
    def apply_all_style(self):
        self.apply(); m=self.current()
        if m:
            for other in self.report.maps:
                for key in ('label_pct','scale_pct','thickness_pct','show_label','show_scale','bar_color','bar_position'):setattr(other,key,getattr(m,key))
            self.preview()
    def assign(self):self.vars['sample'].set(self.vars['sample'].get()); self.status.set('Edit Sample, Image / element and Type on the right, then Apply.')
    def batch_sample(self):
        ids=[int(i) for i in self.tree.selection()]
        if not ids:return
        name=simpledialog.askstring('Assign sample',f'Sample name for {len(ids)} selected images:',initialvalue=self.current().sample if self.current() else '',parent=self.root)
        if name and name.strip():
            for i in ids:self.report.maps[i].sample=name.strip()
            self.refresh()
    def same_color(self):
        m=self.current()
        if not m or m.kind!='Element':return self.error('First assign this image as an element map.')
        c=self.vars['color'].get()
        if not re.fullmatch(r'#[0-9a-fA-F]{6}',c):return self.error('Invalid color.')
        matches=[x for x in self.report.maps if x.kind=='Element' and x.label==m.label]
        if messagebox.askyesno('Element colors',f'Apply {c} to {len(matches)} maps labeled {m.label}?',parent=self.root):
            for x in matches:x.color=c;x.recolor=True
            self.refresh()

    def auto_detect_current(self):
        m=self.current()
        if not m:return
        try:
            meta=infer_image_metadata(m.image())
            if meta.get('kind'):
                m.kind=meta['kind']; m.label=meta['label']; m.recolor=m.kind=='Element'
                self.refresh(); self.status.set('Suggested label: '+m.label+' — '+meta.get('ocr','')+' (verify against original).')
            else:self.status.set('Header not recognized. Edit label manually; recoloring is still available.')
        except Exception as e:self.error(e)
    def apply_color(self, force=False):
        m=self.current()
        if not m:return
        try:
            c=self.vars['color'].get().strip()
            if not re.fullmatch(r'#[0-9a-fA-F]{6}',c):raise ValueError('Enter a valid #RRGGBB color.')
            kind=self.vars['kind'].get()
            if kind not in ('Element','Review'):
                raise ValueError('Only elemental maps may be recolored. SEM, spectra and composite maps are protected.')
            m.kind=kind
            m.label=self.vars['label'].get().strip() or m.label
            changed=c.lower()!=m.color.lower(); m.color=c; m.channel=self.vars['channel'].get(); m.dark_signal=bool(self.vars['dark_signal'].get()); m.recolor=force or changed or bool(self.vars['recolor'].get())
            self.vars['recolor'].set(m.recolor)
            self.pick=None; self.points=[]
            if self.view.get()=='Original':self.view.set('Styled')
            self.tree.item(str(self.index),values=(m.sample,m.label,scale_state(m)))
            self.preview(); self.status.set(f'{m.label} — '+('Color applied: '+c if m.recolor else 'Original colors restored')+(' (element unconfirmed)' if m.kind=='Review' else ''))
        except Exception as e:self.error(e)
    def choose_color(self):
        m=self.current()
        if not m:return
        if self.vars['kind'].get() not in ('Review','Element'):
            return self.error('Select a single-element or unidentified map to recolor.')
        c=colorchooser.askcolor(self.vars['color'].get(),parent=self.root)[1]
        if c:self.vars['color'].set(c); self.apply_color(force=True)
    def resize(self,e=None):
        if self.resize_id:self.root.after_cancel(self.resize_id)
        self.resize_id=self.root.after(160,self.preview)
    def preview(self):
        self.resize_id=None; self.canvas.delete('all'); m=self.current(); self.display=None; self.photos=[]; self.tiles=[]
        cw=max(50,self.canvas.winfo_width());ch=max(50,self.canvas.winfo_height())
        if not m:
            self.canvas.create_text(cw/2,ch/2,text='Import an EDAX Word report or image files to begin.',fill='#53667d',font=self.edx_font,width=max(100,cw-40),justify='center');return
        self.update_swatches();mode=self.view.get()
        if mode=='Sample layout' and not self.pick:
            maps=[x for x in self.report.maps if x.sample==m.sample and x.included]; n=len(maps)
            if not n:return
            cols=max(1,math.ceil(math.sqrt(n*cw/ch))); cols=min(cols,n); rows=math.ceil(n/cols); tilew=cw/cols; tileh=ch/rows; self.photos=[]
            for i,x in enumerate(maps):
                im=render(x,limit=800); im.thumbnail((max(1,int(tilew-12)),max(1,int(tileh-28)))); ph=ImageTk.PhotoImage(im); self.photos.append(ph); xx=(i%cols+.5)*tilew; yy=(i//cols)*tileh; self.canvas.create_text(xx,yy+11,text=x.label,fill=NAVY); self.canvas.create_image(xx,yy+22+(tileh-22)/2,image=ph); self.tiles.append(((i%cols)*tilew,yy,(i%cols+1)*tilew,yy+tileh,next(j for j,m2 in enumerate(self.report.maps) if m2 is x)))
                if x is m:self.canvas.create_rectangle((i%cols)*tilew+2,yy+2,(i%cols+1)*tilew-2,yy+tileh-2,outline='#2f6bed',width=2)
            self.status.set(f'{m.sample}: {n} included images. PowerPoint adds the editable composition table.'); return
        if mode=='Side by side' and not self.pick:
            for i,raw in enumerate((True,False)):
                im=render(m,limit=1200,original=raw); im.thumbnail((max(1,cw//2-12),max(1,ch-36))); ph=ImageTk.PhotoImage(im); self.photos.append(ph); xx=(i+.5)*cw/2; self.canvas.create_text(xx,12,text='Original' if raw else 'Publication',fill=NAVY); self.canvas.create_image(xx,ch/2+12,image=ph)
            return
        raw=mode=='Original' or bool(self.pick); im=render(m,limit=1800,original=raw); im.thumbnail((max(1,cw-16),max(1,ch-16))); self.photo=ImageTk.PhotoImage(im); x=(cw-im.width)/2;y=(ch-im.height)/2; self.canvas.create_image(x,y,image=self.photo,anchor='nw'); ow,oh=m.dimensions() if raw or not m.crop else (m.crop[2]-m.crop[0],m.crop[3]-m.crop[1]); self.display=(x,y,im.width,im.height,ow,oh)
        if self.pick:
            p=[(x+px*im.width/ow,y+py*im.height/oh) for px,py in self.points]
            for xx,yy in p:self.canvas.create_oval(xx-4,yy-4,xx+4,yy+4,outline='#FF9900',width=2)
            if len(p)==2:
                if self.pick=='scale':self.canvas.create_line(*p[0],*p[1],fill='#FF9900',width=3)
                else:self.canvas.create_rectangle(*p[0],*p[1],outline='#FF9900',width=2)
        else:
            msg=f'{m.label} | '+('Spatial scale not applicable' if not spatial(m) else ((f'Auto-calibrated: ' if m.auto_scale else 'Calibrated: ')+f'{m.nm_px:.5g} nm/px' if m.nm_px else 'Scale needs review'))
            if m.nm_px and m.bar_nm/m.nm_px>ow*.88:msg+=' | New bar too long — shorten it.'
            self.status.set(msg)
    def start_pick(self,kind):
        if not self.current():return
        self.pick=kind; self.points=[]; self.view.set('Original'); self.preview(); self.status.set('Click both ends of the original scale line.' if kind=='scale' else 'Click opposite corners of the desired image crop. Exclude old legends / scale if needed.')
    def canvas_click(self,e):
        if not self.pick and self.view.get()=='Sample layout':
            for x1,y1,x2,y2,idx in self.tiles:
                if x1<=e.x<=x2 and y1<=e.y<=y2:
                    self.tree.selection_set(str(idx));self.tree.focus(str(idx));self.tree.see(str(idx));self.select();return
        if not self.pick or not self.display:return
        x,y,w,h,ow,oh=self.display
        if not(x<=e.x<=x+w and y<=e.y<=y+h):return
        if len(self.points)>=2:self.points=[]
        self.points.append(((e.x-x)*ow/w,(e.y-y)*oh/h)); self.preview()
        if len(self.points)==2:
            if self.pick=='crop':
                a,b=self.points; crop=(max(0,int(min(a[0],b[0]))),max(0,int(min(a[1],b[1]))),min(ow,math.ceil(max(a[0],b[0]))),min(oh,math.ceil(max(a[1],b[1]))))
                if crop[2]-crop[0]<10 or crop[3]-crop[1]<10:self.status.set('Crop too small. Try again.');return
                self.current().crop=crop; self.pick=None; self.points=[]; self.view.set('Styled'); self.preview()
            else:self.status.set(f'Selected {math.dist(*self.points):.1f} pixels. Enter original bar length and unit, then Set calibration.')
    def suggest(self):
        m=self.current()
        if not m:return
        self.start_pick('scale'); im=m.image()
        if m.scale_proposal:
            val,unit,line=m.scale_proposal;self.points=[line[:2],line[2:]]
            if val:self.vars['scale_value'].set(val);self.vars['scale_unit'].set(unit)
            self.preview();self.status.set('Suggested EDAX scale endpoints. Verify length and unit, then Set calibration.');return
        ow=im.width; im.thumbnail((1400,1400)); s=suggest_line(im)
        if s:
            x,y,x2,y2=s; factor=ow/im.width; self.points=[(x*factor,y*factor),(x2*factor,y2*factor)]; self.preview(); self.status.set('Suggested line only. Verify orange endpoints against the original scale before calibrating.')
        else:self.status.set('No reliable candidate. Click endpoints manually.')
    def read_scale_text(self):
        m=self.current()
        if not m:return
        try:
            proposal=find_edax_scale(m.image()); m.scale_proposal=proposal
            if not proposal:return self.error('No reliable EDAX scale rectangle found. Select endpoints and enter length manually.')
            val,unit,line=proposal
            self.start_pick('scale'); self.points=[line[:2],line[2:]]; self.preview()
            if val:
                self.vars['scale_value'].set(val); self.vars['scale_unit'].set(unit)
                self.status.set(f'Suggested scale: {val} {unit}. Verify original label and endpoints, then Set calibration.')
            else:self.status.set('Scale line found, but text uncertain. Enter the original value and unit manually.')
        except Exception as e:self.error(e)
    def confirm_scales(self):
        candidates=[m for m in self.report.maps if spatial(m) and m.show_scale and (m.nm_px is None or m.auto_scale) and m.scale_proposal and m.scale_proposal[0]]
        if not candidates:return self.error('No unconfirmed automatic scale proposals. Use manual scale calibration for other images.')
        win=tk.Toplevel(self.root); win.title('Verify original scale bars');win.geometry('880x600')
        ttk.Label(win,text='Confirm each original label and measured white bar length before applying calibration.',wraplength=820).pack(fill='x',padx=10,pady=8)
        outer=ttk.Frame(win);outer.pack(fill='both',expand=True);canvas=tk.Canvas(outer,bg='white',highlightthickness=0);scroll=ttk.Scrollbar(outer,orient='vertical',command=canvas.yview);canvas.configure(yscrollcommand=scroll.set);scroll.pack(side='right',fill='y');canvas.pack(side='left',fill='both',expand=True)
        panel=ttk.Frame(canvas);wid=canvas.create_window(0,0,window=panel,anchor='nw');panel.bind('<Configure>',lambda e:canvas.configure(scrollregion=canvas.bbox('all')));canvas.bind('<Configure>',lambda e:canvas.itemconfigure(wid,width=e.width))
        controls=[]; photos=[]
        for m in candidates:
            val,unit,line=m.scale_proposal; v=tk.BooleanVar(value=m.auto_scale);row=ttk.Frame(panel,padding=6);row.pack(fill='x');ttk.Checkbutton(row,text=f'{m.sample} | {m.label} — {val} {unit} / {math.dist(line[:2],line[2:]):.1f} px',variable=v).pack(anchor='w')
            im=m.image();x,y,x2,y2=line;crop=im.crop((max(0,int(x)-12),max(0,int(y)-35),min(im.width,int(x2)+12),min(im.height,int(y)+12)));crop=crop.resize((crop.width*2,crop.height*2),Image.Resampling.NEAREST);ph=ImageTk.PhotoImage(crop);photos.append(ph);ttk.Label(row,image=ph).pack(anchor='w',padx=18);controls.append((m,v))
        win._photos=photos
        def apply_selected():
            n=0
            for m,v in controls:
                if not v.get():continue
                val,unit,line=m.scale_proposal; length=float(val)*{'nm':1,'µm':1000,'mm':1e6}[unit]; dist=math.dist(line[:2],line[2:]);m.nm_px=length/dist;m.bar_nm=length;m.auto_scale=False;n+=1
            win.destroy();self.refresh();self.status.set(f'Confirmed {n} scale calibrations. Original image dimensions preserved.')
        bot=ttk.Frame(win,padding=8);bot.pack(fill='x');ttk.Button(bot,text='Select all after reviewing',command=lambda:[v.set(True) for _,v in controls]).pack(side='left');ttk.Button(bot,text='Apply checked calibrations',command=apply_selected,style='Accent.TButton').pack(side='right')
    def calibrate(self):
        m=self.current()
        if not m or self.pick!='scale' or len(self.points)!=2:return self.error('Select both original scale endpoints first.')
        try:
            length=float(self.vars['scale_value'].get())*{'nm':1,'µm':1000,'mm':1e6}[self.vars['scale_unit'].get()]; dist=math.dist(*self.points)
            if not math.isfinite(length) or length<=0 or dist<2:raise ValueError('Invalid scale length or endpoints.')
            m.nm_px=length/dist;m.bar_nm=length;m.auto_scale=False;self.vars['bar_nm'].set(length); self.pick=None;self.points=[];self.view.set('Styled');self.tree.item(str(self.index),values=(m.sample,m.label,'OK'));self.preview()
        except Exception as e:self.error(e)
    def copy_scale(self):
        m=self.current()
        if not m or not m.nm_px:return self.error('Calibrate selected image first.')
        candidates=[x for x in self.report.maps if x is not m and x.sample==m.sample and x.kind=='Element' and not x.nm_px and x.dimensions()==m.dimensions()]
        if not candidates:return self.error('No uncalibrated element maps with matching raster dimensions. Calibrate each map independently or confirm its detected scale.')
        if not messagebox.askyesno('Verify same field of view',f'Apply calibration to {len(candidates)} uncalibrated maps? Confirm ALL original image widths represent exactly the same physical field of view (no independent crop, padding, or different magnification). Width-proportional scaling will be used.',parent=self.root):return
        w=m.dimensions()[0]
        for x in candidates:x.nm_px=m.nm_px*w/x.dimensions()[0];x.bar_nm=m.bar_nm;x.bar_color=m.bar_color;x.bar_position=m.bar_position
        self.refresh()
    def clear_scale(self):
        if self.current():self.current().nm_px=None;self.current().auto_scale=False;self.refresh()
    def reset_crop(self):
        if self.current():self.current().crop=None;self.pick=None;self.points=[];self.preview()
    def notes(self):
        win=tk.Toplevel(self.root);win.title('Import notes'); t=tk.Text(win,wrap='word',width=85,height=20);t.pack(fill='both',expand=True);t.insert('1.0','\n'.join(self.report.notes) or 'No importer warnings. Sample assignments, scale and composition still require review.');t.configure(state='disabled')
    def table_editor(self):
        win=tk.Toplevel(self.root);win.title('Reported composition tables');win.geometry('760x520'); top=ttk.Frame(win);top.pack(fill='x',padx=8,pady=6); sample=tk.StringVar(value=self.current().sample if self.current() else 'Unassigned'); idx=tk.StringVar(); cb=ttk.Combobox(top,textvariable=idx,state='readonly',width=42);cb.pack(side='left'); ttk.Label(top,text='Sample:').pack(side='left',padx=5);ttk.Entry(top,textvariable=sample).pack(side='left',fill='x',expand=True); t=tk.Text(win,wrap='none',font=('TkFixedFont',10));t.pack(fill='both',expand=True,padx=8,pady=5); ttk.Label(win,text='Tab-separated cells; first row = headings. Copy reported values exactly.').pack(anchor='w',padx=8)
        def refresh():cb['values']=[f'{i+1}: {s} ({len(rows)} rows)' for i,(s,rows) in enumerate(self.report.tables)]
        def load(e=None):
            i=cb.current()
            if i>=0:s,r=self.report.tables[i];sample.set(s);t.delete('1.0','end');t.insert('1.0','\n'.join('\t'.join(row) for row in r))
        def save(new=False):
            rows=[line.split('\t') for line in t.get('1.0','end-1c').splitlines() if line.strip()]
            if not rows:return
            i=cb.current(); val=(sample.get().strip() or 'Unassigned',rows)
            if new or i<0:self.report.tables.append(val);i=len(self.report.tables)-1
            else:self.report.tables[i]=val
            refresh();cb.current(i);load()
        def remove():
            i=cb.current()
            if i>=0 and messagebox.askyesno('Remove','Remove this table from export?',parent=win):self.report.tables.pop(i);refresh();idx.set('');t.delete('1.0','end')
        cb.bind('<<ComboboxSelected>>',load);refresh()
        if self.report.tables:cb.current(0);load()
        buttons=ttk.Frame(win);buttons.pack(fill='x',padx=8,pady=6)
        for name,fn in [('Save table',save),('Add as new table',lambda:save(True)),('Remove table',remove)]:ttk.Button(buttons,text=name,command=fn).pack(side='left',padx=3)
    def export_image(self):
        if not self.current():return
        p=filedialog.asksaveasfilename(defaultextension='.png',filetypes=[('PNG','*.png')]);
        if p:
            try:render(self.current()).save(p)
            except Exception as e:self.error(e)
    def export(self):
        maps=[m for m in self.report.maps if m.included]
        if not maps:return self.error('No included images.')
        warnings=[]
        if any(m.sample=='Unassigned' or m.kind=='Review' for m in maps):warnings.append('Some images have unverified assignments.')
        missing=[m.label for m in maps if spatial(m) and m.show_scale and m.nm_px is None]
        if missing:warnings.append('Scale needs review: '+', '.join(missing)+'. New bars will not be added to these images.')
        if any(spatial(m) and m.nm_px and not m.crop for m in maps):warnings.append('Calibrated uncropped images may show both original and new bars; use crop controls if needed.')
        if any(not any(s==m.sample for s,_ in self.report.tables) for m in maps):warnings.append('Some samples have no associated composition table. Review Composition tables before export.')

        if any(len(t)>18 or max(map(len,presentation_table(t)),default=0)>6 for _,t in self.report.tables):warnings.append('Large tables may have very small text.')
        if warnings and not messagebox.askyesno('Review export','\n'.join(warnings)+'\n\nContinue?',parent=self.root):return
        p=filedialog.asksaveasfilename(defaultextension='.pptx',filetypes=[('PowerPoint','*.pptx')]);
        if p:
            try:export_ppt(self.report,p);messagebox.showinfo('Export complete',p,parent=self.root)
            except Exception as e:self.error(e)


def open_studio(parent):
    # Hide packed SEM widgets, keeping their state and callbacks alive.
    old=getattr(parent,'_edx_host',None)
    if old is not None and old.winfo_exists() and old.winfo_manager():return old
    saved=[(w,w.pack_info()) for w in parent.pack_slaves() if w is not old]
    def back():
        parent._edx_host.pack_forget()
        for w,opts in saved:
            if w.winfo_exists():w.pack(**opts)
        parent.title('AiSight | SEM / TEM Microscopy Studio')
    for w,_ in saved:w.pack_forget()
    try:
        if old is None or not old.winfo_exists():
            old=ttk.Frame(parent);parent._edx_host=old
            old._edx_studio=Studio(parent,host=old,on_back=lambda:parent._edx_back())
        parent._edx_back=back;old.pack(fill='both',expand=True)
        parent.title('AiSight | SEM / EDX Mapping Studio')
        return old
    except Exception:
        if old is not None:old.destroy()
        for w,opts in saved:
            if w.winfo_exists():w.pack(**opts)
        raise

def main():
    root=tk.Tk(); Studio(root)
    from aisight_theme import maximize_window
    maximize_window(root); root.mainloop()
if __name__=='__main__':main()
