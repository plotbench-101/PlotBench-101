from host import validate
import copy
axis=dict(title="Photon energy",min=1,max=4,step=0,numbers=True,marks=True,showTitle=True,line=True)
curve=dict(name="sample",label="sample",color="#123456",role="sample",raw=[[400,1],[500,2]],processed=[[2,1],[3,2]],display=[[2,1],[3,2]],fit=dict(eg=1,m=1,b=-1,r2=.99,lo=2,hi=3,points=3,model=2))
p=dict(schema="plotbench.graph.v1",module="DRS",graphKind="tauc",layout="overlay",curves=[curve],axes=dict(x=axis,y=axis),figure=dict(title="Tauc",width=10,height=7,displayRatio=2,aspectRatio=2,font=14,lineWidth=1,legend=True,grid=False,reverse=False))
assert validate(p) is p
q=copy.deepcopy(p);q["curves"][0]["role"]="bad"
try:validate(q)
except ValueError:pass
else:raise AssertionError("Invalid role accepted")
print("DRS schema checks passed")
