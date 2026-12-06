'use strict';
const modules=[['XRD','Diffraction & phase analysis','#2168ab','2θ (°)','Intensity'],['FTIR','Vibrational spectra','#16815e','Wavenumber (cm⁻¹)','Intensity'],['UV–Vis / DRS','Optical spectra','#8150b5','Wavelength (nm)','Signal'],['XPS','Photoelectron spectra','#c5652c','Binding energy (eV)','Intensity'],['TGA / DTG','Thermal analysis','#a06d30','Temperature (°C)','Mass / signal'],['PL','Photoluminescence','#168a8a','Wavelength (nm)','Intensity'],['XRF','Elemental maps','#355b93','Position','Intensity'],['BET','Adsorption isotherms','#2786a8','Relative pressure','Adsorbed quantity'],['Gas evolution','Gas analysis','#a98524','Time','Signal'],['SEM / TEM','Manual particle measurement','#925278','',''],['Magnetic susceptibility','Magnetic data','#5366a0','Temperature (K)','Susceptibility'],['DataExtract','Image-to-data conversion','#4a7f5c','','']];
const paths=['M5 55H20L24 25 28 55H43L47 4 51 55H65L70 36 74 55H112','M5 8H20Q25 8 28 42T36 8H48Q53 8 56 48T64 8H78Q85 8 88 34T96 8H112','M5 8H42Q58 8 67 34T90 54H112','M5 55C18 55 20 12 30 12S43 55 53 55C64 55 67 12 77 12S91 55 112 55','M5 8H25Q36 8 43 23H63Q74 23 81 45H112','M5 55Q30 55 43 21T62 12Q76 55 112 55','M5 55H18L22 30 26 55H43L47 4 51 55H70L74 21 78 55H112','M5 55Q9 23 28 20H80Q94 20 100 8H112','M5 55Q25 55 35 22T68 22Q84 55 112 55','M15 12L37 5 46 28 24 35Z M60 10L82 17 75 40 53 33Z M28 42L49 36 56 56 35 61Z','M5 8Q16 44 43 49T112 55','M8 6V56H114 M15 50Q35 50 46 22T68 22T108 48 M15 48v4 M46 20v4 M57 10v4 M78 30v4 M108 46v4'];
const ids=['xrd','ftir','drs','xps','tga','pl','xrf','bet','emerson','sem','magnetic','dataextract'];
// Add a relative entry URL here only after a module is approved and tested.
const readyModules = Object.freeze({xrd:"./modules/xrd/?v=39",ftir:"./modules/ftir/?v=15",tga:"./modules/tga/?v=10",drs:"./modules/drs/?v=16",xps:"./modules/xps/?v=17",pl:"./modules/pl/?v=12",emerson:"./modules/emerson/?v=7",dataextract:"./modules/dataextract/?v=9",xrf:"./modules/xrf/?v=3",magnetic:"./modules/magnetic/?v=2",bet:"./modules/bet/?v=4"});
const grid=document.getElementById('modules');
const ordered = [...modules.entries()].sort(([a],[b]) => Number(Object.hasOwn(readyModules,ids[b])) - Number(Object.hasOwn(readyModules,ids[a])) || a-b);
for(const [i,m] of ordered){
 const ready=Object.hasOwn(readyModules,ids[i]);
 const card=document.createElement(ready?'a':'button');
 card.className='tile';card.style.setProperty('--module-color',m[2]);
 if(ready) card.href=readyModules[ids[i]]; else {card.type='button';card.disabled=true;}
 card.innerHTML=`<svg viewBox="0 0 120 64" aria-hidden="true"><path d="${paths[i]}" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg><strong>${m[0]}</strong><span>${m[1]}</span><small>${ready?'Open module':'In development'}</small>`;
 grid.append(card);
}
