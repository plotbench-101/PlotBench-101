"""Loopback-only PlotBench companion. Pair per run; approve each export locally."""
import hmac, json, os, queue, secrets, struct, subprocess, sys, threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import tkinter as tk
from tkinter import ttk, messagebox

ORIGIN="https://plotbench-101.github.io"
HOST="127.0.0.1"
PORT=47831
LIMIT=60*1024*1024
ASSETS=Path(getattr(sys,"_MEIPASS",Path(__file__).parent))
TOKEN=secrets.token_urlsafe(32)
INSTANCE=secrets.token_hex(12)
requests=queue.Queue(maxsize=1)
closing=threading.Event()

def invoke(payload):
    data=json.dumps({"type":"export","payload":payload},allow_nan=False).encode("utf-8")
    if len(data)>LIMIT: raise ValueError("Native message too large.")
    r=subprocess.run([str(ASSETS/"plotbench-host.exe")],
        input=struct.pack("<I",len(data))+data,capture_output=True,timeout=240,
        creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
    if len(r.stdout)<4: raise RuntimeError(f"Origin host returned no response (exit {r.returncode}). Check Origin installation and license.")
    n=struct.unpack("<I",r.stdout[:4])[0]
    if n!=len(r.stdout)-4: raise RuntimeError("Invalid host response.")
    return json.loads(r.stdout[4:])

class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(8)
    def log_message(self,*args): pass
    def permitted(self):
        return self.headers.get("Host")==f"{HOST}:{PORT}" and self.headers.get("Origin")==ORIGIN
    def cors(self):
        self.send_header("Access-Control-Allow-Origin",ORIGIN)
        self.send_header("Vary","Origin")
        self.send_header("Cache-Control","no-store")
        self.send_header("X-Content-Type-Options","nosniff")
    def reply(self,status,data):
        b=json.dumps(data).encode("utf-8")
        self.send_response(status)
        if self.permitted(): self.cors()
        self.send_header("Content-Type","application/json")
        self.send_header("Content-Length",str(len(b)))
        self.end_headers()
        try:self.wfile.write(b)
        except OSError:pass
    def do_OPTIONS(self):
        if not self.permitted() or self.path not in ("/status","/pair","/export"):
            self.reply(403,{"ok":False});return
        self.send_response(204);self.cors()
        self.send_header("Access-Control-Allow-Methods","GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers","Content-Type, X-PlotBench-Token, X-PlotBench-Request")
        if self.headers.get("Access-Control-Request-Private-Network")=="true":
            self.send_header("Access-Control-Allow-Private-Network","true")
        self.end_headers()
    def do_GET(self):
        if not self.permitted() or self.path!="/status":
            self.reply(403,{"ok":False});return
        self.reply(200,{"ok":True,"version":"2.7.2-beta","instance":INSTANCE,"ramanExportRevision":2,"echemExportRevision":1,"xpsExportRevision":29,"xrdExportRevision":45,"ftirExportRevision":17,"drsExportRevision":18,"tgaExportRevision":11,"magneticExportRevision":3,"plExportRevision":12,"emersonExportRevision":8,"betExportRevision":5,"xrfExportRevision":4,"dataextractExportRevision":10,"modules":["XRD","XPS","FTIR","DRS","TGA","MAGNETIC","PL","EMERSON","BET","XRF","DATAEXTRACT","ECHEM","RAMAN"],"service":"PlotBench Connect"})
    def do_POST(self):
        if not self.permitted() or self.headers.get("X-PlotBench-Request")!="1":
            self.reply(403,{"ok":False,"message":"Untrusted request."});return
        if self.path not in ("/pair","/export"):
            self.reply(404,{"ok":False});return
        if self.path=="/export" and not hmac.compare_digest(self.headers.get("X-PlotBench-Token",""),TOKEN):
            self.reply(401,{"ok":False,"message":"Connect to PlotBench again."});return
        if self.headers.get("Transfer-Encoding") or self.headers.get_content_type()!="application/json":
            self.reply(400,{"ok":False});return
        try:
            n=int(self.headers.get("Content-Length","-1"))
            if not 0<n<=(LIMIT if self.path=="/export" else 128):raise ValueError("Invalid message length.")
            raw=self.rfile.read(n)
            if len(raw)!=n:raise ValueError("Incomplete message.")
            data=json.loads(raw)
            if self.path=="/export":
                if not isinstance(data,dict) or data.get("schema")!="plotbench.graph.v1" or data.get("module") not in ("XRD","XPS","FTIR","DRS","TGA","MAGNETIC","PL","EMERSON","BET","XRF","DATAEXTRACT","ECHEM","RAMAN"):raise ValueError("Unsupported data.")
                members=data.get("graphs",[data])
                if not isinstance(members,list) or len(members)>12 or not (members or data.get("tables")):raise ValueError("Invalid batch.")
                for g in members:
                    if not isinstance(g,dict) or not isinstance(g.get("curves"),list) or not 1<=len(g["curves"])<=50:raise ValueError("Invalid curves.")
            event=threading.Event()
            item={"path":self.path,"data":data,"event":event,"result":None,"cancel":False}
            requests.put_nowait(item)
        except (ValueError,TypeError,queue.Full,OSError) as e:
            self.reply(400,{"ok":False,"message":str(e) or "Connector busy."});return
        # The GUI confirms every pairing and export before any Origin automation.
        if not event.wait(300):
            item["cancel"]=True
            self.reply(408,{"ok":False,"message":"Request timed out. Check Origin before retrying."});return
        self.reply(200,item["result"])

def main():
    app=tk.Tk();app.title("PlotBench Connect");app.geometry("690x610");app.minsize(540,370)
    try:app.iconbitmap(str(ASSETS/"plotbench.ico"))
    except tk.TclError:pass
    frame=ttk.Frame(app,padding=24);frame.pack(fill="both",expand=True)
    ttk.Label(frame,text="PlotBench Connect",font=("Segoe UI",22,"bold")).pack(anchor="w")
    ttk.Label(frame,text="Local Origin integration · 2.7.2 beta / Raman r2 / EChem r1 / XPS r29 / XRD r45 / FTIR r17 / DRS r18 / TGA r11 + all analysis modules").pack(anchor="w")
    status=tk.StringVar(value="Starting local connection…")
    ttk.Label(frame,textvariable=status,wraplength=480).pack(anchor="w",pady=16)
    ttk.Label(frame,text="Keep this window open while exporting. Only the official PlotBench website is permitted; you can choose to approve exports once per session. Closing this window disconnects the browser.",wraplength=480).pack(anchor="w")
    try:server=HTTPServer((HOST,PORT),Handler)
    except OSError as e:
        status.set("Cannot start connector. Close another running copy or check the port: "+str(e))
        ttk.Button(frame,text="Close",command=app.destroy).pack(anchor="w",pady=12);app.mainloop();return
    threading.Thread(target=server.serve_forever,daemon=True).start()
    status.set("Ready · Raman / EChem / XPS / XRD / FTIR / DRS / TGA. Return to PlotBench and check connection.")
    active=[False]
    skip_confirm=tk.BooleanVar(value=True)
    ttk.Checkbutton(frame,text="Allow exports without asking again for this session",variable=skip_confirm).pack(anchor="w",pady=(8,0))
    def finish(item,result):
        item["result"]=result;item["event"].set();active[0]=False
        status.set(result.get("message","Connected. Ready to export."))
    def poll():
        if not active[0]:
            try:item=requests.get_nowait()
            except queue.Empty:item=None
            if item and not item["cancel"]:
                active[0]=True
                if item["path"]=="/pair":
                    ok=messagebox.askyesno("Connect PlotBench","Allow the official PlotBench website to connect for this session?",parent=app)
                    finish(item,{"ok":True,"token":TOKEN,"message":"Connected."} if ok else {"ok":False,"message":"Connection declined."})
                else:
                    count=sum(len(g["curves"]) for g in item["data"].get("graphs",[item["data"]]))
                    ok=skip_confirm.get() or messagebox.askyesno("Export to Origin",f"Create editable Origin worksheets and a graph from {count} {item['data']['module']} curve(s)?",parent=app)
                    if not ok:finish(item,{"ok":False,"message":"Export cancelled."})
                    elif item["cancel"]:finish(item,{"ok":False,"message":"Request expired."})
                    else:
                        status.set("Exporting to Origin…")
                        def run():
                            try:r=invoke(item["data"])
                            except Exception as e:r={"ok":False,"message":"Export failed: "+str(e)}
                            results.put((item,r))
                        threading.Thread(target=run,daemon=True).start()
        try:item,result=results.get_nowait();finish(item,result)
        except queue.Empty:pass
        app.after(100,poll)
    results=queue.Queue()
    def close():
        if active[0]:
            messagebox.showinfo("PlotBench Connect","Finish or cancel the current request before closing.",parent=app);return
        closing.set();app.destroy()
    def save_report(module='XPS'):
        from tkinter import filedialog
        import shutil
        source=Path(os.environ.get("LOCALAPPDATA",str(Path.home())))/"PlotBenchConnect"/f"last-{module.lower()}-export-diagnostic.txt"
        if not source.is_file():
            messagebox.showinfo("PlotBench Connect",f"No {module} export diagnostic yet. Run an export first.",parent=app)
            return
        dest=filedialog.asksaveasfilename(parent=app,title=f"Save {module} diagnostic report",initialfile=f"PlotBench_{module}_diagnostic.txt",defaultextension=".txt",filetypes=[("Text report","*.txt")])
        if dest:
            try:shutil.copyfile(source,dest);messagebox.showinfo("PlotBench Connect","Diagnostic report saved.",parent=app)
            except OSError as e:messagebox.showerror("PlotBench Connect",str(e),parent=app)
    ttk.Button(frame,text="Save XPS diagnostic report",command=save_report).pack(anchor="w",pady=(8,0))
    ttk.Button(frame,text="Save XRD diagnostic report",command=lambda:save_report("XRD")).pack(anchor="w",pady=(4,0))
    ttk.Button(frame,text="Save FTIR diagnostic report",command=lambda:save_report("FTIR")).pack(anchor="w",pady=(4,0))
    ttk.Button(frame,text="Save DRS diagnostic report",command=lambda:save_report("DRS")).pack(anchor="w",pady=(4,0))
    ttk.Button(frame,text="Save Raman diagnostic report",command=lambda:save_report("RAMAN")).pack(anchor="w",pady=(4,0))
    ttk.Button(frame,text="Save TGA diagnostic report",command=lambda:save_report("TGA")).pack(anchor="w",pady=(4,0))
    ttk.Button(frame,text="Disconnect and close",command=close).pack(anchor="w",pady=12)
    app.protocol("WM_DELETE_WINDOW",close);app.after(100,poll);app.mainloop()
    server.shutdown();server.server_close()
if __name__=="__main__":main()
