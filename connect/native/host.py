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
def curve_label_geometry(a, axes, width_cm, height_cm, reverse=False):
    """Fit browser label proportions to the actual Origin frame in points.
    Conservative text width estimate leaves room for font/rendering differences."""
    x0,x1=axes["x"]["min"],axes["x"]["max"]
    y0,y1=axes["y"]["min"],axes["y"]["max"]
    w,h=width_cm*72/2.54,height_cm*72/2.54
    size=number(a["font"])
    fw=max(1,number(a.get("frameWidth",w/0.75)))
    fh=max(1,number(a.get("frameHeight",h/0.75)))
    tw=max(1,number(a.get("textWidth",len(a["text"])*size*.62)))
    font=max(5,min(14,size*.75,size*w/fw,size*h/fh))
    # Limit label width to half of frame, preserving the complete sample name.
    font=max(3,min(font,w*.48/max(tw/size,len(a["text"])*.75,1)))
    text_width=min(w-8,max(tw/size,len(a["text"])*.75)*font*1.12)
    px=(x1-a["x"] if reverse else a["x"]-x0)/(x1-x0)*w
    top=(y1-a["y"])/(y1-y0)*h
    # Keep the original label's right edge when reducing its font.
    px+=max(0,tw/fw*w-text_width) if px>w/2 else 0
    px=max(4,min(w-text_width-4,px))
    # Place the label above the curve with additional clearance.
    top=max(3,min(h-font*1.5-3,top-font*.40))
    return (x1-px/w*(x1-x0) if reverse else x0+px/w*(x1-x0),
            y1-top/h*(y1-y0),font)

def add_curve_label(gl,a,axes,width_cm,height_cm,reverse=False):
    x,y,font=curve_label_geometry(a,axes,width_cm,height_cm,reverse)
    obj=gl.add_label(a["text"],x,y)
    if obj is None:raise RuntimeError("Missing curve label")
    obj.set_int("attach",2)
    obj.set_float("x1",x);obj.set_float("y1",y)
    obj.set_float("fsize",font);obj.set_int("showframe",0)
    obj.color=tuple(int(a["color"][i:i+2],16) for i in (1,3,5))
    return obj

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
        annotations=panel.get("annotations",[])
        if not isinstance(annotations,list) or len(annotations)>5000:raise ValueError("Invalid annotation count")
        for a in annotations:
            if not isinstance(a,dict) or a.get("kind") not in ("line","text"):raise ValueError("Invalid annotation")
            number(a["x"]);number(a["y"])
            if not re.fullmatch(r"#[0-9a-fA-F]{6}",a["color"]):raise ValueError("Invalid annotation color")
            if a["kind"]=="line":
                number(a["y2"])
                if a["style"] not in ("dash","dot"):raise ValueError("Invalid annotation style")
            else:
                label(a["text"])
                if not 6<=number(a.get("font",9))<=36:raise ValueError("Invalid annotation font")
                if not 0<=number(a.get("rotation",0))<=360:raise ValueError("Invalid rotation")
        for k in ("x","y"):
            a=panel["axes"][k];label(a["title"])
            if number(a["max"])<=number(a["min"]) or number(a["step"])<0: raise ValueError("Invalid axis range")
            if not isinstance(a["showTitle"],bool): raise ValueError("Invalid title visibility")
    if sorted(seen)!=list(range(len(curves))): raise ValueError("Each curve must belong to exactly one panel")
    return p

