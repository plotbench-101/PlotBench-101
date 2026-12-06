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
        for key in ("raw","processed","display"):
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
    import contextlib
    warnings=["Panel grids are exported as separate editable graphs. Component fills, peak annotations and exact marker styling are not yet reproduced."]
    with contextlib.redirect_stdout(sys.stderr):
        import originpro as op
        try:
            op.set_show(True)
            for panel in p["panels"]:
                graph=op.new_graph(template="line",lname=panel["title"])
                gl=graph[0]
                groups={}
                for idx in panel["indices"]:
                    c=p["curves"][idx]
                    key=(c["sample"],c["region"],c["source"])
                    groups.setdefault(key,[]).append((idx,c))
                locations={}
                for key,items in groups.items():
                    w=op.new_sheet("w",lname=key[0]+" - "+key[1])
                    w.cols=6*len(items)
                    for n,(idx,c) in enumerate(items):
                        col=n*6
                        for j,k in enumerate(("raw","processed","display")):
                            xy=c[k]
                            w.from_list(col+j*2,[v[0] for v in xy],lname=k.capitalize()+" binding energy (eV)",axis="X")
                            w.from_list(col+j*2+1,[float("nan") if v[1] is None else v[1] for v in xy],lname=c["label"] if k=="display" else c["channel"]+" "+k,axis="Y")
                        locations[idx]=(w,col)
                for idx in panel["indices"]:
                    c=p["curves"][idx];w,col=locations[idx]
                    plot=gl.add_plot(w,colx=col+4,coly=col+5,type="s" if c["markers"] else "line")
                    plot.color=c["color"]
                    try:
                        if c["markers"]: plot.symbol_size=c["markerSize"]
                        else: plot.set_float("width",c["width"])
                    except Exception: warnings.append("Some line or marker sizes may differ.")
                gl.rescale()
                for key,method in (("x",gl.set_xlim),("y",gl.set_ylim)):
                    a=panel["axes"][key]
                    lo,hi=a["min"],a["max"]
                    if key=="x" and panel["reverse"]: lo,hi=hi,lo
                    method(lo,hi,a["step"] or None)
                    gl.axis(key).title=a["title"] if a["showTitle"] else ""
                    try: gl.set_int(key+".showgrids",int(panel["grid"]))
                    except Exception: pass
                try:
                    legend=gl.label("Legend")
                    legend.text="\n".join(r"\l("+str(i)+") "+r"%("+str(i)+",@L)" for i in range(1,len(panel["indices"])+1))
                except Exception: warnings.append("Legend formatting may differ.")
                graph.activate()
        finally:
            op.detach()
    return f"Created {len(p['panels'])} editable XPS graph(s) and associated worksheets. "+" ".join(dict.fromkeys(warnings))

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
