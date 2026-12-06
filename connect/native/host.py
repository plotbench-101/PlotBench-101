"""PlotBench Native Messaging prototype. Never execute commands from payload."""
import json, struct, sys, math, re, os, importlib.util
MAX_BYTES = 60 * 1024 * 1024
MAX_POINTS = 2_000_000
def read_exact(n):
    b = bytearray()
    while len(b) < n:
        part = sys.stdin.buffer.read(n-len(b))
        if not part: raise EOFError("Incomplete message")
        b.extend(part)
    return bytes(b)
def read_message():
    head=read_exact(4)
    n=struct.unpack("<I",head)[0]
    if n<2 or n>MAX_BYTES: raise ValueError("Package exceeds 60 MB limit")
    return json.loads(read_exact(n))
def respond(ok,message):
    b=json.dumps({"ok":bool(ok),"message":str(message)[:4000]}).encode("utf-8")
    sys.stdout.buffer.write(struct.pack("<I",len(b))+b)
    sys.stdout.buffer.flush()
def number(x):
    if isinstance(x,bool) or not isinstance(x,(int,float)) or not math.isfinite(x) or abs(x)>1e100:
        raise ValueError("Invalid numeric value")
    return float(x)
def label(x):
    if not isinstance(x,str) or len(x)>512 or any(ord(c)<32 for c in x):
        raise ValueError("Invalid label")
    return x
def validate_xps(p):
    curves=p.get("curves")
    panels=p.get("panels")
    if not isinstance(curves,list) or not 1<=len(curves)<=50: raise ValueError("Expected 1–50 XPS curves")
    if not isinstance(panels,list) or not 1<=len(panels)<=50: raise ValueError("Invalid XPS panels")
    total=0
    for c in curves:
        for k in ("name","label","sample","region","channel","source"): label(c[k])
        if c["kind"] not in ("raw","envelope","background","components","residual"): raise ValueError("Invalid channel")
        if not re.fullmatch(r"#[0-9a-fA-F]{6}",c["color"]): raise ValueError("Invalid color")
        if not 0<number(c["width"])<=20 or not 0<number(c["markerSize"])<=20: raise ValueError("Invalid style")
        if not isinstance(c["markers"],bool): raise ValueError("Invalid marker flag")
        if c.get("fill"):
            if c["kind"]!="components" or len(c["fillBase"])!=len(c["display"]) or not 0<=number(c["fillAlpha"])<=1: raise ValueError("Invalid component fill")
        if "offset" in c: number(c["offset"])
        for key in ("raw","processed","display") + (("fillBase",) if c.get("fill") else ()):
            pts=c[key]
            if not isinstance(pts,list) or len(pts)<2: raise ValueError("Empty XPS curve")
            total+=len(pts)
            if total>MAX_POINTS: raise ValueError("Package exceeds two million point pairs")
            for pt in pts:
                if not isinstance(pt,list) or len(pt)!=2: raise ValueError("Invalid XY pair")
                number(pt[0])
                if pt[1] is not None: number(pt[1])
    seen=[]
    for panel in panels:
        label(panel["title"])
        ids=panel["indices"]
        if not isinstance(ids,list) or not ids or any(type(i) is not int or not 0<=i<len(curves) for i in ids): raise ValueError("Invalid panel indices")
        seen.extend(ids)
        if not isinstance(panel["reverse"],bool) or not isinstance(panel["grid"],bool): raise ValueError("Invalid panel flags")
        for k in ("x","y"):
            a=panel["axes"][k];label(a["title"])
            if number(a["max"])<=number(a["min"]) or number(a["step"])<0: raise ValueError("Invalid axis range")
            if not isinstance(a["showTitle"],bool): raise ValueError("Invalid title visibility")
    if sorted(seen)!=list(range(len(curves))): raise ValueError("Each curve must belong to exactly one panel")
    return p