def export_xps(p):
    """Adapt v101 desktop graph creation order and LabTalk routines to browser XY data."""
    import contextlib, gc, datetime
    from pathlib import Path
    report_path=Path(os.environ.get("LOCALAPPDATA",str(Path.home())))/"PlotBenchConnect"/"last-xps-export-diagnostic.txt"
    report=["PlotBench Connect 1.6 beta | XPS exporter r29",
            "Diagnostic contains operation names and counts only; no spectra, sample names or filenames.",
            "UTC "+datetime.datetime.now(datetime.timezone.utc).isoformat(),
            f"Input: {len(p['curves'])} scientific curves, {sum(bool(c.get('fill')) for c in p['curves'])} fill references, {len(p['panels'])} panels."]
    issues=set()
    counts={"curves":0,"references":0,"expected":0,"fill_verified":0,"fill_expected":0,"legends":0}
    def note(s):report.append(s)
    def failed(what,e):
        issues.add(what)
        note("ERROR "+what+" ["+type(e).__name__+"]")
    def rgb(value):return tuple(int(value[i:i+2],16) for i in (1,3,5))
    def bounded(value,lo,hi,default):
        try:return min(hi,max(lo,number(value)))
        except (ValueError,TypeError):return default
    def clean(s):
        return str(s).replace("\\","/").replace('"',"'").replace("%","％").replace("$","＄")
    def base(s):return re.sub(r"\s*\(\d+\)$","",s)
    def nice(span,n=5):
        raw=abs(span)/max(1,n)
        if raw<=0 or not math.isfinite(raw):return 1.0
        mag=10**math.floor(math.log10(raw))
        return min((m*mag for m in (1,2,2.5,5,10) if m*mag>=raw),default=10*mag)
    try:
        with contextlib.redirect_stdout(sys.stderr):
            import originpro as op
            try:
                op.set_show(True)
                for pn,panel in enumerate(p["panels"],1):
                    groups={}
                    for idx in panel["indices"]:
                        c=p["curves"][idx]
                        groups.setdefault((c["sample"],c["region"],c["source"]),[]).append(c)
                    # Desktop order: write ALL worksheets first; retain range strings only,
                    # then create graph and curves so active-page context is not a worksheet.
                    traces=[]
                    for gi,(key,items) in enumerate(groups.items(),1):
                        w=op.new_sheet("w",lname=key[0]+" - "+key[1])
                        w.cols=sum(8 if c.get("fill") else 6 for c in items)
                        ref=w.lt_range(False)
                        col=0
                        for c in items:
                            def write_pair(start,xy,lname,xname):
                                w.from_list(start,[v[0] for v in xy],lname=xname,axis="X")
                                w.from_list(start+1,[float("nan") if v[1] is None else v[1] for v in xy],lname=lname,axis="Y")
                            for j,k in enumerate(("raw","processed","display")):
                                write_pair(col+j*2,c[k],c["label"] if k=="display" else c["channel"]+" "+k,k.capitalize()+" binding energy (eV)")
                            traces.append(dict(c,group=gi,rng=f"{ref}!({col+5},{col+6})"))
                            if c.get("fill"):
                                write_pair(col+6,c["fillBase"],"Fill reference ("+c["channel"]+")","Fill reference binding energy (eV)")
                                traces.append(dict(c,group=gi,kind="companion",markers=False,fill=False,rng=f"{ref}!({col+7},{col+8})"))
                            col+=8 if c.get("fill") else 6
                        del w
                    gc.collect()
                    graph=op.new_graph(template="line",lname=panel["title"])
                    gl=graph[0]
                    graph_name=graph.name
                    if not re.fullmatch(r"[A-Za-z0-9_]+",graph_name):raise ValueError("Unexpected Origin graph identifier")
                    graph.activate()
                    try:
                        for pl in list(gl.plot_list()):pl.remove()
                    except Exception as e:failed("Clear template plots",e)
                    counts["expected"]+=len(traces)
                    for n,t in enumerate(traces,1):
                        pl=gl.add_plot(t["rng"],type="s" if t["markers"] else "l")
                        if pl is None:raise RuntimeError("Origin could not create XPS plot "+str(n))
                        try:t["index"]=pl.index()+1
                        except Exception:t["index"]=n
                        if t["kind"]=="companion":counts["references"]+=1
                        else:counts["curves"]+=1
                        del pl
                    gc.collect()
                    try:
                        actual=len(gl.plot_list())
                        note(f"Panel {pn}: expected {len(traces)} plot objects, Origin reports {actual}.")
                        if actual!=len(traces):issues.add("Unexpected plot count")
                    except Exception as e:failed("Plot count readback",e)
                    def lt(cmd):
                        result=gl.lt_exec(cmd)
                        if result is False:raise RuntimeError("Origin rejected command")
                    def safe(cmd,what):
                        try:lt(cmd);note("OK "+what);return True
                        except Exception as e:failed(what,e);return False
                    def block(k,opts):
                        return "{range rr=["+graph_name+"]1!"+str(k)+"; "+" ".join("set rr "+o+";" for o in opts)+"}"
                    def style_all(stage):
                        note("STYLE "+stage)
                        for t in traces:
                            k=t["index"];r,g,b=rgb(t["color"])
                            what=f"Plot {k} {t['kind']}"
                            safe(f"layer.plot{k}.color=color({r},{g},{b});",what+" color")
                            if t["kind"]=="companion":
                                opts=["-w 250","-tpl 0","-pf 0"]
                            elif t["markers"]:
                                for prop,value in (("kind",2),("size",t["markerSize"]),("interior",2 if t.get("hollow",True) else 1)):
                                    safe(f"layer.plot{k}.symbol.{prop}={value:g};",what+" marker "+prop)
                                opts=["-pf 0"]
                            else:
                                dash={"solid":0,"dash":1,"dot":2,"dashdot":3}.get(t.get("dash"),0)
                                opts=[f"-w {round(500*t['width'])}",f"-d {dash}"]
                                opts+=["-pf 1","-pfv 8","-pfn 1",f"-pfb color({r},{g},{b})"] if t.get("fill") else ["-pf 0"]
                            try:lt(block(k,opts));note("OK "+what+" style block")
                            except Exception:
                                for opt in opts:safe(block(k,[opt]),what+" set "+opt.split()[0])
                            if t.get("fill"):
                                opacity=round(100*t["fillAlpha"])
                                if not safe(block(k,["-paal 0",f"-tpp {opacity}"]),what+" pattern opacity"):
                                    safe(block(k,[f"-tpl {max(opacity,25)}"]),what+" opacity fallback")
                    def group(fill_safe):
                        for gi in range(1,len(groups)+1):
                            ids=[t["index"] for t in traces if t["group"]==gi and (not fill_safe or t["kind"] not in ("components","companion"))]
                            if len(ids)<2:continue
                            if ids!=list(range(ids[0],ids[-1]+1)):
                                note("SKIP non-contiguous group "+str(gi));continue
                            if safe(f"layer -g {ids[0]} {ids[-1]};",f"Group {gi}"):
                                # All three independent-mode attempts from desktop v101.
                                for cmd in (block(ids[0],["-gm 1"]),f"layer.plot={ids[0]};","set %C -gm 1;"):
                                    safe(cmd,f"Group {gi} independent mode")
                    def read_fills(stage):
                        good=0;expected=0;all_ok=True
                        for t in traces:
                            if not t.get("fill") and t["kind"]!="envelope":continue
                            k=t["index"];want=int(bool(t.get("fill")))
                            if want:expected+=1
                            try:
                                lt("aisfchk=-999;")
                                lt("{range rr=["+graph_name+"]1!"+str(k)+"; get rr -pf aisfchk;}")
                                got=int(round(op.lt_float("aisfchk")))
                                note(f"READ {stage} plot {k} fill expected={want} actual={got}")
                                if got!=want:all_ok=False
                                elif want:good+=1
                            except Exception as e:failed("Fill readback plot "+str(k),e);all_ok=False
                        return all_ok,good,expected
                    style_all("before grouping")
                    group(False)
                    style_all("full grouping")
                    if not read_fills("full grouping")[0]:
                        safe("layer -gu;","Ungroup full groups")
                        style_all("ungrouped")
                        group(True)
                        style_all("fill-safe groups")
                        note("Grouping mode: fill-safe")
                    else:note("Grouping mode: full")
                    for t in traces:safe(block(t["index"],["-pf 1" if t.get("fill") else "-pf 0"]),"Final fill plot "+str(t["index"]))
                    safe("doc -uw;","Refresh before readback")
                    ok,good,expected=read_fills("final")
                    counts["fill_verified"]+=good;counts["fill_expected"]+=expected
                    if not ok:issues.add("Fill readback mismatch")
                    ax,ay=panel["axes"]["x"],panel["axes"]["y"]
                    xlo,xhi=ax["min"],ax["max"];ylo,yhi=ay["min"],ay["max"]
                    # One representative per sample, regardless of component count or color scheme.
                    legend=[]
                    seen=set()
                    for gi in sorted(range(1,len(groups)+1),key=lambda i:-max(t.get("offset",0) for t in traces if t["group"]==i)):
                        candidates=[t for t in traces if t["group"]==gi and t["kind"]!="companion"]
                        t=next((t for t in candidates if t["kind"]=="envelope"),None) or next((t for t in candidates if t["kind"]=="raw"),None) or next(iter(candidates),None)
                        if t and t["sample"] not in seen:
                            seen.add(t["sample"]);legend.append((t["index"],t["sample"]))
                    # Use a single scale for both dimensions, retaining the requested frame aspect.
                    ratio=bounded(panel.get("aspectRatio"),0.1,10,1)
                    width=18*min(1,ratio);height=width/ratio
                    if "aspectRatio" not in panel:
                        width=bounded(panel.get("widthCm"),4,25,9);height=bounded(panel.get("heightCm"),3,30,9)
                    font=bounded(panel.get("font"),6,36,14);axisfont=bounded(panel.get("axisFont"),6,36,16);legendfont=min(12,font)
                    # Legend gets its own page band; never expand the scientific Y range.
                    legendfont=min(10,font)
                    if panel.get("legendMode","standard")!="standard":legend=[]
                    legend_band=(len(legend)*1.35*legendfont+10)/28.35 if legend else 0
                    region_band=(legendfont*1.5+5)/28.35
                    bottom_margin=max(.85,(font*1.5+(axisfont*2.1 if ax["showTitle"] else 0)+14)/28.35)
                    side_margin=max(.9,(axisfont*1.6+font*1.4+12)/28.35)
                    if not safe(f"layer.x.from={xlo:.12g}; layer.x.to={xhi:.12g}; layer.x.reverse={int(panel['reverse'])};","Binding energy direction"):
                        safe(f"layer.x.from={xhi if panel['reverse'] else xlo:.12g}; layer.x.to={xlo if panel['reverse'] else xhi:.12g};","Binding energy fallback")
                    safe(f"layer.y.from={ylo:.12g}; layer.y.to={yhi:.12g};","Intensity range")
                    for key,axis in (("x",ax),("y",ay)):
                        want_labels=int(axis.get("numbers",True) and not (key=="y" and panel.get("stacked")))
                        step=axis["step"] or nice((xhi-xlo) if key=="x" else (yhi-ylo))
                        for prop,value in (("inc",step),("minorTicks",1),("ticks",5 if axis.get("marks",True) else 0),("showAxes",3 if axis.get("line",True) else 0),("showLabels",want_labels),("thickness",2),("label.pt",font)):
                            safe(f"layer.{key}.{prop}={value:g};",key+" axis "+prop)
                        try:
                            lt(f"aisaxchk=layer.{key}.showLabels;")
                            got=int(round(op.lt_float("aisaxchk")))
                            note(f"READ {key} axis labels expected={want_labels} actual={got}")
                            if got!=want_labels:issues.add(key+" axis label readback mismatch")
                        except Exception as e:failed(key+" axis label readback",e)
                        try:gl.set_int(key+".showgrids",int(panel["grid"]))
                        except Exception as e:failed(key+" grid",e)
                    # Explicit page dimensions in printer dots, not layer units.
                    # Equal fractional margins on both dimensions preserve frame aspect.
                    # Avoid pfit2l, which can retain oversized printer/template dimensions.
                    page_w=max(width+2*side_margin,(max((len(s) for _,s in legend),default=0)*.7*legendfont+55)/28.35+2*side_margin);page_h=height+legend_band+region_band+bottom_margin+.25
                    left=100*(page_w-width)/2/page_w; top=100*(legend_band+region_band+.25)/page_h; layer_w=100*width/page_w; layer_h=100*height/page_h
                    graph.activate()
                    safe("page.kar=0; page.updatetoprinter=0;","Disable automatic page aspect/printer sizing")
                    safe(f"page.width=round(page.resx*{page_w/2.54:.12g}); page.height=round(page.resy*{page_h/2.54:.12g});","Explicit page dimensions")
                    safe(f"layer.unit=1; layer.left={left:.8g}; layer.top={top:.8g}; layer.width={layer_w:.8g}; layer.height={layer_h:.8g};","Fit graph frame below legend band")
                    safe("page.kar=1;","Lock page aspect ratio")
                    try:
                        lt("pbpw=page.width/page.resx; pbph=page.height/page.resy; pblw=layer.width; pblh=layer.height;")
                        pw,ph,lw,lh=(op.lt_float(k) for k in ("pbpw","pbph","pblw","pblh"))
                        note(f"READ page inches={pw:.3f} x {ph:.3f}; layer percent={lw:.2f} x {lh:.2f}; requested aspect={width/height:.4f}")
                        if min(pw,ph,lw,lh)<=0 or abs((pw*lw)/(ph*lh)/(width/height)-1)>.03 or abs(lw-layer_w)>3 or abs(lh-layer_h)>3:issues.add("Page geometry readback mismatch")
                    except Exception as e:failed("Page geometry readback",e)
                    graph.activate()
                    for key,axis in (("x",ax),("y",ay)):
                        obj="xb" if key=="x" else "yl"
                        try:
                            if axis["showTitle"]:
                                gl.axis(key).title=axis["title"]
                                safe(f"{obj}.fsize={axisfont:g};","Axis title size "+key)
                            else:safe("label -r "+obj+";","Remove axis title "+key)
                        except Exception as e:failed("Axis title "+key,e)
                    safe("page.legendupdatemode=2; page.legendshowhide=0;","Disable automatic legend changes")
                    safe("label -r legend;","Remove automatic legend")
                    if legend:
                        lines=[r"\l("+str(i)+") "+clean(text) for i,text in legend]
                        made=False
                        obj=None
                        try:
                            # Create real text directly, not a LabTalk placeholder.
                            obj=gl.add_label("\n".join(lines))
                            if obj is None:raise RuntimeError("Origin returned no text object")
                            obj.set_float("fsize",legendfont)
                            obj.set_int("attach",0)
                            obj.set_int("showframe",0)
                            obj.set_float("left",left/100*op.lt_float("page.width"))
                            obj.set_float("top",.15/page_h*op.lt_float("page.height"))
                            try:obj.name="XPSKey"
                            except Exception:pass
                            actual=obj.text
                            if not actual or "placeholder" in actual:raise RuntimeError("Legend text readback failed")
                            made=True
                            note("OK Static sample key created and positioned in page coordinates")
                        except Exception as e:
                            failed("Static sample legend creation",e)
                            if obj is not None:
                                try:obj.remove()
                                except Exception:pass
                            # Known working r22 API path. Keep the key editable even if
                            # positioning by page coordinates is unavailable.
                            try:
                                obj=gl.add_label("\n".join(lines),xhi if panel["reverse"] else xlo,yhi)
                                if obj is None:raise RuntimeError("No fallback label")
                                obj.set_float("fsize",legendfont)
                                try:obj.set_int("attach",0)
                                except Exception:pass
                                try:
                                    obj.set_float("left",left/100*op.lt_float("page.width"))
                                    obj.set_float("top",.15/page_h*op.lt_float("page.height"))
                                except Exception as e:failed("Fallback key positioning",e)
                                made=True
                                note("OK Static sample key fallback")
                            except Exception as e:failed("Static key fallback",e)
                        if made:counts["legends"]+=1
                        note(f"Panel {pn}: static sample-only legend entries={len(legend)}, creation={'reported OK' if made else 'failed'}.")
                    try:
                        obj=gl.add_label(clean(panel.get("region",panel["title"])))
                        if obj is not None:
                            obj.set_float("fsize",legendfont)
                            obj.set_int("attach",0)
                            obj.set_float("left",left/100*op.lt_float("page.width"))
                            obj.set_float("top",(legend_band+.15)/page_h*op.lt_float("page.height"))
                            del obj
                    except Exception as e:failed("Region label",e)
                    for annotation in panel.get("annotations",[]):
                        try:
                            if annotation["kind"]=="line":
                                obj=gl.add_line(annotation["x"],annotation["y"],annotation["x"],annotation["y2"])
                                if obj is None:raise RuntimeError("No line object")
                                obj.width=1
                                obj.type=1 if annotation["style"]=="dash" else 2
                            elif annotation.get("curveLabel"):
                                obj=add_curve_label(gl,annotation,panel["axes"],width,height,panel["reverse"])
                            else:
                                obj=gl.add_label(annotation["text"],annotation["x"],annotation["y"])
                                if obj is None:raise RuntimeError("No label object")
                                obj.set_int("attach",2)
                                obj.set_float("x1",annotation["x"])
                                obj.set_float("y1",annotation["y"])
                                obj.set_float("fsize",annotation.get("font",9))
                                obj.set_int("showframe",0)
                                if annotation.get("rotation"):obj.set_float("rotate",annotation["rotation"])
                            obj.color=rgb(annotation["color"])
                            counts["annotations"]=counts.get("annotations",0)+1
                        except Exception as e:failed("Peak annotation "+annotation["kind"],e)
                    note(f"Layout margins cm: legend={legend_band:.2f}, region={region_band:.2f}, bottom={bottom_margin:.2f}, side={side_margin:.2f}")
                    safe("doc -uw; page.zoomWhole=1;","Final graph refresh and whole-page view")
                    del gl,graph
                    gc.collect()
            finally:op.detach()
    except Exception as e:
        failed("Export aborted",e)
        raise
    finally:
        note("SUMMARY "+json.dumps(counts,sort_keys=True))
        note("Warnings: "+str(len(issues))+" distinct operation failures/mismatches.")
        try:
            report_path.parent.mkdir(parents=True,exist_ok=True)
            report_path.write_text("\n".join(report)+"\n",encoding="utf-8")
        except OSError:pass
    return (f"XPS r29: {counts['curves']} scientific curves + {counts['references']} fill references; "
            f"{counts['fill_verified']}/{counts['fill_expected']} component fills verified; {counts['legends']} compact legends created. "
            f"{len(issues)} diagnostic warnings. Use Save XPS diagnostic report in the companion. "
            "Combined panel geometry remains unsupported. Peak annotation objects created: " + str(counts.get("annotations",0)) + ".")

