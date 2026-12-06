import copy
from host import validate
axis={"min":0,"max":10,"step":1,"title":"Binding energy","showTitle":True}
c={"name":"S","sample":"S","label":"S raw","region":"N 1s","channel":"CPS","source":"s.txt","kind":"raw","color":"#000000","width":1.5,"markers":True,"markerSize":2,"raw":[[5,10],[4,None],[3,12]],"processed":[[5,10],[4,None],[3,12]],"display":[[5,11],[4,None],[3,13]]}
p={"schema":"plotbench.graph.v1","module":"XPS","curves":[c],"panels":[{"title":"XPS N 1s","indices":[0],"reverse":True,"grid":False,"axes":{"x":axis,"y":axis}}]}
assert validate(p) is p
for field,value in [("color","red"),("width",-1),("display",[[5,1],[4,float("inf")]])]:
    q=copy.deepcopy(p);q["curves"][0][field]=value
    try:validate(q)
    except ValueError:pass
    else:raise AssertionError(field)
q=copy.deepcopy(p);q["panels"][0]["indices"]=[0,0]
try:validate(q)
except ValueError:pass
else:raise AssertionError("duplicate index")
print("XPS schema tests passed")