def export_xps(p):
    """Desktop v101-derived plot-index styling, independent baseline per component."""
    import contextlib, gc
    warnings=["Combined panel grids are exported as separate editable graphs; peak annotations are not included."]
    def rgb(value):
        return tuple(int(value[i:i+2],16) for i in (1,3,5))
    def bounded(value,lo,hi,default):
        try:return min(hi,max(lo,number(value)))
        except (ValueError,TypeError):return default
    def clean(s):
        return str(s).replace("\\","/").replace('"',"'").replace("%","％")
    def base(s):
        return re.sub(r"\s*\(\d+\)$","",s)
    with contextlib.redirect_stdout(sys.stderr):
        import originpro as op
        try:
            op.set_show(True)
            for panel in p["panels"]:
                graph=op.new_graph(template="line",lname=panel["title"])
                gl=graph[0]
                graph_name=graph.name
                if not re.fullmatch(r"[A-Za-z0-9_]+",graph_name): raise ValueError("Unexpected Origin graph identifier")
                groups={}
                for idx in panel["indices"]:
                    c=p["curves"][idx]
                    groups.setdefault((c["sample"],c["region"],c["source"]),[]).append(c)
                traces=[]
                def lt(cmd):
                    gl.lt_exec(cmd)
                def block(k,opts):
                    return "{range rr=["+graph_name+"]1!"+str(k)+"; "+" ".join("set rr "+o+";" for o in opts)+"}"
                def safe(cmd,what):
                    try:lt(cmd);return True
                    except Exception as e:warnings.append(what+": "+str(e)[:70]);return False
                for key,items in groups.items():
                    w=op.new_sheet("w",lname=key[0]+" - "+key[1])
                    w.cols=sum(8 if c.get("fill") else 6 for c in items)
                    col=0
                    for c in items:
                        def write_pair(start,xy,lname,xname):
                            w.from_list(start,[v[0] for v in xy],lname=xname,axis="X")
                            w.from_list(start+1,[float("nan") if v[1] is None else v[1] for v in xy],lname=lname,axis="Y")
                        for j,k in enumerate(("raw","processed","display")):
                            write_pair(col+j*2,c[k],c["label"] if k=="display" else c["channel"]+" "+k,k.capitalize()+" binding energy (eV)")
                        pl=gl.add_plot(w,colx=col+4,coly=col+5,type="s" if c["markers"] else "l")
                        if pl is None:raise RuntimeError("Origin could not create XPS curve")
                        try:idx=pl.index()+1
                        except Exception:idx=len(traces)+1
                        traces.append(dict(c,index=idx,group=key))
                        del pl
                        if c.get("fill"):
                            write_pair(col+6,c["fillBase"],"Fill reference ("+c["channel"]+")","Fill reference binding energy (eV)")
                            pl=gl.add_plot(w,colx=col+6,coly=col+7,type="l")
                            if pl is None:raise RuntimeError("Origin could not create component reference")
                            try:idx=pl.index()+1
                            except Exception:idx=len(traces)+1
                            traces.append(dict(c,index=idx,kind="companion",markers=False,fill=False,group=key))
                            del pl
                        col+=8 if c.get("fill") else 6
                gc.collect()
                def style_all():
                    for t in traces:
                        k=t["index"];r,g,b=rgb(t["color"])
                        safe(f"layer.plot{k}.color=color({r},{g},{b});","Curve color")
                        if t["kind"]=="companion":
                            opts=["-w 250","-tpl 0","-pf 0"]
                        elif t["markers"]:
                            safe(f"layer.plot{k}.symbol.kind=2; layer.plot{k}.symbol.size={t['markerSize']:g}; layer.plot{k}.symbol.interior={2 if t.get('hollow',True) else 1};","Marker style")
                            opts=["-pf 0"]
                        else:
                            dash={"solid":0,"dash":1,"dot":2,"dashdot":3}.get(t.get("dash"),0)
                            opts=[f"-w {round(500*t['width'])}",f"-d {dash}"]
                            opts+=["-pf 1","-pfv 8","-pfn 1",f"-pfb color({r},{g},{b})"] if t.get("fill") else ["-pf 0"]
                        try:lt(block(k,opts))
                        except Exception:
                            for opt in opts:safe(block(k,[opt]),"Plot style")
                        if t.get("fill"):
                            safe(block(k,["-paal 0",f"-tpp {round(100*t['fillAlpha'])}"]),"Component opacity")
                def group():
                    # Desktop fill-safe mode: only group the contiguous non-fill tail.
                    for key in groups:
                        ids=[t["index"] for t in traces if t["group"]==key and t["kind"] not in ("components","companion")]
                        if len(ids)>1 and ids==list(range(ids[0],ids[-1]+1)):
                            if safe(f"layer -g {ids[0]} {ids[-1]};","Sample grouping"):
                                safe(block(ids[0],["-gm 1"]),"Independent group styling")
                style_all()
                group()
                style_all()
                for t in traces:
                    safe(block(t["index"],["-pf 1" if t.get("fill") else "-pf 0"]),"Fill state")
                def verify_fills():
                    try:
                        for t in traces:
                            if not t.get("fill") and t["kind"]!="envelope":continue
                            lt("{range rr=["+graph_name+"]1!"+str(t["index"])+"; get rr -pf aisfchk;}")
                            if int(round(op.lt_float("aisfchk")))!=int(bool(t.get("fill"))):return False
                        return True
                    except Exception:return False
                if not verify_fills():
                    safe("layer -gu;","Ungroup fallback")
                    style_all()
                    if not verify_fills():warnings.append("Component fill state could not be verified in Origin.")
                ax,ay=panel["axes"]["x"],panel["axes"]["y"]
                xlo,xhi=ax["min"],ax["max"];ylo,yhi=ay["min"],ay["max"]
                legend=[]
                main=[t for t in traces if t["kind"] in ("raw","envelope","background")]
                if panel.get("shared") or len(groups)==1:
                    for kind,title in (("raw","Experimental"),("envelope","Total fit"),("background","Background")):
                        t=next((t for t in main if t["kind"]==kind),None)
                        if t:legend.append((t["index"],title))
                else:
                    for key in sorted(groups,key=lambda k:-max(t.get("offset",0) for t in groups[k])):
                        t=next((t for t in main if t["group"]==key and t["kind"]=="raw"),None) or next((t for t in main if t["group"]==key and t["kind"]=="envelope"),None)
                        if t:legend.append((t["index"],key[0]))
                seen=set()
                for t in traces:
                    if t["kind"]=="components" and base(t["channel"]) not in seen:
                        seen.add(base(t["channel"]));legend.append((t["index"],base(t["channel"])))
                width=bounded(panel.get("widthCm"),4,25,9)
                height=bounded(panel.get("heightCm"),3,30,9)
                font=bounded(panel.get("font"),6,36,14)
                axisfont=bounded(panel.get("axisFont"),6,36,16)
                legendfont=min(12,font)
                # Desktop pre-pass: reserve room for the logical key above curves.
                frac=min(.65,(len(legend)*1.35*legendfont+6)/28.35/height) if legend else 0
                if frac:yhi=ylo+(yhi-ylo)/(1-frac)
                safe(f"layer.x.from={xlo:.12g}; layer.x.to={xhi:.12g}; layer.x.reverse={int(panel['reverse'])};","Binding energy axis")
                safe(f"layer.y.from={ylo:.12g}; layer.y.to={yhi:.12g};","Intensity axis")
                for key,axis in (("x",ax),("y",ay)):
                    if axis["step"]>0:safe(f"layer.{key}.inc={axis['step']:.12g};","Tick interval")
                    safe(f"layer.{key}.showAxes={3 if axis.get('line',True) else 0}; layer.{key}.showLabels={int(axis.get('numbers',True) and not (key=='y' and panel.get('stacked')))}; layer.{key}.ticks={5 if axis.get('marks',True) else 0}; layer.{key}.label.pt={font:g}; layer.{key}.thickness=2;","Axis styling")
                    try:gl.set_int(key+".showgrids",int(panel["grid"]))
                    except Exception:pass
                safe(f"layer.unit=3; layer.left=2.4; layer.top=0.8; layer.width={width:g}; layer.height={height:g};","Graph size")
                for key,axis in (("x",ax),("y",ay)):
                    try:
                        gl.axis(key).title=axis["title"] if axis["showTitle"] else ""
                        safe(f"{'xb' if key=='x' else 'yl'}.fsize={axisfont:g};","Axis title size")
                    except Exception as e:warnings.append("Axis title: "+str(e)[:70])
                safe("label -r legend;","Remove automatic legend")
                if legend:
                    lines=[r"\l("+str(i)+") "+clean(text) for i,text in legend]
                    wf=min(.85,(max(len(s) for _,s in legend)*.55*legendfont+28)/28.35/width)
                    xpos=xhi-(.985-wf)*(xhi-xlo) if panel["reverse"] else xlo+(.985-wf)*(xhi-xlo)
                    try:
                        obj=gl.add_label("\n".join(lines),xpos,yhi-.01*(yhi-ylo))
                        obj.set_float("fsize",legendfont);obj.set_int("attach",2);obj.set_int("showframe",0)
                        try:obj.name="XPSKey"
                        except Exception:pass
                        del obj
                    except Exception as e:warnings.append("Compact legend: "+str(e)[:70])
                try:
                    region=gl.add_label(clean(panel.get("region",panel["title"])),xhi-.025*(xhi-xlo) if panel["reverse"] else xlo+.025*(xhi-xlo),yhi-.025*(yhi-ylo))
                    region.set_float("fsize",legendfont);region.set_int("attach",2)
                    del region
                except Exception:pass
                graph.activate()
                try:op.lt_exec("win -a "+graph_name+"; pfit2l;")
                except Exception:warnings.append("Fit Page to Layers may be needed.")
                safe("doc -uw;","Refresh graph")
        finally:op.detach()
    return f"Created {len(p['panels'])} editable XPS graph(s). "+" ".join(dict.fromkeys(warnings))