def validate(p):
    if isinstance(p,dict) and p.get('schema')=='plotbench.graph.v1' and p.get('module')=='XPS': return validate_xps(p)
    if not isinstance(p,dict) or p.get("schema")!="plotbench.graph.v1" or p.get("module") not in ("XRD","FTIR","DRS","TGA","MAGNETIC","PL","EMERSON","BET","XRF","DATAEXTRACT","ECHEM","RAMAN"): raise ValueError("Unsupported graph schema")
    if p.get("layout") not in {"manual","auto","overlay","focus"}: raise ValueError("Unsupported plot layout")
    curves=p["curves"]
    if not isinstance(curves,list) or not 1<=len(curves)<=50: raise ValueError("Expected 1–50 curves")
    count=0
    for c in curves:
        label(c["name"]);label(c["label"])
        if not re.fullmatch(r"#[0-9a-fA-F]{6}",c["color"]): raise ValueError("Invalid color")
        for key in (("display",) if p["module"]=="ECHEM" else ("raw","processed","display")):
            pts=c[key]
            if not isinstance(pts,list) or len(pts)<2: raise ValueError("Empty curve")
            count+=len(pts)
            if count>MAX_POINTS: raise ValueError("Package exceeds two million point pairs")
            for pt in pts:
                if not isinstance(pt,list) or len(pt)!=2: raise ValueError("Invalid XY pair")
                number(pt[0]);number(pt[1])
    if p["module"] in ("ECHEM","RAMAN"):
        for c in curves:
            if c.get("dash","solid") not in ("solid","dash","dot","dashdot","longdash","longdashdot"):raise ValueError("Invalid EChem line style")
            if not 0.1<=number(c.get("width",1.5))<=20:raise ValueError("Invalid EChem line width")
            if c.get("role","sample") not in ("sample","boundary"):raise ValueError("Invalid EChem curve role")
    if p["module"]=="DRS":
        if p.get("legendPosition","above") not in ("above","right","hidden"):raise ValueError("Invalid legend position")
        if p.get("graphKind") not in ("optical","tauc","original","km"):raise ValueError("Invalid DRS graph kind")
        for c in curves:
            if c.get("role","sample") not in ("sample","fit"):raise ValueError("Invalid curve role")
            if "fit" in c:
                fit=c["fit"]
                for k in ("eg","m","b","r2","lo","hi","points","model"):number(fit[k])
                if not 0<=fit["r2"]<=1 or not fit["lo"]<fit["hi"]:raise ValueError("Invalid fit metadata")
    for key in ("x","y"):
        a=p["axes"][key]
        if a.get("log") is True and number(a["min"])<=0:raise ValueError("Log axis requires positive minimum")
        label(a["title"])
        if number(a["max"])<=number(a["min"]) or number(a["step"])<0: raise ValueError("Invalid axis range")
        for k in ("numbers","marks","showTitle","line"):
            if not isinstance(a[k],bool): raise ValueError("Invalid visibility")
    if p.get("legendMode","standard") not in ("standard","left","right","above","hidden"):raise ValueError("Invalid curve legend mode")
    annotations=p.get("annotations",[])
    if not isinstance(annotations,list) or len(annotations)>50:raise ValueError("Invalid curve label count")
    for a in annotations:
        if not isinstance(a,dict) or a.get("kind")!="text":raise ValueError("Invalid curve label")
        label(a["text"]);number(a["x"]);number(a["y"])
        if not 6<=number(a["font"])<=36 or not re.fullmatch(r"#[0-9a-fA-F]{6}",a["color"]):raise ValueError("Invalid curve label style")
    f=p["figure"];label(f["title"])
    if "reverse" in f and not isinstance(f["reverse"],bool):raise ValueError("Invalid axis direction")
    if "aspectRatio" in f and not .1<=number(f["aspectRatio"])<=10:raise ValueError("Invalid frame aspect")
    for k in ("width","height","displayRatio","font","lineWidth"):
        if not 0<number(f[k])<=10000: raise ValueError("Invalid figure setting")
    for k in ("legend","grid"):
        if not isinstance(f[k],bool): raise ValueError("Invalid figure setting")
    return p
