"""PilotBench local DC2200 bridge. Loopback only; no remote hardware access."""
import csv, json, math, secrets, threading, time, datetime, pathlib, webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import pyvisa

ROOT=pathlib.Path(__file__).resolve().parent
HOST="127.0.0.1:8765"
LOCK=threading.RLock()
STOP=threading.Event()
STATE={"running":False,"message":"Ready","events":[],"steps":[],"elapsed":0,"step":None,"measured":None}
TOKEN=secrets.token_urlsafe(32)
WORKER=None

def resources():
    with pyvisa.ResourceManager() as rm:
        return [r for r in rm.list_resources() if "0x1313" in r.lower() and "0x80c8" in r.lower()]

def inspect(inst):
    ident=inst.query("*IDN?").strip()
    if "DC2200" not in ident.upper(): raise ValueError("Not a DC2200")
    term=int(float(inst.query("OUTPUT1:TERMINAL?")))
    if term not in (1,2): raise ValueError("Unknown terminal")
    head=inst.query(f"SYSTEM:TERMINAL{term}:HTYPE?").strip()
    rated=float(inst.query(f"SYSTEM:TERMINAL{term}:HEAD:CURRENT?"))
    limit=float(inst.query("SOURCE1:CURRENT:LIMIT?"))
    allowed=float(inst.query("SOURCE1:CCURENT? MAX"))
    if not all(math.isfinite(x) and x>0 for x in (rated,limit,allowed)):
        raise ValueError("Cannot verify LED current limits")
    return dict(idn=ident,terminal=term,head=head,max_a=min(rated,limit,allowed))

def validate(body):
    steps=body["steps"]
    maximum=float(body["max_a"])
    if not math.isfinite(maximum) or maximum<=0: raise ValueError("Invalid maximum")
    if not isinstance(steps,list) or not 1<=len(steps)<=5000: raise ValueError("Invalid step count")
    result=[]; t=0
    for s in steps:
        a=float(s["amps"]); d=float(s["dur"])
        if not math.isfinite(a) or not math.isfinite(d) or not 0<=a<=maximum or not 0<d<=31536000:
            raise ValueError("Invalid current or duration")
        result.append(dict(amps=a,dur=d,start=t,label=str(s["label"])[:100],state="ON" if a else "OFF",pct=a/maximum*100))
        t+=d
    if not any(s["amps"]>0 for s in result): raise ValueError("No illuminated steps")
    return result,maximum

def event(w,fh,kind,label="",amps=None,measured=None,elapsed=0):
    e=dict(timestamp=datetime.datetime.now().isoformat(timespec="milliseconds"),elapsed=elapsed,event=kind,label=label,amps=amps,measured=measured)
    w.writerow(e);fh.flush()
    with LOCK: STATE["events"].append(e)

def run(resource,steps,maximum):
    rm=inst=None; outcome="Error"; off_ok=False; t0=None
    log_dir=ROOT/"logs"; 
    try:
        log_dir.mkdir(exist_ok=True)
        path=log_dir/("dc2200_"+datetime.datetime.now().strftime("%Y%m%d_%H%M%S_%f")+".csv")
        path.with_suffix(".program.json").write_text(json.dumps(steps,indent=2))
        with path.open("w",newline="",encoding="utf-8") as fh:
            w=csv.DictWriter(fh,fieldnames=["timestamp","elapsed","event","label","amps","measured"]);w.writeheader()
            rm=pyvisa.ResourceManager();inst=rm.open_resource(resource);inst.timeout=2500
            info=inspect(inst)
            if abs(info["max_a"]-maximum)>1e-8: raise ValueError("LED/current limit changed; detect again")
            inst.write("OUTPUT1:STATE OFF")
            inst.write("SOURCE1:MODE CC")
            info2=inspect(inst)
            if info2!=info: raise ValueError("LED or limit changed after CC setup")
            t0=time.monotonic();event(w,fh,"START")
            is_on=False; current=None
            for s in steps:
                if STOP.is_set():break
                if s["amps"]>0:
                    if current!=s["amps"]:
                        inst.write(f"SOURCE1:CCURENT:CURRENT {s['amps']:.6f}");current=s["amps"]
                    if STOP.is_set():break
                    err=inst.query("SYSTEM:ERROR?").strip()
                    if not err.startswith(("0,","+0,")): raise RuntimeError(err)
                    if STOP.is_set():break
                    if not is_on:inst.write("OUTPUT1:STATE ON");is_on=True
                elif is_on:inst.write("OUTPUT1:STATE OFF");is_on=False
                # Time each step from actual transition; never silently shorten a hold.
                start=time.monotonic();deadline=start+s["dur"];measured=None
                with LOCK: STATE.update(step=s,measured=None)
                if is_on and s["dur"]>=1 and not STOP.wait(.1):
                    try:
                        measured=float(inst.query("SENSE3:CURRENT:DATA?"))
                        if not math.isfinite(measured):measured=None
                    except Exception:raise RuntimeError("Measured-current query failed")
                event(w,fh,s["state"],s["label"],s["amps"],measured,start-t0)
                with LOCK:STATE["measured"]=measured
                while not STOP.is_set():
                    now=time.monotonic()
                    with LOCK:STATE["elapsed"]=min(s["start"]+s["dur"],s["start"]+max(0,now-start))
                    if now>=deadline:break
                    STOP.wait(min(.1,deadline-now))
            outcome="Stopped" if STOP.is_set() else "Completed"
            inst.write("OUTPUT1:STATE OFF")
            off_ok=inst.query("OUTPUT1:STATE?").strip().upper() in ("0","OFF")
            event(w,fh,"OFF" if off_ok else "OFF_UNCONFIRMED",outcome,elapsed=time.monotonic()-t0)
    except Exception as e:
        outcome="Error: "+str(e)
    finally:
        if inst is not None:
            try:
                inst.write("OUTPUT1:STATE OFF")
                off_ok=inst.query("OUTPUT1:STATE?").strip().upper() in ("0","OFF")
            except Exception:off_ok=False
            try:inst.close()
            except Exception:pass
        if rm is not None:
            try:rm.close()
            except Exception:pass
        with LOCK:
            STATE.update(running=False,step=None,measured=None,message=outcome+(" · LED OFF confirmed" if off_ok else " · LED state unconfirmed; check controller directly"))