def validate(p):
    if isinstance(p,dict) and p.get('schema')=='plotbench.graph.v1' and p.get('module')=='XPS': return validate_xps(p)
    if not isinstance(p,dict) or p.get("schema")!="plotbench.graph.v1" or p.get("module")!="XRD": raise ValueError("Unsupported graph schema")
    if p.get("layout") not in {"manual","auto","overlay","focus"}: raise ValueError("Unsupported plot layout")
    curves=p["curves"]
    if not isinstance(curves,list) or not 1<=len(curves)<=50: raise ValueError("Expected 1–50 curves")
    count=0
    for c in curves:
        label(c["name"]);label(c["label"])
        if not re.fullmatch(r"#[0-9a-fA-F]{6}",c["color"]): raise ValueError("Invalid color")
        for key in ("raw","processed","display"):
            pts=c[key]
            if not isinstance(pts,list) or len(pts)<2: raise ValueError("Empty curve")
            count+=len(pts)
            if count>MAX_POINTS: raise ValueError("Package exceeds two million point pairs")
            for pt in pts:
                if not isinstance(pt,list) or len(pt)!=2: raise ValueError("Invalid XY pair")
                number(pt[0]);number(pt[1])
    for key in ("x","y"):
        a=p["axes"][key]
        label(a["title"])
        if number(a["max"])<=number(a["min"]) or number(a["step"])<0: raise ValueError("Invalid axis range")
        for k in ("numbers","marks","showTitle","line"):
            if not isinstance(a[k],bool): raise ValueError("Invalid visibility")
    f=p["figure"];label(f["title"])
    for k in ("width","height","displayRatio","font","lineWidth"):
        if not 0<number(f[k])<=10000: raise ValueError("Invalid figure setting")
    for k in ("legend","grid"):
        if not isinstance(f[k],bool): raise ValueError("Invalid figure setting")
    return p
