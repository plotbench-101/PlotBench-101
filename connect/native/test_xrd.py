from host import xrd_page_geometry, validate
for ratio in (.3,1,2.6,5):
    for n in (0,1,8,50):
        g=xrd_page_geometry(ratio,14,["sample"]*n,"Title",{"x":{"showTitle":True}})
        assert abs(g["page_w"]*g["layer_w"]/(g["page_h"]*g["layer_h"])-ratio)<1e-8
        assert g["top"]+g["layer_h"]<100
        assert g["left"]+g["layer_w"]<100
        assert g["band"]<g["top"]/100*g["page_h"]
print("XRD page geometry tests passed")