def xrd_page_geometry(ratio,font,labels,title,axes):
    """Frame ratio is independent of page margins; all dimensions in cm."""
    ratio=max(.1,min(10,number(ratio)))
    font=max(6,min(36,number(font)))
    width=18*min(1,ratio);height=width/ratio
    legendfont=min(10,font)
    band=(len(labels)*1.35*legendfont+10)/28.35 if labels else 0
    heading=(font*1.6+5)/28.35 if title else 0
    bottom=max(.85,(font*1.5+(font*2.1 if axes["x"]["showTitle"] else 0)+14)/28.35)
    side=max(.9,(font*3+12)/28.35)
    page_w=max(width+2*side,(max((len(s) for s in labels),default=0)*.7*legendfont+55)/28.35+2*side)
    page_h=height+band+heading+bottom+.25
    return dict(width=width,height=height,page_w=page_w,page_h=page_h,left=100*(page_w-width)/2/page_w,top=100*(band+heading+.25)/page_h,layer_w=100*width/page_w,layer_h=100*height/page_h,legendfont=legendfont,band=band,font=font)

def raman_page_geometry(ratio,font,labels,title,axes,right):
    """Compact Raman figure; reserve margins in physical units, not browser pixels."""
    ratio=max(1.15,min(1.85,number(ratio)))
    font=max(12,min(18,number(font)))
    legendfont=max(10,min(13,font-1))
    width=15.0
    height=width/ratio
    left=2.1 if axes["y"]["showTitle"] else 1.5
    bottom=1.65 if axes["x"]["showTitle"] else 1.05
    top=.65+(font*1.6/28.35 if title else 0)
    # Right legend fits the actual label length, with a modest gap.
    legend_w=(max((len(v) for v in labels),default=0)*.53*legendfont+32)/28.35 if labels and right else 0
    legend_h=len(labels)*1.25*legendfont/28.35+.3 if labels else 0
    band=legend_h if labels and not right else 0
    pw=left+width+.65+legend_w
    ph=top+band+max(height,legend_h if right else 0)+bottom
    return dict(width=width,height=height,page_w=pw,page_h=ph,left=100*left/pw,top=100*(top+band)/ph,layer_w=100*width/pw,layer_h=100*height/ph,legendfont=legendfont,band=band,font=font)

