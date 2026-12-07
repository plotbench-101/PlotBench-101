from host import curve_label_geometry
axes={"x":{"min":10,"max":80},"y":{"min":0,"max":5}}
a={"font":36,"text":"Long sample name Mo3S7Br4-bpy-B6","x":76,"y":2,"frameWidth":1200,"frameHeight":600,"textWidth":620}
for reverse in (False,True):
    x,y,font=curve_label_geometry(a,axes,15,8,reverse)
    assert 10<x<80 and 0<y<5 and 3<=font<=14
    w=15*72/2.54
    px=(80-x if reverse else x-10)/70*w
    estimated=max(a["textWidth"]/a["font"],len(a["text"])*.75)*font*1.12
    assert px+estimated<=w-3
print("Curve label frame bounds and font scaling checks passed")
