"""PlotBench Connect beta setup. Current-user install; no shell or admin needed."""
import json, os, re, shutil, struct, subprocess, sys, threading, queue
from pathlib import Path
import tkinter as tk
from tkinter import ttk, messagebox
import winreg

HOME = Path(os.environ["LOCALAPPDATA"])
DEST = HOME / "PlotBenchConnect"
HOST = "org.plotbench.connect"
KEYS = [r"Software\Google\Chrome\NativeMessagingHosts"+"\\"+HOST,
        r"Software\Microsoft\Edge\NativeMessagingHosts"+"\\"+HOST]
ROOTS = [HOME/"Google"/"Chrome"/"User Data", HOME/"Microsoft"/"Edge"/"User Data"]
ID = re.compile(r"[a-p]{32}\Z")
ASSETS = Path(getattr(sys, "_MEIPASS", Path(__file__).parent))
def discover():
    found=set()
    for root in ROOTS:
        if not root.is_dir(): continue
        for profile in root.iterdir():
            if not profile.is_dir(): continue
            for name in ("Preferences","Secure Preferences"):
                try:
                    settings=json.loads((profile/name).read_text(encoding="utf-8"))["extensions"]["settings"]
                    for eid, value in settings.items():
                        if not ID.fullmatch(eid): continue
                        manifest=value.get("manifest",{})
                        if manifest.get("name")!="PlotBench Connect":
                            p=Path(value.get("path",""))
                            if not p.is_absolute(): p=profile/"Extensions"/p
                            try: manifest=json.loads((p/"manifest.json").read_text(encoding="utf-8"))
                            except (OSError,ValueError): continue
                        if manifest.get("name")=="PlotBench Connect" and "nativeMessaging" in manifest.get("permissions",[]): found.add(eid)
                except (OSError,ValueError,KeyError,TypeError): continue
    return sorted(found)

def ping(exe):
    payload=b'{"type":"ping"}'
    r=subprocess.run([str(exe)],input=struct.pack("<I",len(payload))+payload,
        capture_output=True,timeout=60,creationflags=subprocess.CREATE_NO_WINDOW)
    if len(r.stdout)<4: raise RuntimeError("Host returned no response. "+r.stderr.decode(errors="replace")[-500:])
    n=struct.unpack("<I",r.stdout[:4])[0]
    if n!=len(r.stdout)-4: raise RuntimeError("Invalid host response.")
    response=json.loads(r.stdout[4:])
    if not response.get("ok"): raise RuntimeError(response.get("message","Host check failed"))
    return response["message"]

def register(ids):
    if not ids or not all(ID.fullmatch(v) for v in ids): raise ValueError("Enter a valid installed extension ID.")
    DEST.mkdir(parents=True,exist_ok=True)
    source=ASSETS/"plotbench-host.exe"
    if not source.is_file(): raise RuntimeError("This setup is missing its bundled native host.")
    # Test the bundled binary before registering it.
    result=ping(source)
    target=DEST/"plotbench-host.exe"
    tmp=DEST/"plotbench-host.new"
    shutil.copyfile(source,tmp)
    os.replace(tmp,target)
    manifest=DEST/"host.json"
    data={"name":HOST,"description":"PlotBench Origin connector","path":str(target),
          "type":"stdio","allowed_origins":["chrome-extension://"+v+"/" for v in ids]}
    manifest.write_text(json.dumps(data,ensure_ascii=True,indent=2),encoding="ascii")
    for key in KEYS:
        for view in (winreg.KEY_WOW64_32KEY,winreg.KEY_WOW64_64KEY):
            with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER,key,0,winreg.KEY_WRITE|view) as k:
                winreg.SetValueEx(k,"",0,winreg.REG_SZ,str(manifest))
    return "Installed for this Windows user. "+result

def uninstall():
    for key in KEYS:
        for view in (winreg.KEY_WOW64_32KEY,winreg.KEY_WOW64_64KEY):
            try: winreg.DeleteKeyEx(winreg.HKEY_CURRENT_USER,key,view,0)
            except FileNotFoundError: pass
    for name in ("host.json","plotbench-host.exe","plotbench-host.new"):
        try: (DEST/name).unlink()
        except FileNotFoundError: pass
    return "Native connector removed. Remove the browser extension separately if desired."

def main():
    app=tk.Tk()
    app.title("PlotBench Connect · Setup")
    app.geometry("570x430"); app.minsize(520,410)
    try: app.iconbitmap(str(ASSETS/"plotbench.ico"))
    except tk.TclError: pass
    frame=ttk.Frame(app,padding=24); frame.pack(fill="both",expand=True)
    ttk.Label(frame,text="PlotBench Connect",font=("Segoe UI",22,"bold")).pack(anchor="w")
    ttk.Label(frame,text="Origin integration · Windows beta",font=("Segoe UI",11)).pack(anchor="w",pady=(0,12))
    ttk.Label(frame,text="Install the local connector for your existing Chrome or Edge extension. No Python or PowerShell setup is required.",wraplength=500).pack(anchor="w")
    ttk.Label(frame,text="Installed PlotBench Connect extension ID(s)",font=("Segoe UI",10,"bold")).pack(anchor="w",pady=(14,4))
    ids=tk.StringVar(value=", ".join(discover()))
    entry=ttk.Entry(frame,textvariable=ids);entry.pack(fill="x")
    ttk.Label(frame,text="If no ID was detected, copy it once from chrome://extensions or edge://extensions. Multiple IDs can be separated by commas.",wraplength=500).pack(anchor="w",pady=(4,10))
    status=tk.StringVar(value="Ready. Close any running export before installing.")
    buttons=ttk.Frame(frame);buttons.pack(fill="x")
    jobs=queue.Queue()
    def task(fn):
        for b in controls: b.configure(state="disabled")
        status.set("Working…")
        def run():
            try: jobs.put((True,fn()))
            except Exception as e: jobs.put((False,str(e)))
        threading.Thread(target=run,daemon=True).start()
        def poll():
            try: ok,msg=jobs.get_nowait()
            except queue.Empty: app.after(100,poll);return
            status.set(msg)
            for b in controls:b.configure(state="normal")
            if not ok: messagebox.showerror("PlotBench Connect",msg)
        app.after(100,poll)
    def install():
        values=list(dict.fromkeys(v.strip() for v in ids.get().split(",") if v.strip()))
        task(lambda:register(values))
    def remove():
        if messagebox.askyesno("Remove connector","Remove the local PlotBench native connector?"): task(uninstall)
    controls=[ttk.Button(buttons,text="Install / repair",command=install),ttk.Button(buttons,text="Check host",command=lambda:task(lambda:ping(DEST/"plotbench-host.exe"))),ttk.Button(buttons,text="Uninstall",command=remove)]
    for b in controls:b.pack(side="left",padx=(0,8))
    ttk.Separator(frame).pack(fill="x",pady=14)
    ttk.Label(frame,textvariable=status,wraplength=500).pack(anchor="w")
    ttk.Label(frame,text="After installation, reload the browser extension and use its Check native connector button. A host check does not verify the Origin license.",wraplength=500).pack(anchor="w",pady=(10,0))
    app.mainloop()
if __name__=="__main__":main()