class Handler(BaseHTTPRequestHandler):
    def send_data(self,data,code=200,kind="application/json"):
        if not isinstance(data,bytes):data=json.dumps(data,allow_nan=False).encode()
        self.send_response(code);self.send_header("Content-Type",kind);self.send_header("Content-Length",str(len(data)));self.send_header("Cache-Control","no-store");self.send_header("X-Content-Type-Options","nosniff");self.send_header("Referrer-Policy","no-referrer");self.end_headers();self.wfile.write(data)
    def valid(self):return self.headers.get("Host")==HOST
    def do_GET(self):
        if not self.valid():return self.send_data({"error":"Invalid host"},403)
        try:
            if self.path=="/" or self.path=="/index.html":
                html=(ROOT/"index.html").read_text(encoding="utf-8").replace("<script>","<script>window.bridgeToken="+json.dumps(TOKEN)+";")
                return self.send_data(html.encode(),kind="text/html; charset=utf-8")
            if self.path=="/favicon.svg":
                return self.send_data((ROOT.parent/"favicon.svg").read_bytes(),kind="image/svg+xml")
            if self.headers.get("X-PilotBench-Token")!=TOKEN:return self.send_data({"error":"Unauthorized"},403)
            if self.path=="/api/status":
                with LOCK:return self.send_data(STATE)
            if self.path=="/api/devices":
                with LOCK:
                    if STATE["running"]:raise ValueError("Run active")
                    return self.send_data({"devices":resources()})
            return self.send_data({"error":"Not found"},404)
        except Exception as e:return self.send_data({"error":str(e)},400)
    def do_POST(self):
        global WORKER
        if not self.valid() or self.headers.get("Origin")!="http://"+HOST or self.headers.get("X-PilotBench-Token")!=TOKEN:return self.send_data({"error":"Unauthorized origin"},403)
        try:
            n=int(self.headers.get("Content-Length","0"))
            if not 0<n<=2000000:raise ValueError("Invalid body size")
            body=json.loads(self.rfile.read(n))
            if self.path=="/api/stop":
                STOP.set();return self.send_data({"ok":True})
            with LOCK:
                if STATE["running"]:raise ValueError("Run active")
                resource=body["resource"]
                if resource not in resources():raise ValueError("Select detected DC2200 USB resource")
                if self.path=="/api/detect":
                    with pyvisa.ResourceManager() as rm:
                        with rm.open_resource(resource) as inst:
                            inst.timeout=2500
                            return self.send_data(inspect(inst))
                if self.path=="/api/start":
                    steps,maximum=validate(body)
                    STOP.clear();STATE.update(running=True,message="Starting",events=[],steps=steps,elapsed=0,step=None,measured=None)
                    WORKER=threading.Thread(target=run,args=(resource,steps,maximum),daemon=False);WORKER.start()
                    return self.send_data({"ok":True})
            return self.send_data({"error":"Not found"},404)
        except Exception as e:return self.send_data({"error":str(e)},400)

if __name__=="__main__":
    server=ThreadingHTTPServer(("127.0.0.1",8765),Handler)
    print("PilotBench Light Control: http://"+HOST+" — Ctrl+C requests stop")
    webbrowser.open("http://"+HOST)
    try:server.serve_forever()
    except KeyboardInterrupt:pass
    finally:
        STOP.set()
        if WORKER:WORKER.join()
        server.server_close()