def export_xrd(p, session=None):
    """XPS r26 page/label method adapted to editable diffraction curves."""
    import contextlib, gc, datetime
    from pathlib import Path
    module=p["module"];revision={"XRD":45,"FTIR":17,"DRS":18,"TGA":11,"MAGNETIC":3,"PL":12,"EMERSON":8,"BET":5,"XRF":4,"DATAEXTRACT":10,"ECHEM":1,"RAMAN":2}[module]
    report_path=Path(os.environ.get("LOCALAPPDATA",str(Path.home())))/"PlotBenchConnect"/f"last-{module.lower()}-export-diagnostic.txt"
    report=[f"PlotBench Connect 2.2 beta | {module} r{revision}","No sample names or scientific data included.",datetime.datetime.now(datetime.timezone.utc).isoformat()]
    issues=set()
    def failed(what,e):
        issues.add(what);report.append("ERROR "+what+" ["+type(e).__name__+"]")
    def clean(s):return str(s).replace("\\","/").replace('"',"'").replace("%","％").replace("$","＄")
    f=p["figure"];ax=p["axes"];traces=[]
    try:
        with contextlib.redirect_stdout(sys.stderr):
            if session is None:import originpro as op
            else:op=session
            try:
                op.set_show(True)
                shared_sheet=None; shared_col=0
                if p.get("combinedWorkbook") is True:
                    shared_sheet=op.new_sheet("w",lname=(f["title"] or module)+" (plotted data)")
                    shared_sheet.cols=sum(2 if module=="ECHEM" else 14 if "fit" in c else 6 for c in p["curves"])
                for i,c in enumerate(p["curves"],1):
                    w=shared_sheet if shared_sheet is not None else op.new_sheet("w",lname=c["name"].strip() or module+" sample "+str(i))
                    col=shared_col if shared_sheet is not None else 0
                    if shared_sheet is None:w.cols=2 if module=="ECHEM" else 14 if module=="DRS" and "fit" in c else 6
                    for j,k in enumerate(("display",) if module=="ECHEM" else ("raw","processed","display")):
                        xy=c[k]
                        w.from_list(col+j*2,[v[0] for v in xy],lname=ax["x"]["title"] if module=="ECHEM" else (("Raw wavelength (nm)","Processed "+ax["x"]["title"],"Displayed "+ax["x"]["title"]) if module=="DRS" else ("Raw wavenumber","Processed wavenumber","Displayed wavenumber") if module=="FTIR" else ("Raw "+ax["x"]["title"],"Processed "+ax["x"]["title"],"Displayed "+ax["x"]["title"]) if module=="TGA" else ("Raw 2theta","Processed 2theta","Displayed X") if module=="XRD" else ("Raw X","Processed X","Displayed "+ax["x"]["title"]))[j],axis="X")
                        w.from_list(col+j*2+1,[v[1] for v in xy],lname=c["label"] if module=="ECHEM" else (c["name"]+" raw",c["name"]+" processed",c["label"])[j],axis="Y")
                    if module=="DRS" and c.get("role")=="fit":
                        w.from_list(col,[v[0] for v in c["display"]],lname="Fit photon energy (eV)",axis="X")
                        w.from_list(col+1,[v[1] for v in c["display"]],lname="Linear fit",axis="Y")
                    if module=="DRS" and "fit" in c:
                        fit=c["fit"]
                        for fi,(fk,fl) in enumerate((("eg","Eg (eV)"),("model","Tauc exponent"),("lo","Fit start (eV)"),("hi","Fit end (eV)"),("m","Slope"),("b","Intercept"),("r2","R squared"),("points","Fit points")),6):w.from_list(col+fi,[fit[fk]],lname=c["name"]+" "+fl)
                    traces.append((w.lt_range(False)+(f"!({col+1},{col+2})" if module=="ECHEM" else f"!({col+5},{col+6})"),c))
                    shared_col+=2 if module=="ECHEM" else 14 if "fit" in c else 6
                    del w
                if shared_sheet is not None:del shared_sheet
                gc.collect()
                if p.get("dataOnly") is True:
                    return f"{module} r{revision}: processed spectra workbook created ({len(traces)} samples)."
                graph=op.new_graph(template="line",lname=f["title"].strip() or module+" - PlotBench")
                gl=graph[0];graph.activate()
                gn=graph.name
                if not re.fullmatch(r"[A-Za-z0-9_]+",gn):raise ValueError("Unexpected graph identifier")
                def lt(cmd):
                    if gl.lt_exec(cmd) is False:raise RuntimeError("Command rejected")
                def safe(cmd,what):
                    try:lt(cmd);report.append("OK "+what);return True
                    except Exception as e:failed(what,e);return False
                entries=[]
                for i,(rng,c) in enumerate(traces,1):
                    plot=gl.add_plot(rng,type="s" if c.get("scatter") else "l")
                    if plot is None:raise RuntimeError("Cannot create diffraction curve")
                    try:k=plot.index()+1
                    except Exception:k=i
                    r,g,b=(int(c["color"][n:n+2],16) for n in (1,3,5))
                    safe(f"layer.plot{k}.color=color({r},{g},{b});","Curve color "+str(i))
                    safe("{range rr=["+gn+"]1!"+str(k)+"; set rr -w "+str(round(500*max(.1,min(20,c.get("width",f["lineWidth"]) if module in ("ECHEM","RAMAN") else f["lineWidth"]))))+"; set rr -pf 0;}","Curve width "+str(i))
                    if c.get("role") not in ("fit","boundary"):entries.append((k,c["label"]))
                    del plot
                if module not in ("ECHEM","RAMAN") and len(traces)>1 and not (module=="DRS" and p.get("graphKind")=="tauc") and not any(c.get("role")=="fit" or c.get("dash") or c.get("scatter") for _,c in traces):
                    if safe(f"layer -g 1 {len(traces)};","Group spectra"):
                        safe("{range rr=["+gn+"]1!1; set rr -gm 1;}","Independent group edit mode")
                        safe("layer.plot=1; set %C -gm 1;","Independent group fallback")
                        for k,(_,c) in enumerate(traces,1):
                            r,g,b=(int(c["color"][n:n+2],16) for n in (1,3,5))
                            safe(f"layer.plot{k}.color=color({r},{g},{b});","Restore individual color "+str(k))
                            safe("{range rr=["+gn+"]1!"+str(k)+"; set rr -w "+str(round(500*max(.1,min(20,f["lineWidth"]))))+"; set rr -pf 0;}","Restore individual line style "+str(k))
                if module!="XRD":
                    for k,(_,c) in enumerate(traces,1):
                        if module in ("ECHEM","RAMAN"):
                            style={"solid":0,"dash":1,"dot":2,"dashdot":3,"longdash":1,"longdashdot":3}[c.get("dash","solid")]
                            safe("{range rr=["+gn+"]1!"+str(k)+"; set rr -d "+str(style)+";}","EChem line style "+str(k))
                        elif c.get("role")=="fit" or c.get("dash"):safe("{range rr=["+gn+"]1!"+str(k)+"; set rr -d 1;}","Dashed fit "+str(k))
                if not f["legend"] or p.get("legendPosition")=="hidden" or p.get("legendMode","standard")!="standard":entries=[]
                geom=xrd_page_geometry(f.get("aspectRatio",f["displayRatio"]),f["font"],[s for _,s in entries],f["title"],ax)
                right_legend=p.get("legendPosition")=="right" and bool(entries)
                if module=="RAMAN":
                    geom=raman_page_geometry(f.get("aspectRatio",f["displayRatio"]),f["font"],[s for _,s in entries],f["title"],ax,right_legend)
                elif right_legend:
                    side=max(.9,(geom["font"]*3+12)/28.35)
                    legend_width=(max(len(s) for _,s in entries)*.7*geom["legendfont"]+55)/28.35
                    legend_height=(len(entries)*1.35*geom["legendfont"]+10)/28.35
                    heading=(geom["font"]*1.6+5)/28.35 if f["title"] else 0
                    bottom=max(.85,(geom["font"]*1.5+(geom["font"]*2.1 if ax["x"]["showTitle"] else 0)+14)/28.35)
                    pw=geom["width"]+2*side+legend_width;ph=max(geom["height"],legend_height)+heading+bottom+.25
                    geom.update(page_w=pw,page_h=ph,left=100*side/pw,top=100*(heading+.25)/ph,layer_w=100*geom["width"]/pw,layer_h=100*geom["height"]/ph,band=0)
                for key,method in (("x",gl.set_xlim),("y",gl.set_ylim)):
                    a=ax[key]
                    if a.get("log"):
                        safe(f"layer.{key}.type=2;","Logarithmic "+key+" axis")
                    method(a["min"],a["max"],a["step"] or None)
                    if key=="x" and f.get("reverse",False):safe("layer.x.reverse=1;","Reverse wavenumber axis")
                    for prop,v in (("showAxes",3 if a["line"] else 0),("showLabels",int(a["numbers"])),("ticks",5 if a["marks"] else 0),("label.pt",geom["font"]),("thickness",1.5 if module=="RAMAN" else 2)):
                        safe(f"layer.{key}.{prop}={v:g};",key+" "+prop)
                    try:gl.set_int(key+".showgrids",int(f["grid"]))
                    except Exception as e:failed(key+" grid",e)
                safe("page.kar=0; page.updatetoprinter=0;","Disable printer sizing")
                safe(f"page.width=round(page.resx*{geom['page_w']/2.54:.12g}); page.height=round(page.resy*{geom['page_h']/2.54:.12g});","Page dimensions")
                safe(f"layer.unit=1; layer.left={geom['left']:.8g}; layer.top={geom['top']:.8g}; layer.width={geom['layer_w']:.8g}; layer.height={geom['layer_h']:.8g};","Frame dimensions")
                if module=="RAMAN":
                    safe("layer.x.showgrids=0; layer.y.showgrids=0;","Clean Raman frame")
                safe("page.kar=1;","Lock page aspect")
                for key,obj in (("x","xb"),("y","yl")):
                    try:
                        gl.axis(key).title=ax[key]["title"] if ax[key]["showTitle"] else ""
                        safe(f"{obj}.fsize={geom['font']:g};","Axis title "+key)
                    except Exception as e:failed("Axis title "+key,e)
                safe("page.legendupdatemode=2; page.legendshowhide=0;","Disable automatic legend updates")
                safe("label -r legend;","Remove automatic legend")
                def static_label(txt,y,font,name,x=None):
                    obj=gl.add_label(txt)
                    if obj is None:raise RuntimeError("Missing label")
                    obj.set_float("fsize",font);obj.set_int("attach",0);obj.set_int("showframe",0)
                    obj.set_float("left",(geom["left"]/100 if x is None else x/geom["page_w"])*op.lt_float("page.width"))
                    obj.set_float("top",y/geom["page_h"]*op.lt_float("page.height"))
                    try:obj.name=name
                    except Exception:pass
                    if not obj.text:raise RuntimeError("Empty label")
                if entries:
                    try:static_label("\n".join(r"\l("+str(i)+") "+clean(s) for i,s in entries),geom["top"]/100*geom["page_h"] if right_legend else .15,geom["legendfont"],module+"Key",(geom["left"]+geom["layer_w"])/100*geom["page_w"]+.35 if right_legend else None)
                    except Exception as e:failed("Static legend",e)
                for annotation in p.get("annotations",[]):
                    try:
                        obj=add_curve_label(gl,annotation,ax,geom["width"],geom["height"],f.get("reverse",False))
                    except Exception as e:failed("Curve label",e)
                if f["title"]:
                    try:static_label(clean(f["title"]),geom["band"]+.15,geom["font"],module+"Title")
                    except Exception as e:failed("Graph title",e)
                try:
                    lt("pbpw=page.width/page.resx; pbph=page.height/page.resy; pblw=layer.width; pblh=layer.height;")
                    pw,ph,lw,lh=(op.lt_float(k) for k in ("pbpw","pbph","pblw","pblh"))
                    ratio=pw*lw/(ph*lh)
                    report.append(f"READ frame aspect={ratio:.5f}; expected={geom['width']/geom['height']:.5f}; plots={len(gl.plot_list())}; legend entries={len(entries)}")
                    if abs(ratio/(geom["width"]/geom["height"])-1)>.03:issues.add("Frame aspect mismatch")
                    if len(gl.plot_list())!=len(traces):issues.add("Plot count mismatch")
                except Exception as e:failed("Geometry readback",e)
                safe("doc -uw; page.zoomWhole=1;","Refresh graph")
            finally:
                if session is None:op.detach()
    except Exception as e:
        failed("Export aborted",e);raise
    finally:
        report.append("Warnings: "+str(len(issues)))
        try:
            report_path.parent.mkdir(parents=True,exist_ok=True)
            report_path.write_text("\n".join(report)+"\n",encoding="utf-8")
        except OSError:pass
    return f"{module} r{revision}: {len(traces)} editable curves and worksheets; {len(issues)} diagnostic warnings. Peak and reference annotations not exported."

