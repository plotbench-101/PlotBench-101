from host import validate_batch
from test_drs import p
import copy
b=dict(schema="plotbench.graph.v1",module="DRS",graphs=[p,copy.deepcopy(p)])
assert validate_batch(b) is b
t=copy.deepcopy(p);t["module"]="TGA";t["graphKind"]="tga"
q=dict(schema="plotbench.graph.v1",module="TGA",graphs=[t],analysisRows=[["sample","Net loss","Temperature",30,800,None,20,2,80,False]])
assert validate_batch(q) is q
for bad in (dict(b,graphs=[]),dict(b,graphs=[t]),dict(q,analysisRows=[["bad"]])):
    try:validate_batch(bad)
    except ValueError:pass
    else:raise AssertionError("Invalid batch accepted")
print("Batch schema tests passed")