def export(p):
    if p.get('module')=='XPS': return export_xps(p)
    # Reserve stdout for framed native messaging, including during third-party imports.
    import contextlib
    warnings=["Axis visibility, exact page geometry and title styling are not yet mapped in v0.1."]
    with contextlib.redirect_stdout(sys.stderr):
        import originpro as op
        try:
            op.set_show(True)
            graph=op.new_graph(template="line",lname=p["figure"]["title"].strip() or "XRD - PlotBench")
            gl=graph[0]
            for i,c in enumerate(p["curves"],1):
                w=op.new_sheet("w",lname=c["name"].strip() or "XRD sample "+str(i))
                w.cols=6
                for j,k in enumerate(("raw","processed","display")):
                    xy=c[k]
                    w.from_list(j*2,[v[0] for v in xy],lname=("Raw 2theta","Processed 2theta","Displayed X")[j],axis="X")
                    w.from_list(j*2+1,[v[1] for v in xy],lname=(c["name"]+" raw",c["name"]+" processed",c["label"])[j],axis="Y")
                plot=gl.add_plot(w,colx=4,coly=5,type="line")
                plot.color=c["color"]
                try: plot.set_float("width",p["figure"]["lineWidth"])
                except Exception: warnings.append("Line width may differ.")
            gl.rescale()
            for key,method in (("x",gl.set_xlim),("y",gl.set_ylim)):
                a=p["axes"][key]
                method(a["min"],a["max"],a["step"] or None)
                gl.axis(key).title=a["title"] if a["showTitle"] else ""
                try: gl.set_int(key+".showgrids",int(p["figure"]["grid"]))
                except Exception: pass
            try:
                legend=gl.label("Legend")
                if p["figure"]["legend"]:
                    # Use worksheet long-name substitution; avoid inserting user text as LabTalk.
                    legend.text="\n".join(r"\l("+str(i)+") "+r"%( "+str(i)+",@L)".replace("%( ","%(") for i in range(1,len(p["curves"])+1))
                    legend.set_int("fsize",int(p["figure"]["font"]))
                else: legend.remove()
            except Exception: warnings.append("Legend formatting may differ.")
            graph.activate()
        finally:
            op.detach()
    return "Origin graph and worksheets created. Connector detached. "+" ".join(dict.fromkeys(warnings))
def main():
    if os.name=="nt":
        import msvcrt
        msvcrt.setmode(sys.stdin.fileno(),os.O_BINARY)
        msvcrt.setmode(sys.stdout.fileno(),os.O_BINARY)
    try:
        msg=read_message()
        if msg.get("type")=="ping":
            ready=importlib.util.find_spec("originpro") is not None
            respond(ready,"Native connector available; originpro package "+("found. Origin license/automation is verified on export." if ready else "missing."))
        elif msg.get("type")=="export":
            respond(True,export(validate(msg["payload"])))
        else: raise ValueError("Unsupported request")
    except Exception as e:
        respond(False,"Export failed: "+str(e)+"; check Origin for any partially created worksheets or graphs.")
if __name__=="__main__": main()
