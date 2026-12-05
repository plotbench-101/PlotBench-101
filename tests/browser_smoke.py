from pathlib import Path
import re,os,json,io
from playwright.sync_api import sync_playwright
from PIL import Image,ImageDraw
os.chdir(Path(__file__).resolve().parents[1])
fixtures=['10 20\n11 40\n12 30','1000 0.1\n1100 0.2\n1200 0.3','YUNITS REFLECTANCE\n400 50\n500 25\n600 35','X: Sample: N1s\nB.E.\tCPS\tEnvelope CPS\n400\t20\t21\n401\t30\t31','Time,Weight,Baseline,Program Temperature,Sample Temperature\n'+'\n'.join(f'{i},{11-i/10},1,{20+i},{21+i}' for i in range(10)),Path('testdata/trpl.dat').read_text(),'#meta\nMotor-x\tMotor-y\tFe\n0\t0\t10\n1\t1\t20','P/P0 Quantity\n'+'\n'.join(f'{x} {20*50*x/((1-x)*(1+49*x))}' for x in [.05,.1,.15,.2,.25,.3,.6,.95]),Path('testdata/gaslog.txt').read_text()]
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('PLOTBENCH_CHROMIUM'),args=['--no-sandbox']);page=b.new_page(viewport={'width':1366,'height':768});page.set_default_timeout(3000);errors=[];page.on('pageerror',lambda e: errors.append(str(e)));html=Path('index.html').read_text();page.set_content(re.sub(r'<script defer src="([^"?]+)[^"]*"></script>','',html));page.add_style_tag(path='style.css');
 for f in re.findall(r'<script defer src="([^"?]+)',html):page.add_script_tag(path=f)
 page.add_script_tag(path='vendor/pptxgen.bundle.js');page.add_script_tag(path='vendor/xlsx.full.min.js')
 page.evaluate('window._captures=[];window.download=(blob,name)=>{window._captures.push({blob,name})}')
 def route(r):page.evaluate('(r)=>location.hash=r',r);page.wait_for_timeout(60)
 def upload(id,name,content):page.locator(id).set_input_files({'name':name,'mimeType':'text/plain','buffer':content.encode()});page.wait_for_timeout(140)
 for i,t in enumerate(fixtures):
  route('plot-'+str(i));upload('#spFiles','test.dat',t)
  assert '1 sample(s) loaded.' in page.locator('#spStatus').text_content(),(i,page.locator('#spStatus').text_content())
  if i in (0,1):
   page.locator('.studio-toolbar button',has_text='Manage datasets').click();assert page.locator('dialog [data-row]').count()==1;page.get_by_role('button',name='Done',exact=True).click()
  else: assert page.locator('[data-row]').count()==1
  if i==3:
   upload('#spFiles','O1s.dat',t.replace('N1s','O1s').replace('400','530').replace('401','531'))
   page.get_by_role('button',name='O 1s',exact=True).click();assert page.locator('.xps-region-tabs button.active').inner_text()=='O 1s';page.get_by_role('button',name='N 1s',exact=True).click();assert page.locator('.xps-region-tabs button.active').inner_text()=='N 1s'
  for tab in page.locator('.desktop-nav button').all_text_contents():page.locator('.desktop-nav button').get_by_text(tab,exact=True).click();page.wait_for_timeout(20)
  mode=page.locator('#spMode');modes=mode.locator('option').all_text_contents();
  if mode.is_visible():
   for m in modes:mode.select_option(label=m);page.wait_for_timeout(25)
   mode.select_option(label=modes[0])
  if i==8:
   for tab,key in [('Conversion','flow'),('Light periods','light'),('Baseline','base_method'),('Yield','int_mode')]:
    page.get_by_role('button',name=tab,exact=True).click();assert page.locator(f'[data-gas="{key}"]').is_visible(),tab
    assert page.locator('[data-gas="flow"]').is_visible()==(tab=='Conversion'),tab
   assert page.locator('#gasResultRows tr').count()==6
   for m in ['Rate','Cumulative','Concentration + baseline']:
    page.locator('.gas-plot-tabs').get_by_role('button',name=m,exact=True).click();assert page.locator('#spMode').input_value()==m
   page.locator('.gas-range select').select_option('h');page.locator('.gas-range input').first.fill('0.5');page.locator('.gas-range input').first.press('Tab')
   page.locator('[data-gas-range="lo"]').fill('0');page.locator('[data-gas-range="hi"]').fill('100');page.get_by_role('button',name='Apply range',exact=True).click()
   page.get_by_role('button',name='Baseline',exact=True).click()
   if os.environ.get('PLOTBENCH_SCREENSHOT'):page.screenshot(path=os.environ['PLOTBENCH_SCREENSHOT'])
   page.get_by_role('button',name='Home / auto axes',exact=True).click();assert page.locator('[data-gas-range="lo"]').input_value()==''
   print('Emerson dedicated tabs, plot buttons, table, time axis, range PASS',flush=True)
  page.locator('#spCSV').click();page.locator('#spPNG').click();page.locator('#spSave').click();page.wait_for_timeout(100)
  cap=page.evaluate('window._captures.filter(x=>x.name).map(x=>[x.name,x.blob?.size??0])');assert cap and all(c[1]>0 for c in cap),cap
  print('MODULE',i,'tabs/modes/import/exports',len(cap),flush=True);page.evaluate('window._captures=[]')
 route('microscopy');im=Image.new('L',(400,300),25);ImageDraw.Draw(im).ellipse((100,70,200,170),fill=220);buf=io.BytesIO();im.save(buf,format='PNG');page.locator('#imageFile').set_input_files({'name':'test.png','mimeType':'image/png','buffer':buf.getvalue()});page.wait_for_timeout(150)
 assert '400 × 300' in page.locator('#imageInfo').text_content();box=page.locator('#microCanvas').bounding_box();
 def pos(x,y):return box['x']+box['width']*x/400,box['y']+box['height']*y/300
 page.locator('#scaleLength').fill('1');page.locator('#scaleUnit').select_option('µm');page.locator('#calibrate').click();page.mouse.move(*pos(20,250));page.mouse.down();page.mouse.move(*pos(120,250),steps=8);page.mouse.up();assert '10.000' in page.locator('#calStatus').text_content(),page.locator('#calStatus').text_content()
 page.locator('#snap').uncheck();page.locator('#trace').click();page.mouse.move(*pos(260,50));page.mouse.down();
 for xy in [(320,50),(320,110),(260,110),(260,50)]:page.mouse.move(*pos(*xy),steps=4)
 page.mouse.up();assert page.locator('#particleRows tr').count()==1,page.locator('#modeStatus').text_content();assert '1 traced' in page.locator('#stats').text_content()
 page.locator('#saRun').click();page.wait_for_function("!document.getElementById('saRun').disabled",timeout=15000);assert page.locator('#particleRows tr').count()==2,page.locator('#saStatus').text_content();page.locator('#undo').click();assert page.locator('#particleRows tr').count()==1
 page.locator('#saveMicro').click();page.locator('#csvParticles').click();page.locator('#png').click();page.wait_for_timeout(100);assert len(page.evaluate('window._captures.filter(x=>x.name)'))==3
 project=page.evaluate("async()=>JSON.parse(await window._captures.find(x=>x.name?.endsWith('.json')).blob.text())");assert project['automatic']==[False],project['automatic'];assert project['calLine'] is not None
 page.locator('#loadMicro').set_input_files({'name':'project.json','mimeType':'application/json','buffer':json.dumps(project).encode()});page.wait_for_timeout(150);assert '1 traced' in page.locator('#stats').text_content()
 print('SEM manual/auto/undo/calibration/exports/project roundtrip PASS',flush=True)
 route('magnetic');page.locator('#magFile').set_input_files('testdata/mag.dat');page.wait_for_timeout(150);assert '1 sample(s)' in page.locator('#magStatus').text_content();page.locator('#magStyle').click();page.locator('#magAnalysis').click();page.locator('#magFit').click();print('Magnetic import/style/fit PASS',flush=True)
 page.locator('#theme').click();page.locator('#appearanceReset').click();assert page.locator('#appearanceBrightness').input_value()=='65';assert page.locator('#appearanceAccent').input_value().lower()=='#557ebd';page.locator('#appearanceClose').click()
 print('Browser errors:',errors,flush=True);assert not errors,errors
 b.close()
