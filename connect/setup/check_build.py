import json, struct, subprocess, pathlib
exe=pathlib.Path("dist/plotbench-host.exe").resolve()
data=b'{"type":"ping"}'
r=subprocess.run([str(exe)],input=struct.pack("<I",len(data))+data,capture_output=True,timeout=90,check=True)
assert len(r.stdout)>=4, r.stderr
n=struct.unpack("<I",r.stdout[:4])[0]
assert n==len(r.stdout)-4, r.stdout
p=json.loads(r.stdout[4:])
assert p["ok"],p
print(p["message"])