def validate_batch(p):
    if not isinstance(p,dict) or p.get("schema")!="plotbench.graph.v1" or p.get("module") not in ("DRS","TGA","MAGNETIC","PL","EMERSON","BET","XRF","DATAEXTRACT","ECHEM","RAMAN"):
        raise ValueError("Invalid batch")
    graphs=p.get("graphs")
    if not isinstance(graphs,list) or len(graphs)>12 or not (graphs or p.get("tables")):raise ValueError("Expected up to 12 graph packages or data tables")
    total=0
    for g in graphs:
        if not isinstance(g,dict) or g.get("module")!=p["module"] or "graphs" in g:raise ValueError("Invalid graph member")
        validate(g)
        total+=sum(len(c[k]) for c in g["curves"] for k in (("display",) if p["module"]=="ECHEM" else ("raw","processed","display")))
    if total>MAX_POINTS:raise ValueError("Batch exceeds two million point pairs")
    rows=p.get("analysisRows",[])
    if not isinstance(rows,list) or len(rows)>10000:raise ValueError("Invalid analysis rows")
    if rows and p["module"]!="TGA":raise ValueError("Unexpected analysis rows")
    for row in rows:
        if not isinstance(row,list) or len(row)!=10:raise ValueError("Invalid analysis row")
        for v in row[:3]:label(v)
        for v in row[3:9]:
            if v is not None:number(v)
        if not isinstance(row[9],bool):raise ValueError("Invalid boundary flag")
    tables=p.get("tables",[])
    if not isinstance(tables,list) or len(tables)>50:raise ValueError("Invalid tables")
    cells=0
    for t in tables:
        label(t["name"]); headers=t["headers"]; rows=t["rows"]
        if not isinstance(headers,list) or not 1<=len(headers)<=100 or not isinstance(rows,list):raise ValueError("Invalid table dimensions")
        for k in headers:label(k)
        cells+=len(headers)*len(rows)
        if cells>2*MAX_POINTS:raise ValueError("Table cell limit exceeded")
        for row in rows:
            if not isinstance(row,list) or len(row)!=len(headers):raise ValueError("Invalid table row")
            for v in row:
                if v is None or isinstance(v,bool):continue
                if isinstance(v,str):label(v)
                else:number(v)
    return p

def export_batch(p):
    import contextlib
    from pathlib import Path
    with contextlib.redirect_stdout(sys.stderr):
        import originpro as op
        done=0; messages=[]; reports=[]
        try:
            op.set_show(True)
            for g in p["graphs"]:
                messages.append(export_xrd(g,session=op));done+=1
                try:
                    path=Path(os.environ.get("LOCALAPPDATA",str(Path.home())))/"PlotBenchConnect"/f"last-{p['module'].lower()}-export-diagnostic.txt"
                    reports.append(path.read_text(encoding="utf-8"))
                except OSError:pass
            rows=p.get("analysisRows",[])
            if rows:
                w=op.new_sheet("w",lname="TGA analysis results")
                headers=("Sample","Event","Axis","Start","End","Peak","Loss (% initial)","Loss (mg)","Residue (%)","Edge limited")
                w.cols=len(headers)
                for i,header in enumerate(headers):
                    w.from_list(i,["" if r[i] is None else str(r[i]) if i==9 else r[i] for r in rows],lname=header)
                del w
            for t in p.get("tables",[]):
                w=op.new_sheet("w",lname=t["name"]);w.cols=len(t["headers"])
                for i,k in enumerate(t["headers"]):
                    w.from_list(i,["" if r[i] is None else str(r[i]) if isinstance(r[i],bool) else r[i] for r in t["rows"]],lname=k)
                del w
            if reports:
                try:path.write_text("\n--- Next graph ---\n".join(reports),encoding="utf-8")
                except OSError:pass
        except Exception as e:
            raise RuntimeError(f"Completed {done} of {len(p['graphs'])} export items in Origin; {e}") from e
        finally:op.detach()
    return f"{p['module']}: completed {done} export items in one Origin session. "+("Analysis worksheet created. " if p.get("analysisRows") else "")+"Tables: "+str(len(p.get("tables",[])))+". Save the project in Origin when ready. "+" ".join(messages)

def export(p):
    if "graphs" in p:return export_batch(validate_batch(p))
    if p.get("module")=="XPS":return export_xps(p)
    return export_xrd(p)

def choose_origin_project():
    # Always ask locally, even when companion approval is skipped.
    import tkinter as tk
    from tkinter import messagebox
    root=tk.Tk();root.withdraw();root.attributes("-topmost",True)
    try:
        answer=messagebox.askyesnocancel("PlotBench — Origin project",
            "Use the current Origin project?\n\nYes: add new worksheets and graphs to the current project (start Origin if needed).\nNo: open a separate new Origin instance.\nCancel: do not export.\n\nExisting projects will not be cleared or saved automatically.",parent=root)
        return None if answer is None else "current" if answer else "new"
    finally:root.destroy()

def main():
    if os.name=="nt":
        import msvcrt
        msvcrt.setmode(sys.stdin.fileno(),os.O_BINARY)
        msvcrt.setmode(sys.stdout.fileno(),os.O_BINARY)
    try:
        msg=read_message()
        if msg.get("type")=="ping":
            ready=importlib.util.find_spec("originpro") is not None
            respond(ready,"PlotBench Connect 2.7.2 beta / Raman r2 / EChem r1 / XPS r29 / XRD r45 / FTIR r17 / DRS r18 / TGA r10; native connector available; originpro package "+("found. Origin license/automation is verified on export." if ready else "missing."))
        elif msg.get("type")=="export":
            payload=msg["payload"]
            validated=validate_batch(payload) if isinstance(payload,dict) and "graphs" in payload else validate(payload)
            mode=choose_origin_project()
            if mode is None:
                respond(False,"Export cancelled; no Origin changes made.")
                return
            if mode=="current":
                import contextlib
                with contextlib.redirect_stdout(sys.stderr):
                    import originpro as op
                    op.attach()
            # New mode deliberately uses OriginPro's default fresh Application
            # connection in this one-request host process; never call op.new().
            respond(True,export(validated))
        else: raise ValueError("Unsupported request")
    except Exception as e:
        respond(False,"Export failed: "+str(e)+"; check Origin for any partially created worksheets or graphs.")
if __name__=="__main__": main()
