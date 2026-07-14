import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import JSZip from 'jszip';
import L from 'leaflet';
import * as XLSX from 'xlsx';
import { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, HeadingLevel, AlignmentType, WidthType, PageBreak } from 'docx';
import 'leaflet/dist/leaflet.css';
import './styles.css';

const APP_VERSION = '50.0.0';

const SecabDriveFolder = registerPlugin('SecabDriveFolder');
const SAF_FOLDER_KEY='secab-saf-drive-folder';
function utf8ToBase64(text){
  const bytes=new TextEncoder().encode(text);let binary='';const chunk=0x8000;
  for(let i=0;i<bytes.length;i+=chunk)binary+=String.fromCharCode(...bytes.subarray(i,i+chunk));
  return btoa(binary);
}
async function chooseSecabDriveFolder(){
  if(!IS_NATIVE_ANDROID) throw new Error('Le choix du dossier Drive est disponible uniquement sur Android.');
  const result=await SecabDriveFolder.chooseFolder();
  if(result?.uri){localStorage.setItem(SAF_FOLDER_KEY,result.uri);return result}
  throw new Error('Aucun dossier sélectionné.');
}
async function savePackageToChosenDrive(name,payload){
  if(!IS_NATIVE_ANDROID) return {ok:false,reason:'not-android'};
  let uri=localStorage.getItem(SAF_FOLDER_KEY)||'';
  if(!uri){const picked=await chooseSecabDriveFolder();uri=picked.uri}
  try{return await SecabDriveFolder.saveFile({treeUri:uri,fileName:name,mimeType:'application/json',base64:utf8ToBase64(payload)})}
  catch(e){localStorage.removeItem(SAF_FOLDER_KEY);throw new Error(`Le dossier Drive n’est plus accessible. Reconfigurez-le. ${e?.message||''}`.trim())}
}
async function getSecabDriveFolderStatus(){
  if(!IS_NATIVE_ANDROID)return {configured:false,name:''};
  try{return await SecabDriveFolder.getStatus()}catch{return {configured:Boolean(localStorage.getItem(SAF_FOLDER_KEY)),name:''}}
}
async function testSecabDriveFolder(){
  const probe={type:'SECAB_SYNC_TEST',at:new Date().toISOString(),version:APP_VERSION};
  return savePackageToChosenDrive('SECAB_test_synchronisation.json',JSON.stringify(probe,null,2));
}

async function exportPackageSimple(name,payload){
  if(IS_NATIVE_ANDROID){
    try{const r=await savePackageToChosenDrive(name,payload);return {mode:'drive-folder',...r}}
    catch(e){console.warn('SAF Drive',e);const shared=await shareBlobFile(name,payload,'application/json');return {mode:shared?'share':'download',warning:e.message}}
  }
  download(name,payload,'application/json');return {mode:'download'};
}

const today = () => new Date().toISOString().slice(0, 10);
const uid = () => `SEC-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
const num = v => { const x = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(x) ? x : NaN; };
const fmt = (v, d=2) => Number.isFinite(v) ? v.toFixed(d).replace('.', ',') : '—';
const safe = s => String(s || 'affaire').replace(/[\\/:*?"<>|]+/g, '-').trim();

const IS_DESKTOP = typeof window !== 'undefined' && Boolean(window.secabDesktop);
const IS_NATIVE_ANDROID = typeof window !== 'undefined' && Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

async function requestAndroidLocationPermission(){
  if(!IS_NATIVE_ANDROID) return {location:'granted',coarseLocation:'granted'};
  let status=await Geolocation.checkPermissions();
  if(status.location!=='granted' && status.coarseLocation!=='granted'){
    status=await Geolocation.requestPermissions({permissions:['location','coarseLocation']});
  }
  if(status.location!=='granted' && status.coarseLocation!=='granted'){
    throw new Error('Autorisation de localisation refusée. Ouvrez Paramètres > Applications > SECAB Couplage Terrain > Autorisations > Localisation.');
  }
  return status;
}

async function getSecabPosition(){
  const startedAt=Date.now();
  const enrich=position=>({...position,__secabElapsedMs:Date.now()-startedAt,__secabSource:IS_NATIVE_ANDROID?'GPS Android':IS_DESKTOP?'Localisation Windows':'Géolocalisation système'});
  if(IS_DESKTOP && window.secabDesktop?.getLocation){
    const native=await window.secabDesktop.getLocation();
    if(native?.ok && Number.isFinite(Number(native.data?.latitude)) && Number.isFinite(Number(native.data?.longitude))){
      return enrich({coords:{latitude:Number(native.data.latitude),longitude:Number(native.data.longitude),altitude:Number(native.data.altitude||0),accuracy:Number(native.data.accuracy||0)}});
    }
    // Repli Chromium si le service de localisation Windows n'est pas disponible.
    if(navigator.geolocation){
      try{return await new Promise((resolve,reject)=>navigator.geolocation.getCurrentPosition(p=>resolve(enrich(p)),reject,{enableHighAccuracy:true,timeout:7000,maximumAge:30000}))}catch{}
    }
    throw new Error(native?.error||'Localisation Windows indisponible. Activez Paramètres Windows > Confidentialité et sécurité > Localisation.');
  }
  if(IS_NATIVE_ANDROID){
    await requestAndroidLocationPermission();
    try{
      // Acquisition rapide : accepte une position récente afin de ne pas immobiliser le technicien.
      return enrich(await Geolocation.getCurrentPosition({enableHighAccuracy:true,timeout:6000,maximumAge:15000}));
    }catch(firstError){
      // Repli immédiat sur la meilleure position disponible, sans attente longue.
      try{return enrich(await Geolocation.getCurrentPosition({enableHighAccuracy:false,timeout:3500,maximumAge:60000}))}
      catch{throw firstError}
    }
  }
  if(!navigator.geolocation) throw new Error('Géolocalisation indisponible sur cet appareil.');
  return new Promise((resolve,reject)=>navigator.geolocation.getCurrentPosition(p=>resolve(enrich(p)),reject,{enableHighAccuracy:true,timeout:6000,maximumAge:15000}));
}

function gpsQuality(accuracy){
  const a=num(accuracy);
  if(!Number.isFinite(a)) return {key:'unknown',label:'Précision inconnue',icon:'⚪'};
  if(a<=3) return {key:'excellent',label:`Très bon · ±${Math.round(a)} m`,icon:'🟢'};
  if(a<=8) return {key:'good',label:`Correct · ±${Math.round(a)} m`,icon:'🟡'};
  return {key:'weak',label:`Faible · ±${Math.round(a)} m`,icon:'🔴'};
}

const DRIVE_CONFIG_KEY = 'secab-drive-sync-config';
const DEFAULT_DRIVE_CONFIG = { webAppUrl:'', folderId:'', secret:'', autoSync:true, lastPush:'', lastPull:'', status:'Non configuré' };
function getDriveConfig(){ try{return {...DEFAULT_DRIVE_CONFIG,...JSON.parse(localStorage.getItem(DRIVE_CONFIG_KEY)||'{}')}}catch{return {...DEFAULT_DRIVE_CONFIG}} }
function saveDriveConfig(c){ localStorage.setItem(DRIVE_CONFIG_KEY,JSON.stringify(c)); }
function driveConfigured(c=getDriveConfig()){ return Boolean(c.webAppUrl&&c.folderId&&c.secret); }
async function callDriveBridge(config,payload){
  if(!driveConfigured(config)) throw new Error('Connexion Google Drive non configurée.');
  const res=await fetch(config.webAppUrl,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({...payload,folderId:config.folderId,secret:config.secret})});
  if(!res.ok) throw new Error(`Drive HTTP ${res.status}`);
  const data=await res.json();
  if(!data.ok) throw new Error(data.error||'Erreur Google Drive');
  return data;
}


const COMMUNES = ['Bras-Panon','Cilaos','Entre-Deux','L’Étang-Salé','La Plaine-des-Palmistes','La Possession','Le Port','Le Tampon','Les Avirons','Petite-Île','Saint-André','Saint-Benoît','Saint-Denis','Saint-Joseph','Saint-Leu','Saint-Louis','Saint-Paul','Saint-Philippe','Saint-Pierre','Sainte-Marie','Sainte-Rose','Sainte-Suzanne','Salazie','Trois-Bassins'];
const OUVRAGES = ['Poste HTA/BT au sol','Poste H61 sur support','Poste cabine maçonné','Poste préfabriqué','Armoire de coupure HTA','IACM / interrupteur aérien HTA','IA2T / IA3T','Remontée aéro-souterraine HTA','Support HTA avec parafoudre','Poteau métallique HTA','Écrans de câbles aériens','Autotransformateur HTA/HTA','Terre du neutre BT individuelle','Terre globale du neutre BT','Terre des masses HTA','Coffret réseau BT / CCPC','Autre ouvrage à vérifier'];

const EMPTY = {
  id:'', uuid:'', affaire:'Mesure', codeGdo:'', numeroPoste:'', commune:'Saint-Denis', typeOuvrage:'Poste HTA/BT au sol', terreConfig:'separee', zone:'Rurale', regime:'150 A',
  date:today(), technicien:'', responsable:'', appareil:'TERCA 3', rapport:'', marche:'', client:'', contact:'',
  rm:'', rng:'', rni:'', rmn:'', rcDirect:'', mode:'edf', resistivite:'', distance:'',
  gpsLat:'', gpsLng:'', gpsAccuracy:'', gpsCapturedAt:'', gpsElapsedMs:'', gpsSource:'', observations:'', cadastre:null, contraintes:null, cadastreSync:{status:'idle',message:'',loadedAt:'',radius:50}, arcgisData:{status:'idle',message:'',loadedAt:'',webmapId:'897f5f20fed7477b881653ac31b98520',layers:[],features:[],nearest:null}, parcelStatus:{}, implantation:{orientation:0,selectedSolution:'',centerLat:'',centerLng:'',analysis:[],ranking:'compromis'}, diagnosticTerrain:'', solutionRetenue:'', materielReprise:'', reprise:'', cout:'', nextControl:'', statut:'À contrôler',
  measurePhotos:{ rm:null, rng:null, rni:null, rmn:null, rc:null }, photos:[], afterWorkPhoto:null, reinstatementPhoto:null, surfaceWorks:{beton:{l:'',w:'',d:''},enrobe:{l:'',w:'',d:''},bitume:{l:'',w:'',d:''},terre:{l:'',w:'',d:''},dallage:{l:'',w:'',d:''},paves:{l:'',w:'',d:''}}, finalMeasurements:{rm:'',rng:'',rni:'',rmn:'',rcDirect:'',resistivite:''}, finalSurfaceWorks:{beton:{l:'',w:'',d:''},enrobe:{l:'',w:'',d:''},bitume:{l:'',w:'',d:''},terre:{l:'',w:'',d:''},dallage:{l:'',w:'',d:''},paves:{l:'',w:'',d:''}}, finalMeasurePhotos:{rm:null,rng:null,rni:null,rmn:null,rc:null}, validation:{technicianAt:'',managerAt:'',locked:false,lockedAt:'',lockedBy:'',unlockRequestedAt:'',unlockReason:'',unlockToken:''}, revisions:[], syncState:{status:'local',lastPush:'',lastPull:'',error:'',version:0}, audit:[], signatures:{technicien:'',responsable:'',client:''}, isTest:false, deletedAt:'', deletedReason:'', deletedBy:'', deleteExpiresAt:'', createdAt:'', updatedAt:''
};

const MEASURE_META = {
  rm:{label:'RM — Terre des masses', key:'rm'},
  rng:{label:'RNg — Terre globale du neutre', key:'rng'},
  rni:{label:'RNi — Terre individuelle du neutre', key:'rni'},
  rmn:{label:'RMN — Mesure entre terres', key:'rmn'},
  rc:{label:'Rc / écran TERCA / coefficient', key:'rcDirect'}
};

const ELECTRODES = [
  {id:'piquet3',work:1,eff:4,title:'Piquet plein inox ou cuivré — longueur 3 m',short:'Piquet vertical 3 m',factor:.34,footprint:'Très faible',material:'1 piquet de 3 m, câblette cuivre, raccord autorisé ou soudure aluminothermique',steps:['Implanter le piquet hors zone d’influence immédiate','Raccorder la câblette avec raccord autorisé','Créer un regard de visite et repérer la liaison'],svg:'piquet'},
  {id:'vertical3',work:2,eff:4,title:'Conducteur vertical — longueur 3 m',short:'Conducteur vertical 3 m',factor:.37,footprint:'Très faible',material:'Conducteur cuivre vertical 3 m, raccords et regard',steps:['Réaliser le forage ou l’enfoncement','Mettre en place le conducteur vertical','Raccorder et protéger la jonction'],svg:'vertical'},
  {id:'grille14',work:3,eff:5,title:'Grille en tranchée — largeur 1,4 m',short:'Grille 1,4 m',factor:.30,footprint:'Faible',material:'Grille cuivre, tranchée 0,40 à 0,60 m, câblette de liaison',steps:['Ouvrir la tranchée','Déployer la grille à la profondeur prescrite','Raccorder, remblayer et poser le grillage avertisseur'],svg:'grille'},
  {id:'grille24',work:4,eff:6,title:'Grille en tranchée — largeur 2,4 m',short:'Grille 2,4 m',factor:.20,footprint:'Moyenne',material:'Grille cuivre 2,4 m, câblette, raccords et grillage avertisseur',steps:['Créer une tranchée adaptée','Poser la grille sans boucle serrée','Raccorder puis recontrôler'],svg:'grille2'},
  {id:'serp10',work:4,eff:6,title:'Serpentin — 1 tranchée de 3 m, conducteur 10 m',short:'Serpentin 10 m',factor:.25,footprint:'Moyenne',material:'10 m de cuivre nu, tranchée 3 m, raccords C sertis',steps:['Créer une tranchée de 3 m','Déployer 10 m de cuivre en serpentin','Raccorder et poser le grillage avertisseur'],svg:'serpentin'},
  {id:'bff',work:5,eff:7,title:'Boucle à fond de fouille — périmètre poste 10 m',short:'Boucle fond de fouille',factor:.17,footprint:'Autour du poste',material:'Cuivre nu périphérique, raccords, regards de contrôle',steps:['Créer la boucle périphérique','Éviter les angles vifs','Raccorder à la barrette principale'],svg:'boucle'},
  {id:'serp20',work:6,eff:8,title:'Serpentin — 2 tranchées de 3 m, conducteurs 2 × 10 m',short:'Double serpentin 2 × 10 m',factor:.14,footprint:'Importante',material:'20 m de cuivre nu, deux tranchées, raccords et regards',steps:['Créer deux tranchées distinctes','Poser deux serpentins de 10 m','Interconnecter puis mesurer'],svg:'double'},
  {id:'serp30',work:7,eff:9,title:'Serpentin — 2 tranchées de 5 m, conducteurs 2 × 15 m',short:'Double serpentin 2 × 15 m',factor:.10,footprint:'Très importante',material:'30 m de cuivre nu, deux tranchées de 5 m, raccords',steps:['Créer deux tranchées de 5 m','Déployer 15 m par tranchée','Interconnecter, protéger et recontrôler'],svg:'doubleLong'},
  {id:'patte',work:8,eff:10,title:'Étoile — 3 tranchées de 10 m (patte d’oie)',short:'Patte d’oie 3 × 10 m',factor:.06,footprint:'Très importante',material:'30 m minimum de cuivre nu, trois tranchées rayonnantes, raccord central',steps:['Tracer trois axes de 10 m à environ 120°','Poser le cuivre nu dans chaque branche','Raccorder au point central et recontrôler'],svg:'patte'}
];

function targetInterconnected(regime){ return regime === '1000 A' ? 1 : 2.5; }
function compute(m){
  const rm=num(m.rm), rng=num(m.rng), rni=num(m.rni), rmn=num(m.rmn), rcD=num(m.rcDirect);
  if(m.terreConfig==='interconnectee'){
    const target=targetInterconnected(m.regime); const ok=Number.isFinite(rng)&&rng<=target;
    return {rm,rng,rni,rmn,rc:NaN,c:NaN,target,ok,mode:'interconnectee',diagnostic:!Number.isFinite(rng)?'RNg à renseigner.':ok?'Prise de terre globale conforme.':'Prise de terre globale à améliorer.',initial:rng};
  }
  const rc = m.mode==='direct' ? rcD : (Number.isFinite(rm)&&Number.isFinite(rni)&&Number.isFinite(rmn)?(rm+rni-rmn)/2:NaN);
  const c = Number.isFinite(rm)&&rm>0&&Number.isFinite(rc)?rc/rm:NaN; const ok=Number.isFinite(c)&&c<.15&&rc>=0;
  const issues=[];
  if(m.mode==='edf' && (!Number.isFinite(rni)||!Number.isFinite(rmn))) issues.push('RNi et RMN sont obligatoires pour le calcul EDF complet.');
  if(Number.isFinite(rni)&&Number.isFinite(rng)&&rni<=rng) issues.push('Vérifier RNi > RNg lorsque RNg est connu.');
  if(Number.isFinite(rm)&&Number.isFinite(rni)&&Number.isFinite(rmn)&&rm+rni<rmn) issues.push('RM + RNi doit être supérieur ou égal à RMN.');
  return {rm,rng,rni,rmn,rc,c,target:.15,ok,mode:'separee',issues,diagnostic:!Number.isFinite(c)?'Mesures à compléter.':ok?'Couplage conforme.':'Couplage non conforme : c ≥ 0,15.',initial:Number.isFinite(rm)?rm:NaN};
}

function estimateSolutions(m){
  const c=compute(m), rho=num(m.resistivite), initial=c.initial;
  return ELECTRODES.map(s=>{
    const electrode=Number.isFinite(rho)&&rho>0?rho*s.factor:NaN;
    const after=Number.isFinite(initial)&&initial>0&&Number.isFinite(electrode)&&electrode>0 ? 1/(1/initial+1/electrode) : electrode;
    const gain=Number.isFinite(initial)&&Number.isFinite(after)?initial-after:NaN;
    return {...s,electrode,after,gain};
  }).sort((a,b)=>a.work-b.work || b.eff-a.eff);
}

function requiredPhotoKeys(m){ return m.terreConfig==='interconnectee' ? ['rm','rng'] : (m.mode==='direct'?['rm','rc']:['rm','rni','rmn']); }
function distanceAlert(m){const d=num(m.distance);return Number.isFinite(d)&&d>0&&d<8?`ATTENTION — distance entre terres ${fmt(d,2)} m inférieure à 8 m : non-conformité potentielle à vérifier sur site.`:'';}
function couplingAdvice(m){const c=compute(m);if(c.mode!=='separee'||!Number.isFinite(c.rm)||!Number.isFinite(c.rc))return '';const rcMax=.15*c.rm,gap=Math.max(0,c.rc-rcMax);return `Pour améliorer le coefficient c = Rc / RM, il faut réduire Rc. Rc actuel : ${fmt(c.rc,3)} Ω ; Rc maximal visé : ${fmt(rcMax,3)} Ω ; réduction minimale à obtenir : ${fmt(gap,3)} Ω. Toute estimation doit être confirmée par une nouvelle mesure après travaux.`;}
function useLocal(key,initial){ const [v,setV]=useState(()=>{try{return JSON.parse(localStorage.getItem(key))||initial}catch{return initial}}); useEffect(()=>localStorage.setItem(key,JSON.stringify(v)),[key,v]); return [v,setV]; }
const STATUSES=['Brouillon','Mesures terminées','Travaux à réaliser','Travaux terminés','À contrôler','Validé','Archivé'];
function normalizeRecord(r){return {...EMPTY,...r,measurePhotos:{...EMPTY.measurePhotos,...(r.measurePhotos||{})},finalMeasurements:{...EMPTY.finalMeasurements,...(r.finalMeasurements||{})},finalMeasurePhotos:{...EMPTY.finalMeasurePhotos,...(r.finalMeasurePhotos||{})},surfaceWorks:{...EMPTY.surfaceWorks,...(r.surfaceWorks||{})},validation:{...EMPTY.validation,...(r.validation||{})},syncState:{...EMPTY.syncState,...(r.syncState||{})},revisions:Array.isArray(r.revisions)?r.revisions:[],audit:Array.isArray(r.audit)?r.audit:[]};}
function finalRecord(m){return {...m,...(m.finalMeasurements||{}),measurePhotos:m.finalMeasurePhotos||{}};}
function computeFinal(m){return compute(finalRecord(m));}
function auditEntry(action,detail=''){return {at:new Date().toISOString(),action,detail};}
function download(name,data,type='application/octet-stream'){ const a=document.createElement('a');a.href=typeof data==='string'&&data.startsWith('data:')?data:URL.createObjectURL(new Blob([data],{type}));a.download=name;a.click();setTimeout(()=>{if(a.href.startsWith('blob:'))URL.revokeObjectURL(a.href)},1000); }
function makeSyncPackage(records,slot='manual'){const exportedAt=new Date().toISOString();return {type:'SECAB_TERRAIN_SYNC',version:'49.0.0',slot,exportedAt,count:records.length,records:records.map(packageRecord)};}
async function shareBlobFile(name,payload,mime='application/json'){const file=new File([payload],name,{type:mime});if(navigator.share&&navigator.canShare?.({files:[file]})){await navigator.share({title:'Transfert SECAB vers bureau',text:'Importer ce fichier dans SECAB Couplage Expert Bureau.',files:[file]});return true}download(name,payload,mime);return false;}
function isWeekday(d=new Date()){const n=d.getDay();return n>=1&&n<=5;}
function reminderSlot(d=new Date()){if(!isWeekday(d))return '';const mins=d.getHours()*60+d.getMinutes();if(mins>=12*60&&mins<14*60)return '12h';if(mins>=16*60&&mins<19*60)return '16h';return '';}
function dataUrlBytes(data){ return Uint8Array.from(atob(data.split(',')[1]),c=>c.charCodeAt(0)); }

function openSecabDb(){
  return new Promise((resolve,reject)=>{
    if(typeof indexedDB==='undefined') return reject(new Error('IndexedDB indisponible'));
    const req=indexedDB.open('secab-couplage-expert',2);
    req.onupgradeneeded=()=>{const db=req.result;
      if(!db.objectStoreNames.contains('records'))db.createObjectStore('records',{keyPath:'id'});
      if(!db.objectStoreNames.contains('meta'))db.createObjectStore('meta',{keyPath:'key'});
      if(!db.objectStoreNames.contains('pendingSync'))db.createObjectStore('pendingSync',{keyPath:'uuid'});
      if(!db.objectStoreNames.contains('syncLog'))db.createObjectStore('syncLog',{keyPath:'id',autoIncrement:true});
    };
    req.onsuccess=()=>resolve(req.result); req.onerror=()=>reject(req.error);
  });
}
async function mirrorRecordsToIndexedDB(records){
  try{const db=await openSecabDb();const tx=db.transaction(['records','meta'],'readwrite'),store=tx.objectStore('records');store.clear();records.forEach(r=>store.put(r));tx.objectStore('meta').put({key:'lastMirrorAt',value:new Date().toISOString(),count:records.length});tx.oncomplete=()=>db.close();}catch(e){console.warn('IndexedDB mirror',e)}
}
async function queuePendingSync(record,reason='auto'){try{const db=await openSecabDb();const tx=db.transaction(['pendingSync','syncLog'],'readwrite');tx.objectStore('pendingSync').put({uuid:record.uuid||record.id,record,reason,queuedAt:new Date().toISOString(),attempts:0});tx.objectStore('syncLog').add({at:new Date().toISOString(),level:'warning',action:'Mise en attente Drive',uuid:record.uuid||record.id,detail:reason});tx.oncomplete=()=>db.close();}catch(e){console.warn(e)}}
async function clearPendingSync(uuids=[]){try{const db=await openSecabDb();const tx=db.transaction('pendingSync','readwrite');uuids.forEach(x=>tx.objectStore('pendingSync').delete(x));tx.oncomplete=()=>db.close();}catch(e){console.warn(e)}}
async function getPendingSync(){try{const db=await openSecabDb();return await new Promise((resolve,reject)=>{const tx=db.transaction('pendingSync','readonly'),q=tx.objectStore('pendingSync').getAll();q.onsuccess=()=>{db.close();resolve(q.result||[])};q.onerror=()=>reject(q.error)})}catch{return []}}
async function writeSyncLog(level,action,detail='',uuid=''){try{const db=await openSecabDb();const tx=db.transaction('syncLog','readwrite');tx.objectStore('syncLog').add({at:new Date().toISOString(),level,action,detail,uuid});tx.oncomplete=()=>db.close();}catch{}}

function allRecordPhotos(record){
  const out=[];
  const add=(key,v)=>{if(v&&v.data)out.push({key,name:v.name||`${key}.jpg`,data:v.data,label:v.label||key})};
  Object.entries(record.measurePhotos||{}).forEach(([k,v])=>add(`mesure_${k}`,v));
  Object.entries(record.finalMeasurePhotos||{}).forEach(([k,v])=>add(`final_${k}`,v));
  (record.photos||[]).forEach((v,i)=>add(`generale_${i+1}`,v));
  add('apres_travaux',record.afterWorkPhoto); add('refection_terminee',record.reinstatementPhoto);
  return out;
}
async function archiveRecordDurably(record){
  try{
    if(IS_DESKTOP&&window.secabDesktop?.archiveRecord){return await window.secabDesktop.archiveRecord(record)}
    const {Filesystem,Directory}=await import('@capacitor/filesystem');
    const uuid=record.uuid||record.id; const base=`SECAB-Couplage-Expert/affaires/${uuid}`;
    await Filesystem.mkdir({path:`${base}/photos`,directory:Directory.Data,recursive:true}).catch(()=>{});
    const clean={...record,measurePhotos:{},finalMeasurePhotos:{},photos:[],afterWorkPhoto:null,reinstatementPhoto:null};
    await Filesystem.writeFile({path:`${base}/affaire.json`,directory:Directory.Data,data:JSON.stringify(clean,null,2),recursive:true});
    for(const ph of allRecordPhotos(record)){
      const b64=String(ph.data).split(',')[1]||'';
      await Filesystem.writeFile({path:`${base}/photos/${safe(ph.key+'-'+ph.name)}`,directory:Directory.Data,data:b64,recursive:true});
    }
    await Filesystem.writeFile({path:`${base}/backup-${Date.now()}.json`,directory:Directory.Data,data:JSON.stringify(clean),recursive:true});
    return {ok:true,path:base};
  }catch(e){console.warn('Archivage durable',e);return {ok:false,error:e.message}}
}
function revisionSnapshot(record,reason,author){const clean={...record};delete clean.revisions;return {number:(record.revisions?.length||0)+1,at:new Date().toISOString(),reason,author,snapshot:clean};}


const EARTH_M=6378137;
function toLocal(lng,lat,cLng,cLat){const x=(lng-cLng)*Math.PI/180*EARTH_M*Math.cos(cLat*Math.PI/180);const y=(lat-cLat)*Math.PI/180*EARTH_M;return [x,y]}
function toLngLat(x,y,cLng,cLat){return [cLng+x/(EARTH_M*Math.cos(cLat*Math.PI/180))*180/Math.PI,cLat+y/EARTH_M*180/Math.PI]}
function rotatePt([x,y],deg){const a=deg*Math.PI/180;return [x*Math.cos(a)-y*Math.sin(a),x*Math.sin(a)+y*Math.cos(a)]}
function pointInRing(pt,ring){let inside=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){const [xi,yi]=ring[i],[xj,yj]=ring[j];const hit=((yi>pt[1])!==(yj>pt[1]))&&(pt[0]<(xj-xi)*(pt[1]-yi)/(yj-yi||1e-12)+xi);if(hit)inside=!inside}return inside}
function pointInGeom(pt,g){if(!g)return false;if(g.type==='Polygon')return g.coordinates.some((r,i)=>i===0?pointInRing(pt,r):false);if(g.type==='MultiPolygon')return g.coordinates.some(poly=>pointInRing(pt,poly[0]));return false}
function parcelProps(f){return f?.properties||{}}
function firstProp(p,keys){for(const k of keys){const v=p?.[k];if(v!==undefined&&v!==null&&String(v).trim()!=='')return String(v).trim()}return ''}
function parcelSection(f){const p=parcelProps(f);return firstProp(p,['section','SECTION','code_section','codeSection','nom_section','prefixe','PREFIXE'])}
function parcelNumber(f){const p=parcelProps(f);return firstProp(p,['numero','NUMERO','num_parcelle','numero_parcelle','parcelle','PARCELLE','idu','IDU'])}
function parcelLabel(f,i=0){
  const p=parcelProps(f), section=parcelSection(f), raw=parcelNumber(f);
  let numero=raw;
  // PCI peut retourner un identifiant complet (code commune + préfixe + section + numéro).
  if(raw && raw.length>4 && /^\\d*[A-Za-z0-9]+$/.test(raw)) numero=raw.slice(-4);
  const label=[section,numero].filter(Boolean).join(' ').trim();
  return label||firstProp(p,['id','ID','fid','objectid'])||`PARCELLE-${i+1}`;
}
function parcelId(f,i){return parcelLabel(f,i)}
function parcelInfo(f,i=0){
  const p=parcelProps(f);
  return {
    id:parcelLabel(f,i),
    section:parcelSection(f),
    numero:parcelNumber(f),
    commune:firstProp(p,['nom_com','nom_commune','commune','NOM_COM','NOM_COMMUNE']),
    insee:firstProp(p,['code_insee','code_insee_commune','insee','CODE_INSEE']),
    surface:firstProp(p,['contenance','surface','surface_m2','SUPERFICIE','contenance_m2']),
    prefixe:firstProp(p,['prefixe','PREFIXE']),
    raw:p
  };
}
function htmlEsc(v){return String(v??'').replace(/[&<>\"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',"'":'&#39;'}[c]))}
function landRule(status){if(status==='Privé')return {need:'OUI',label:'Convention ou servitude à vérifier avant travaux'};if(['Commune','Département','État','ONF'].includes(status))return {need:'À VÉRIFIER',label:'Autorisation d’occupation du gestionnaire à obtenir'};if(status==='EDF / Enedis')return {need:'NON*',label:'Vérifier l’emprise et les droits existants'};if(status==='Domaine public routier')return {need:'À VÉRIFIER',label:'Permission de voirie / arrêté selon travaux'};return {need:'À VÉRIFIER',label:'Propriétaire et droits existants non renseignés'}}
function solutionShape(id,angle=0){
  const rot=p=>rotatePt(p,angle), lines=[];
  if(id==='piquet3'||id==='vertical3') lines.push([[0,0],[0,0.4]]);
  if(id==='grille14') lines.push([[-.7,-.7],[.7,-.7],[.7,.7],[-.7,.7],[-.7,-.7]]);
  if(id==='grille24') lines.push([[-1.2,-1.2],[1.2,-1.2],[1.2,1.2],[-1.2,1.2],[-1.2,-1.2]]);
  if(id==='serp10') lines.push([[0,0],[.7,.5],[1.4,-.5],[2.1,.5],[2.8,-.5],[3,0]]);
  if(id==='bff') lines.push([[-5,-3],[5,-3],[5,3],[-5,3],[-5,-3]]);
  if(id==='serp20') {lines.push([[0,0],[.7,.5],[1.4,-.5],[2.1,.5],[3,0]]);lines.push([[0,2],[.7,2.5],[1.4,1.5],[2.1,2.5],[3,2]])}
  if(id==='serp30') {lines.push([[0,0],[1,.7],[2,-.7],[3,.7],[4,-.7],[5,0]]);lines.push([[0,3],[1,3.7],[2,2.3],[3,3.7],[4,2.3],[5,3]])}
  if(id==='patte') lines.push([[0,0],[10,0]],[[0,0],[-5,8.66]],[[0,0],[-5,-8.66]]);
  return lines.map(line=>line.map(rot));
}
function sampleLines(lines,step=1){const out=[];for(const line of lines){for(let i=0;i<line.length-1;i++){const a=line[i],b=line[i+1],d=Math.hypot(b[0]-a[0],b[1]-a[1]),n=Math.max(1,Math.ceil(d/step));for(let k=0;k<=n;k++){const t=k/n;out.push([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t])}}}return out}
function analyzeImplantation(m,solution,angle){
  const lat=num(m.implantation?.centerLat||m.gpsLat),lng=num(m.implantation?.centerLng||m.gpsLng);
  if(!Number.isFinite(lat)||!Number.isFinite(lng)||!m.cadastre?.features)return {lines:[],parcels:[],convention:'PLAN / GPS MANQUANT'};
  const local=solutionShape(solution.id,angle), geoLines=local.map(line=>line.map(([x,y])=>toLngLat(x,y,lng,lat)));
  const samples=sampleLines(local,.5).map(([x,y])=>toLngLat(x,y,lng,lat));
  const hits=[];
  m.cadastre.features.forEach((f,i)=>{
    const info=parcelInfo(f,i), id=info.id;
    if(samples.some(pt=>pointInGeom(pt,f.geometry))){
      let lengthM=0;
      for(const line of local)for(let j=0;j<line.length-1;j++){
        const a=line[j],b=line[j+1],mid=toLngLat((a[0]+b[0])/2,(a[1]+b[1])/2,lng,lat);
        if(pointInGeom(mid,f.geometry)) lengthM+=Math.hypot(b[0]-a[0],b[1]-a[1]);
      }
      hits.push({id,feature:f,info,status:m.parcelStatus?.[id]||'Non renseigné',lengthM:Math.round(lengthM*10)/10});
    }
  });
  const rules=hits.map(x=>landRule(x.status));
  const conv=rules.some(x=>x.need==='OUI')?'OUI':rules.some(x=>x.need==='À VÉRIFIER')?'À VÉRIFIER':hits.length?'NON*':'HORS PARCELLE / À VÉRIFIER';
  return {lines:geoLines,parcels:hits,convention:conv,ruleText:[...new Set(rules.map(x=>x.label))].join(' · ')}
}
function geoBounds(fc,extra=[]){let xs=[],ys=[];(fc?.features||[]).forEach(f=>{const walk=c=>Array.isArray(c?.[0])?c.forEach(walk):(xs.push(c[0]),ys.push(c[1]));walk(f.geometry?.coordinates)});extra.flat(3).forEach((v,i,a)=>{});for(const line of extra)for(const p of line){xs.push(p[0]);ys.push(p[1])}if(!xs.length)return [55.44,-20.9,55.46,-20.88];return [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)]}
function pathForRing(r,b,w=900,h=560,pad=25){const [minX,minY,maxX,maxY]=b,s=Math.min((w-2*pad)/(maxX-minX||1),(h-2*pad)/(maxY-minY||1));return r.map((p,i)=>`${i?'L':'M'} ${pad+(p[0]-minX)*s} ${h-pad-(p[1]-minY)*s}`).join(' ')+' Z'}
function linePath(line,b,w=900,h=560,pad=25){const [minX,minY,maxX,maxY]=b,s=Math.min((w-2*pad)/(maxX-minX||1),(h-2*pad)/(maxY-minY||1));return line.map((p,i)=>`${i?'L':'M'} ${pad+(p[0]-minX)*s} ${h-pad-(p[1]-minY)*s}`).join(' ')}

function allCoords(fc){
  const out=[];
  const walk=c=>{
    if(!Array.isArray(c)) return;
    if(c.length>=2 && Number.isFinite(Number(c[0])) && Number.isFinite(Number(c[1]))) { out.push([Number(c[0]),Number(c[1])]); return; }
    c.forEach(walk);
  };
  (fc?.features||[]).forEach(f=>walk(f?.geometry?.coordinates));
  return out;
}
function bbox(points){
  const valid=(points||[]).filter(p=>Array.isArray(p)&&Number.isFinite(p[0])&&Number.isFinite(p[1]));
  if(!valid.length) return [55.44,-20.90,55.46,-20.88];
  let minX=Math.min(...valid.map(p=>p[0])), maxX=Math.max(...valid.map(p=>p[0]));
  let minY=Math.min(...valid.map(p=>p[1])), maxY=Math.max(...valid.map(p=>p[1]));
  if(minX===maxX){minX-=.0001;maxX+=.0001} if(minY===maxY){minY-=.0001;maxY+=.0001}
  const dx=(maxX-minX)*.08,dy=(maxY-minY)*.08;
  return [minX-dx,minY-dy,maxX+dx,maxY+dy];
}
function geometryRings(geometry){
  if(!geometry) return [];
  if(geometry.type==='Polygon') return geometry.coordinates||[];
  if(geometry.type==='MultiPolygon') return (geometry.coordinates||[]).flat();
  return [];
}



async function reportUiError(error, context='renderer'){
  const payload={at:new Date().toISOString(),context,message:String(error?.message||error),stack:String(error?.stack||''),userAgent:navigator?.userAgent||'',version:APP_VERSION};
  console.error('SECAB error',payload);
  try{if(IS_DESKTOP&&window.secabDesktop?.reportError)await window.secabDesktop.reportError(payload)}catch{}
  try{localStorage.setItem('secab-last-ui-error',JSON.stringify(payload))}catch{}
}

class ErrorBoundary extends React.Component{
  constructor(props){super(props);this.state={error:null,details:''}}
  static getDerivedStateFromError(error){return {error}}
  componentDidCatch(error,info){this.setState({details:info?.componentStack||''});reportUiError(error,this.props.name||'module')}
  render(){
    if(this.state.error)return <section className="card fatalErrorCard"><h2>Module momentanément indisponible</h2><div className="status ko">L’erreur a été isolée : les autres données du logiciel restent conservées.</div><p><b>Détail :</b> {String(this.state.error?.message||this.state.error)}</p><div className="actions"><button onClick={()=>this.setState({error:null,details:''})}>Réessayer</button><button className="secondaryAction" onClick={()=>location.reload()}>Recharger le logiciel</button><button className="secondaryAction" onClick={()=>navigator.clipboard?.writeText(`${this.state.error?.stack||this.state.error}
${this.state.details}`)}>Copier le diagnostic</button></div></section>;
    return this.props.children;
  }
}



function mergeIncomingRecords(existing,incoming){
  const map=new Map(existing.map(x=>[x.uuid||x.id,x]));
  let created=0,updated=0,ignored=0,conflicts=0;
  for(const raw of incoming||[]){
    const x=normalizeRecord(raw),key=x.uuid||x.id;if(!key)continue;
    const old=map.get(key);
    if(!old){map.set(key,{...x,syncState:{...(x.syncState||{}),status:'synced',lastPull:new Date().toISOString()}});created++;continue}
    const incomingTime=String(x.updatedAt||x.exportedAt||''),oldTime=String(old.updatedAt||'');
    if(incomingTime>oldTime){
      if(old.syncState?.status==='pending'){map.set(key,{...old,syncState:{...(old.syncState||{}),status:'conflict',error:'Version terrain plus récente reçue alors que des modifications bureau sont en attente'},remoteConflict:x});conflicts++}
      else{map.set(key,{...x,syncState:{...(x.syncState||{}),status:'synced',lastPull:new Date().toISOString()}});updated++}
    }else ignored++;
  }
  return {records:[...map.values()],created,updated,ignored,conflicts};
}

function App(){
  const seed=[{...EMPTY,id:uid(),uuid:uid(),affaire:'POKOLBIN',codeGdo:'97420P7733',commune:'Saint-Denis',rapport:'R-2026-001',rm:'4.28',rni:'247',rmn:'246.9',resistivite:'98.6',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()}];
  const [storedRecords,setStoredRecords]=useLocal('secab-premium-v24-records',seed); const [driveConfig,setDriveConfigState]=useLocal(DRIVE_CONFIG_KEY,DEFAULT_DRIVE_CONFIG); const records=useMemo(()=>storedRecords.map(normalizeRecord),[storedRecords]); const activeRecords=useMemo(()=>records.filter(r=>!r.deletedAt),[records]); const setRecords=updater=>setStoredRecords(old=>typeof updater==='function'?updater(old.map(normalizeRecord)):updater); const [current,setCurrent]=useState(activeRecords[0]?.id||records[0]?.id); const [tab,setTab]=useState('dashboard'); const [savedAt,setSavedAt]=useState(Date.now()); const [syncReminder,setSyncReminder]=useState(''); const [simpleSyncSummary,setSimpleSyncSummary]=useState({lastScan:'',lastResult:'',imported:0,errors:0}); const [driveFolderStatus,setDriveFolderStatus]=useState({checked:false,configured:Boolean(localStorage.getItem(SAF_FOLDER_KEY)),name:''});
  const m=records.find(x=>x.id===current)||activeRecords[0]||records[0]||{...EMPTY,id:uid(),uuid:uid()};
  useEffect(()=>{const onError=e=>reportUiError(e.error||new Error(e.message||'Erreur JavaScript'),'global');const onReject=e=>reportUiError(e.reason||new Error('Promesse rejetée'),'unhandledrejection');window.addEventListener('error',onError);window.addEventListener('unhandledrejection',onReject);return()=>{window.removeEventListener('error',onError);window.removeEventListener('unhandledrejection',onReject)}},[]);
  useEffect(()=>{if(!IS_DESKTOP||!window.secabDesktop?.createBackup)return;const backup=()=>window.secabDesktop.createBackup({version:APP_VERSION,records,driveConfig,createdAt:new Date().toISOString()}).catch(e=>reportUiError(e,'auto-backup'));const id=setInterval(backup,10*60*1000);const onVisibility=()=>{if(document.visibilityState==='hidden')backup()};document.addEventListener('visibilitychange',onVisibility);return()=>{clearInterval(id);document.removeEventListener('visibilitychange',onVisibility);backup()}},[storedRecords,driveConfig]);
  const update=p=>{if(!IS_DESKTOP&&m.validation?.locked){alert('Cette affaire est verrouillée après enregistrement. Demandez une autorisation de réouverture à votre responsable.');return}const now=new Date().toISOString();setRecords(rs=>rs.map(r=>r.id===m.id?{...r,...p,updatedAt:now}:r));setSavedAt(Date.now())};
  const add=()=>{const x={...EMPTY,id:uid(),uuid:uid(),rapport:`R-${new Date().getFullYear()}-${String(activeRecords.length+1).padStart(3,'0')}`,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};setRecords(rs=>[x,...rs]);setCurrent(x.id);setTab('identification')};
  useEffect(()=>{mirrorRecordsToIndexedDB(records)},[storedRecords]);
  useEffect(()=>{const check=()=>{if(IS_DESKTOP)return;const slot=reminderSlot();if(!slot)return;const key=`secab-sync-${today()}-${slot}`;if(!localStorage.getItem(key))setSyncReminder(slot)};check();const id=setInterval(check,60000);return()=>clearInterval(id)},[]);
  useEffect(()=>{const retry=async()=>{if(!driveConfigured(driveConfig)||!navigator.onLine)return;const pending=await getPendingSync();if(!pending.length)return;try{await pushDrive(pending.map(x=>normalizeRecord(x.record)),'reprise-automatique')}catch{}};window.addEventListener('online',retry);const id=setInterval(retry,5*60*1000);retry();return()=>{window.removeEventListener('online',retry);clearInterval(id)}},[driveConfig.webAppUrl,driveConfig.folderId,driveConfig.secret]);
  useEffect(()=>{if(IS_DESKTOP||!driveConfigured(driveConfig))return;const poll=async()=>{try{const r=await callDriveBridge(driveConfig,{action:'listUnlockAuthorizations'});const auths=r.records||[];if(!auths.length)return;setRecords(rs=>rs.map(rec=>{const a=auths.find(x=>x.uuid===(rec.uuid||rec.id));if(!a||!rec.validation?.locked)return rec;return {...rec,validation:{...(rec.validation||{}),locked:false,managerAt:a.authorizedAt,unlockToken:a.token,unlockRequestedAt:'',unlockReason:''},audit:[...(rec.audit||[]),auditEntry('Déverrouillage Drive appliqué',`Autorisation ${a.responsable||'responsable'}`)]}}))}catch(e){console.warn('Polling déverrouillage',e)}};poll();const id=setInterval(poll,5*60*1000);return()=>clearInterval(id)},[driveConfig.webAppUrl,driveConfig.folderId,driveConfig.secret]);

  useEffect(()=>{if(!IS_NATIVE_ANDROID)return;getSecabDriveFolderStatus().then(x=>setDriveFolderStatus({checked:true,configured:Boolean(x?.configured),name:x?.name||''})).catch(()=>setDriveFolderStatus({checked:true,configured:Boolean(localStorage.getItem(SAF_FOLDER_KEY)),name:''}))},[]);

  useEffect(()=>{
    if(!IS_DESKTOP||!window.secabDesktop?.scanSimpleSyncFolder)return;
    let stopped=false;
    const scan=async()=>{try{const result=await window.secabDesktop.scanSimpleSyncFolder();if(stopped)return;if(!result?.ok){setSimpleSyncSummary(x=>({...x,lastScan:new Date().toISOString(),lastResult:result?.error||'Dossier non configuré',errors:(x.errors||0)+1}));return}let summary={created:0,updated:0,ignored:0,conflicts:0};if(result.records?.length){setRecords(old=>{const merged=mergeIncomingRecords(old,result.records);summary=merged;return merged.records});setSavedAt(Date.now())}setSimpleSyncSummary({lastScan:result.config?.lastScan||new Date().toISOString(),lastResult:result.config?.lastResult||'Aucune nouveauté',imported:(result.records||[]).length,errors:(result.errors||[]).length,created:summary.created||0,updated:summary.updated||0,ignored:summary.ignored||0,conflicts:summary.conflicts||0})}catch(e){console.warn('Synchronisation dossier Drive',e);setSimpleSyncSummary(x=>({...x,lastScan:new Date().toISOString(),lastResult:e.message,errors:(x.errors||0)+1}))}};
    scan();const timer=setInterval(scan,10000);return()=>{stopped=true;clearInterval(timer)};
  },[]);
  const pushDrive=async(list=records,reason='manual')=>{if(!driveConfigured(driveConfig))throw new Error('Google Drive non configuré');const now=new Date().toISOString();try{const payload=list.map(packageRecord);const result=await callDriveBridge(driveConfig,{action:'push',records:payload,reason});await clearPendingSync(list.map(r=>r.uuid||r.id));setRecords(rs=>rs.map(r=>list.some(x=>(x.uuid||x.id)===(r.uuid||r.id))?{...r,syncState:{...(r.syncState||{}),status:'synced',lastPush:now,error:'',version:(r.syncState?.version||0)+1}}:r));const next={...driveConfig,lastPush:now,status:`${result.created||0} créée(s), ${result.updated||0} mise(s) à jour, ${result.unchanged||0} inchangée(s)`};setDriveConfigState(next);saveDriveConfig(next);await writeSyncLog('success','Synchronisation Drive',next.status);return result}catch(e){for(const r of list)await queuePendingSync(r,reason);setRecords(rs=>rs.map(r=>list.some(x=>(x.uuid||x.id)===(r.uuid||r.id))?{...r,syncState:{...(r.syncState||{}),status:'pending',error:e.message}}:r));await writeSyncLog('error','Échec synchronisation Drive',e.message);throw e}};
  const exportTerrainDay=async(slot='manual')=>{const todays=activeRecords.filter(r=>String(r.date||r.updatedAt||'').slice(0,10)===today()||String(r.updatedAt||'').slice(0,10)===today());const selected=todays.length?todays:activeRecords;const name=`SECAB_transfert_terrain_${today()}_${slot}.secabday`;const payload=JSON.stringify(makeSyncPackage(selected,slot),null,2);try{await exportPackageSimple(name,payload)}catch{download(name,payload,'application/json')}if(slot!=='manual')localStorage.setItem(`secab-sync-${today()}-${slot}`,new Date().toISOString());setSyncReminder('')};
  const finalizeAndNew=async()=>{
    const now=new Date().toISOString();
    const rev=revisionSnapshot(m,!IS_DESKTOP?'Clôture terrain':'Enregistrement bureau',!IS_DESKTOP?(m.technicien||'Technicien terrain'):(m.responsable||'Bureau SECAB'));
    const final={...m,statut:computeFinal(m).ok||compute(m).ok?'Validé':m.statut==='Brouillon'?'À contrôler':m.statut,validation:{...(m.validation||{}),technicianAt:m.validation?.technicianAt||now,locked:!IS_DESKTOP,lockedAt:!IS_DESKTOP?now:(m.validation?.lockedAt||''),lockedBy:!IS_DESKTOP?(m.technicien||'Technicien terrain'):(m.validation?.lockedBy||'')},revisions:[...(m.revisions||[]),rev],syncState:{...(m.syncState||{}),status:driveConfigured(driveConfig)?'pending':'local',error:''},audit:[...(m.audit||[]),auditEntry('Affaire enregistrée et clôturée sur le terminal',!IS_DESKTOP?'Affaire verrouillée pour le technicien':'Enregistrement bureau')],updatedAt:now};
    setRecords(rs=>rs.map(r=>r.id===m.id?final:r));
    await archiveRecordDurably(final);
    if(driveConfigured(driveConfig)&&driveConfig.autoSync) pushDrive([final],'finalisation').catch(e=>console.warn('Drive sync différée',e));
    const packageName=`${safe(final.codeGdo||final.numeroPoste||final.affaire||final.uuid)}_${safe(final.uuid)}.secabpkg`;
    const packagePayload=JSON.stringify(packageRecord(final),null,2);
    let transferMessage='Affaire enregistrée localement.';
    try{
      const transfer=await exportPackageSimple(packageName,packagePayload);
      if(transfer.mode==='drive-folder') transferMessage='Affaire enregistrée sur le téléphone et déposée dans le dossier Google Drive sélectionné.';
      else if(transfer.mode==='share') transferMessage='Affaire enregistrée sur le téléphone. Le menu de partage a été ouvert.';
    }catch(e){transferMessage=`Affaire enregistrée localement, mais transfert Drive non réalisé : ${e.message}`;}
    const x={...EMPTY,id:uid(),uuid:uid(),rapport:`R-${new Date().getFullYear()}-${String(activeRecords.length+1).padStart(3,'0')}`,createdAt:now,updatedAt:now};
    setRecords(rs=>[x,...rs.map(r=>r.id===m.id?final:r)]);setCurrent(x.id);setTab('identification');setSavedAt(Date.now());alert(transferMessage);
  };
  const reportingRecords=useMemo(()=>activeRecords.filter(r=>!r.isTest),[activeRecords]); const stats=useMemo(()=>({total:reportingRecords.length,ok:reportingRecords.filter(r=>compute(r).ok).length,ko:reportingRecords.filter(r=>!compute(r).ok).length}),[reportingRecords]);
  const [globalQuery,setGlobalQuery]=useState('');
  const globalResults=useMemo(()=>{const q=globalQuery.trim().toLowerCase();if(!q)return [];return activeRecords.filter(r=>[r.numeroPoste,r.codeGdo,r.rapport,r.affaire,r.commune,r.typeOuvrage,r.technicien,r.uuid,r.client,r.marche].some(v=>String(v||'').toLowerCase().includes(q))).slice(0,12)},[activeRecords,globalQuery]);
  const workflow=[['identification','1','Identification'],['terrain','2','Terrain / GPS'],['mesures','3','Mesures'],['solutions','4','Diagnostic'],['implantation','5','Implantation'],['controleFinal','6','Contrôle final'],['rapport','7','Rapport']];
  const workflowIndex=workflow.findIndex(([k])=>k===tab);
  return <div className="app">{IS_NATIVE_ANDROID&&driveFolderStatus.checked&&!driveFolderStatus.configured&&<div className="syncReminderOverlay"><div className="syncReminderCard setupDriveCard"><h2>📁 Configuration unique Google Drive</h2><p>Sélectionnez le dossier partagé réservé à ce technicien :</p><p><b>mesure & amélioration 26 / Synchronisation / A_importer / Technicien</b></p><p>Cette autorisation sera mémorisée. Ensuite, chaque affaire clôturée sera déposée automatiquement dans ce dossier.</p><button onClick={async()=>{try{const r=await chooseSecabDriveFolder();setDriveFolderStatus({checked:true,configured:true,name:r.name||'Dossier Google Drive'});await testSecabDriveFolder();alert('Dossier configuré et test d’écriture réussi.')}catch(e){alert(e.message)}}}>Choisir le dossier et tester</button><button className="secondaryAction" onClick={()=>setDriveFolderStatus(x=>({...x,checked:false}))}>Configurer plus tard</button></div></div>}{syncReminder&&<div className="syncReminderOverlay"><div className="syncReminderCard"><h2>🔄 Transfert des données de {syncReminder}</h2><p>Exportez maintenant les affaires du jour pour les transmettre au logiciel bureau. Le fichier généré contient les données et les photos originales.</p><button onClick={async()=>{try{if(driveConfigured(driveConfig)){const todays=activeRecords.filter(r=>String(r.date||r.updatedAt||'').slice(0,10)===today()||String(r.updatedAt||'').slice(0,10)===today());await pushDrive(todays.length?todays:activeRecords,syncReminder);localStorage.setItem(`secab-sync-${today()}-${syncReminder}`,new Date().toISOString());setSyncReminder('');alert('Synchronisation Google Drive terminée sans doublon.')}else await exportTerrainDay(syncReminder)}catch(e){alert(e.message)}}}>{driveConfigured(driveConfig)?'Synchroniser maintenant vers Google Drive':'Exporter et partager vers le bureau'}</button><button className="secondaryAction" onClick={()=>setSyncReminder('')}>Me le rappeler plus tard</button></div></div>}<aside><div className="brand"><img src="./secab-logo.jpg"/><div><b>SECAB</b><span>Couplage Expert · V{APP_VERSION}</span></div></div><button className="new" onClick={add}>＋ Nouvelle affaire</button>{[['dashboard','Accueil'],['identification','1. Identification'],['terrain','2. Terrain / GPS'],['mesures','3. Mesures & photos'],['solutions','4. Diagnostic & solutions'],['implantation','5. Carte & implantation'],['controleFinal','6. Contrôle final'],['rapport','7. Rapport premium'],['registre','Registre EDF / DOE'],...(IS_DESKTOP?[['reporting','📊 Reporting'],['administration','⚙ Administration']]:[])].map(([k,l])=><button key={k} className={tab===k?'active':''} onClick={()=>setTab(k)}>{l}</button>)}</aside><main><header><div><h1>{m.affaire||'Nouvelle affaire'}</h1><p>{m.typeOuvrage||'Type d’ouvrage à renseigner'} · {m.commune} <span className="platformBadge">{IS_DESKTOP?'Mode bureau':'Mode terrain'}</span> <span className="saveBadge">✓ Sauvegardé {new Date(savedAt).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})}</span> <span className={`syncPill ${m.syncState?.status||'local'}`}>{m.syncState?.status==='synced'?'☁ Drive à jour':m.syncState?.status==='pending'?'⏳ Envoi en attente':m.syncState?.status==='conflict'?'⚠ Conflit Drive':'💾 Local'}</span></p></div><div className="globalSearchWrap"><input value={globalQuery} onChange={e=>setGlobalQuery(e.target.value)} placeholder="🔎 N° poste, GDO, commune, rapport..."/>{globalQuery&&<div className="globalSearchResults">{globalResults.length?globalResults.map(r=><button key={r.id} onClick={()=>{setCurrent(r.id);setTab('rapport');setGlobalQuery('')}}><b>{r.numeroPoste||r.codeGdo||r.rapport||'Affaire'}</b><span>{r.codeGdo||'Sans GDO'} · {r.commune||'—'} · {r.typeOuvrage||'—'}</span></button>):<p>Aucune affaire trouvée.</p>}</div>}</div><select value={m.id} onChange={e=>setCurrent(e.target.value)}>{activeRecords.map(r=><option key={r.id} value={r.id}>{r.rapport||r.uuid} · {r.affaire||'Sans affaire'}</option>)}</select></header>{m.validation?.locked&&!IS_DESKTOP&&<div className="lockedBanner"><b>🔒 Affaire verrouillée après enregistrement</b><span>Lecture seule. Une autorisation du responsable est nécessaire pour reprendre la saisie.</span></div>}{workflowIndex>=0&&<nav className="workflowStepper">{workflow.map(([k,n,l],i)=><button key={k} className={`${tab===k?'active ':''}${i<workflowIndex?'done':''}`} onClick={()=>setTab(k)}><span>{i<workflowIndex?'✓':n}</span><b>{l}</b></button>)}</nav>}{tab==='dashboard'&&<Dashboard stats={stats} records={activeRecords} setCurrent={setCurrent} setTab={setTab}/>} {tab==='identification'&&<Identification m={m} update={update} next={()=>setTab('terrain')}/>} {tab==='terrain'&&<Terrain m={m} update={update} next={()=>setTab('mesures')} back={()=>setTab('identification')}/>} {tab==='mesures'&&<Measures m={m} update={update} next={()=>setTab('solutions')} back={()=>setTab('terrain')}/>} {tab==='solutions'&&<ErrorBoundary><Solutions m={m} update={update} next={()=>setTab('implantation')} nextNoWork={()=>setTab('controleFinal')} back={()=>setTab('mesures')}/></ErrorBoundary>} {tab==='implantation'&&<ErrorBoundary><Implantation m={m} update={update} next={()=>setTab(m.solutionRetenue==='none'?'rapport':'controleFinal')} back={()=>setTab('solutions')}/></ErrorBoundary>} {tab==='controleFinal'&&<FinalControl m={m} update={update} next={()=>setTab('rapport')} back={()=>setTab('implantation')}/>} {tab==='registre'&&<ErrorBoundary><Registry records={activeRecords} allRecords={records} setRecords={setRecords} active={m} exportTerrainDay={exportTerrainDay} driveConfig={driveConfig} setDriveConfigState={setDriveConfigState} pushDrive={pushDrive} simpleSyncSummary={simpleSyncSummary} driveFolderStatus={driveFolderStatus} setDriveFolderStatus={setDriveFolderStatus}/></ErrorBoundary>} {tab==='reporting'&&IS_DESKTOP&&<Reporting records={reportingRecords} setCurrent={setCurrent} setTab={setTab}/>} {tab==='administration'&&IS_DESKTOP&&<Administration records={records} setRecords={setRecords} driveConfig={driveConfig}/>} {tab==='rapport'&&<><Report m={m}/><div className="workflowActions noPrint finalSaveBar"><button onClick={()=>setTab(m.solutionRetenue==='none'?'solutions':'controleFinal')}>← Étape précédente</button><button className="secondaryAction" onClick={()=>setTab('registre')}>Registre / synchronisation</button><button className="finalSaveButton" onClick={finalizeAndNew}>💾 Enregistrer définitivement et créer une nouvelle affaire</button></div></>}</main></div>
}

function Dashboard({stats,records,setCurrent,setTab}){
  const [query,setQuery]=useState('');
  const [filter,setFilter]=useState('all');
  const visible=records.filter(r=>{
    const c=compute(r), photos=Object.values(r.measurePhotos||{}).filter(Boolean).length;
    const matchFilter=filter==='all'||(filter==='ok'&&c.ok)||(filter==='ko'&&!c.ok)||(filter==='photos'&&photos>0);
    const q=query.trim().toLowerCase();
    const matchQuery=!q||[r.affaire,r.codeGdo,r.numeroPoste,r.commune,r.rapport,r.typeOuvrage,r.technicien,r.uuid,r.marche,r.client].some(v=>String(v||'').toLowerCase().includes(q));
    return matchFilter&&matchQuery;
  });
  const card=(label,val,key)=> <button className={`kpi ${filter===key?'kpiActive':''}`} onClick={()=>setFilter(key)}><span>{label}</span><b>{val}</b></button>;
  return <section className="grid"><div className="hero"><div><small>SECAB COUPLAGE EXPERT</small><h2>Contrôle, diagnostic et amélioration des mises à la terre</h2><p>Application terrain Android et logiciel bureau Windows. Formules EDF B13-23 verrouillées.</p></div><div className="formula"><b>Couplage séparé</b><span>Rc = (RM + RNi − RMN) / 2</span><span>c = Rc / RM</span><em>Conforme si c &lt; 0,15</em></div></div>
  {card('Affaires',stats.total,'all')}{card('Conformes',stats.ok,'ok')}{card('Non conformes',stats.ko,'ko')}<div className="kpi dateTimeKpi"><span>Date et heure</span><b>{new Date().toLocaleDateString('fr-FR')}</b><em>{new Date().toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'})}</em></div>
  <div className="card wide"><div className="recordsToolbar"><div><h2>Affaires en mémoire</h2><p>{visible.length} affaire(s) affichée(s)</p></div><input className="quickSearch" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Recherche rapide : n° poste, GDO, affaire, commune, rapport, technicien..."/></div>
  {visible.length?visible.map(r=>{const c=compute(r);return <button className="recordRow" key={r.id} onClick={()=>{setCurrent(r.id);setTab('rapport')}}><b>{r.affaire||'Sans affaire'}</b><span>{r.commune}</span><span>{r.terreConfig==='interconnectee'?'Interconnectée':'Séparée'}</span><span className={c.ok?'okText':'koText'}>{c.ok?'Conforme':'À traiter'}</span><em>Ouvrir le rapport →</em></button>}):<p className="emptyState">Aucune affaire ne correspond à la recherche.</p>}</div></section>
}

const COMMUNE_MAP_POSITIONS={
  'Le Port':[18,17],'La Possession':[29,29],'Saint-Paul':[17,39],'Trois-Bassins':[20,49],'Saint-Leu':[22,58],'Les Avirons':[26,65],'L’Étang-Salé':[29,70],
  'Saint-Louis':[38,73],'Cilaos':[43,55],'Entre-Deux':[46,65],'Le Tampon':[57,66],'Saint-Pierre':[46,82],'Petite-Île':[60,84],'Saint-Joseph':[72,84],
  'Saint-Philippe':[84,78],'Sainte-Rose':[86,63],'La Plaine-des-Palmistes':[65,56],'Saint-Benoît':[73,45],'Bras-Panon':[70,34],'Saint-André':[76,27],
  'Sainte-Suzanne':[67,18],'Sainte-Marie':[57,21],'Saint-Denis':[42,16],'Salazie':[52,40]
};
const COMMUNE_MAP_PATHS={"Le Port":"M 139 143 L 141 147 L 140 155 L 138 157 L 137 168 L 132 178 L 138 192 L 138 206 L 134 224 L 120 238 L 103 247 L 94 246 L 92 244 L 86 246 L 86 249 L 78 256 L 74 263 L 69 266 L 70 276 L 75 285 L 73 303 L 74 315 L 84 330 L 107 350 L 107 355 L 115 363 L 117 368 L 126 376 L 127 395 L 136 399 L 143 408 L 141 415 L 143 421 L 143 435 L 141 446 L 139 447 L 136 456 L 142 463 L 150 487 L 159 494 L 166 496 L 171 503 L 179 508 L 179 511 L 190 519 L 190 525 L 193 529 L 190 535 L 193 540 L 198 544 L 223 547 L 242 552 L 259 560 L 272 575 L 275 583 L 280 588 L 295 596 L 315 598 L 319 601 L 320 606 L 325 612 L 340 616 L 341 618 L 348 620 L 351 625 L 356 623 L 369 623 L 395 636 L 406 637 L 412 642 L 416 642 L 420 645 L 421 650 L 424 648 L 436 648 L 440 651 L 450 651 L 459 647 L 462 650 L 462 654 L 464 652 L 470 654 L 482 664 L 495 663 L 499 659 L 517 660 L 518 664 L 524 667 L 536 659 L 550 660 L 561 650 L 591 652 L 598 651 L 613 644 L 635 642 L 638 638 L 654 640 L 665 636 L 684 621 L 693 609 L 695 603 L 690 580 L 692 555 L 688 545 L 690 535 L 688 516 L 690 514 L 691 501 L 694 495 L 694 485 L 700 474 L 700 469 L 712 457 L 712 449 L 714 447 L 712 444 L 712 438 L 724 434 L 721 423 L 723 406 L 718 402 L 713 386 L 704 381 L 696 380 L 693 375 L 683 367 L 676 364 L 668 366 L 663 361 L 657 347 L 645 337 L 639 324 L 625 311 L 613 294 L 613 287 L 616 284 L 616 280 L 608 276 L 604 265 L 598 259 L 589 257 L 586 253 L 586 246 L 583 244 L 580 217 L 581 201 L 578 188 L 565 166 L 550 151 L 544 141 L 523 128 L 505 123 L 496 124 L 467 107 L 454 109 L 447 104 L 438 104 L 435 102 L 428 102 L 422 106 L 417 106 L 375 92 L 368 92 L 358 96 L 336 94 L 320 81 L 314 80 L 307 85 L 286 83 L 256 92 L 252 98 L 242 102 L 235 109 L 229 111 L 220 122 L 210 127 L 207 134 L 193 143 L 180 145 L 173 144 L 168 147 L 159 146 L 156 143 L 147 141 Z","La Possession":"M 233 112 L 223 124 L 214 128 L 204 141 L 191 147 L 191 151 L 188 155 L 192 161 L 183 180 L 181 190 L 210 194 L 218 197 L 235 214 L 236 219 L 243 222 L 241 220 L 242 215 L 248 214 L 249 220 L 246 221 L 246 223 L 250 224 L 255 229 L 259 229 L 261 233 L 265 235 L 270 248 L 269 253 L 265 258 L 268 266 L 268 275 L 271 277 L 267 281 L 272 286 L 272 289 L 277 291 L 283 298 L 282 305 L 270 321 L 273 321 L 285 333 L 292 327 L 304 328 L 304 324 L 313 319 L 327 321 L 321 318 L 314 310 L 314 307 L 308 302 L 308 299 L 315 295 L 319 290 L 318 260 L 327 254 L 325 250 L 326 244 L 316 228 L 308 223 L 303 217 L 300 217 L 299 221 L 264 222 L 257 221 L 256 219 L 253 221 L 250 220 L 251 212 L 257 212 L 263 215 L 286 214 L 287 212 L 282 208 L 267 209 L 264 207 L 264 193 L 267 188 L 266 179 L 268 177 L 252 158 L 252 152 L 249 151 L 251 149 L 249 139 L 245 136 L 239 126 L 236 112 Z","Saint-Paul":"M 72 268 L 73 275 L 80 285 L 77 297 L 77 314 L 83 320 L 86 327 L 109 347 L 122 345 L 137 337 L 145 336 L 168 327 L 184 327 L 193 330 L 224 329 L 237 335 L 244 333 L 261 334 L 268 336 L 269 340 L 275 346 L 288 354 L 291 354 L 319 338 L 319 332 L 325 326 L 314 323 L 309 325 L 309 329 L 305 332 L 293 332 L 290 336 L 284 337 L 271 325 L 267 324 L 266 318 L 274 310 L 279 299 L 268 291 L 263 281 L 265 277 L 263 271 L 264 267 L 259 259 L 265 251 L 262 237 L 259 237 L 258 233 L 252 232 L 245 226 L 237 225 L 233 221 L 231 215 L 228 212 L 225 213 L 225 209 L 216 201 L 209 198 L 179 194 L 166 183 L 160 181 L 145 182 L 137 180 L 141 191 L 141 207 L 139 219 L 135 228 L 128 236 L 107 249 L 89 249 L 81 260 Z","Trois-Bassins":"M 111 351 L 111 355 L 117 360 L 120 367 L 126 370 L 129 377 L 139 376 L 149 369 L 159 368 L 174 360 L 205 354 L 234 355 L 241 359 L 254 358 L 269 360 L 272 363 L 278 363 L 284 357 L 272 348 L 269 348 L 264 340 L 260 338 L 245 337 L 242 339 L 236 339 L 223 333 L 194 334 L 182 331 L 169 331 L 157 335 L 166 339 L 166 343 L 163 345 L 154 344 L 153 342 L 157 340 L 153 337 L 152 343 L 150 342 L 150 339 L 141 340 L 127 347 L 126 350 L 121 349 Z","Saint-Leu":"M 272 366 L 256 362 L 240 363 L 232 358 L 205 358 L 196 361 L 184 361 L 179 365 L 175 364 L 167 367 L 161 372 L 155 372 L 154 374 L 150 373 L 140 380 L 136 379 L 130 381 L 129 389 L 131 394 L 139 397 L 146 407 L 146 435 L 144 447 L 140 456 L 144 459 L 147 471 L 151 476 L 151 482 L 160 491 L 165 491 L 174 501 L 180 504 L 182 493 L 188 485 L 187 482 L 191 481 L 193 477 L 192 469 L 210 445 L 227 430 L 233 420 L 236 421 L 236 419 L 243 413 L 248 402 L 255 399 L 266 388 L 266 380 L 270 377 L 273 368 Z","Les Avirons":"M 266 396 L 252 404 L 247 414 L 225 436 L 224 439 L 229 437 L 232 440 L 232 444 L 229 446 L 217 444 L 213 449 L 219 451 L 218 455 L 212 456 L 210 453 L 209 456 L 204 458 L 201 465 L 198 467 L 197 479 L 186 494 L 184 504 L 193 508 L 208 510 L 212 514 L 213 505 L 216 504 L 217 496 L 216 489 L 211 487 L 213 478 L 218 472 L 229 466 L 235 457 L 232 454 L 227 457 L 223 454 L 226 453 L 227 450 L 239 449 L 239 441 L 244 428 L 248 424 L 251 424 L 253 420 L 251 418 L 252 416 L 255 416 L 262 411 Z","L’Étang-Salé":"M 243 450 L 243 454 L 237 460 L 234 468 L 220 475 L 224 479 L 222 480 L 218 478 L 216 485 L 218 485 L 221 490 L 220 504 L 216 512 L 217 520 L 211 520 L 205 513 L 193 512 L 186 509 L 186 512 L 191 515 L 196 528 L 194 536 L 200 541 L 224 544 L 246 550 L 242 546 L 242 542 L 250 532 L 251 523 L 254 520 L 253 509 L 251 506 L 245 506 L 243 503 L 237 505 L 231 504 L 230 497 L 228 503 L 223 499 L 228 493 L 235 497 L 238 496 L 239 498 L 242 496 L 244 498 L 250 498 L 249 484 L 252 464 L 250 459 L 244 454 Z","Saint-Louis":"M 272 396 L 269 399 L 266 412 L 256 420 L 254 426 L 255 435 L 251 438 L 247 448 L 248 453 L 254 457 L 256 462 L 253 493 L 258 514 L 258 519 L 254 526 L 254 533 L 251 540 L 247 542 L 247 545 L 268 567 L 283 557 L 299 555 L 319 548 L 325 538 L 322 532 L 327 528 L 330 518 L 327 509 L 328 504 L 325 500 L 327 472 L 329 469 L 327 461 L 328 447 L 322 444 L 317 445 L 315 443 L 305 442 L 302 437 L 298 436 L 295 433 L 294 428 L 291 427 L 276 411 L 276 401 Z","Saint-Pierre":"M 271 570 L 280 584 L 296 593 L 317 595 L 323 600 L 322 603 L 324 606 L 328 606 L 327 609 L 343 614 L 348 613 L 353 621 L 370 620 L 386 629 L 390 629 L 396 633 L 405 634 L 407 627 L 406 623 L 414 601 L 413 593 L 415 590 L 427 582 L 440 580 L 447 575 L 451 575 L 449 572 L 459 564 L 467 551 L 477 549 L 477 544 L 474 535 L 462 545 L 455 548 L 448 560 L 440 564 L 439 568 L 436 566 L 432 569 L 428 569 L 422 577 L 412 579 L 405 584 L 387 566 L 378 565 L 378 562 L 385 557 L 383 553 L 374 549 L 365 540 L 364 533 L 349 516 L 345 516 L 339 519 L 339 533 L 335 534 L 334 540 L 326 549 L 308 557 L 284 561 Z","Petite-Île":"M 477 553 L 471 554 L 463 566 L 457 570 L 453 578 L 447 579 L 442 584 L 430 585 L 418 592 L 416 610 L 410 623 L 409 635 L 411 637 L 418 639 L 423 645 L 432 644 L 442 648 L 448 648 L 454 645 L 454 638 L 459 635 L 461 631 L 462 621 L 461 605 L 457 602 L 460 582 L 466 576 L 466 572 L 469 574 L 473 571 Z","Saint-Joseph":"M 511 448 L 499 459 L 493 462 L 481 486 L 481 500 L 477 505 L 476 513 L 479 523 L 478 535 L 481 545 L 481 557 L 477 572 L 471 579 L 466 580 L 461 600 L 465 603 L 466 631 L 458 641 L 465 649 L 475 653 L 476 656 L 483 661 L 493 660 L 498 656 L 518 657 L 522 663 L 525 663 L 536 656 L 549 657 L 560 647 L 579 648 L 582 645 L 582 636 L 577 630 L 574 618 L 574 607 L 576 604 L 562 572 L 562 564 L 566 557 L 568 538 L 561 532 L 557 525 L 554 499 L 526 496 L 523 494 L 522 490 L 530 478 L 530 465 L 522 454 Z","Saint-Philippe":"M 558 499 L 561 523 L 565 531 L 574 537 L 571 542 L 570 558 L 567 561 L 566 571 L 580 603 L 578 619 L 581 629 L 586 636 L 585 649 L 597 648 L 612 641 L 633 639 L 638 634 L 653 637 L 663 633 L 683 617 L 692 602 L 687 583 L 689 556 L 685 546 L 687 534 L 685 524 L 686 512 Z","Sainte-Rose":"M 711 389 L 704 385 L 694 383 L 689 376 L 679 369 L 666 369 L 661 364 L 655 350 L 650 345 L 636 358 L 633 366 L 626 374 L 627 380 L 625 383 L 630 386 L 630 390 L 627 393 L 628 397 L 623 403 L 619 404 L 619 411 L 613 417 L 608 417 L 586 427 L 582 431 L 582 435 L 578 435 L 574 438 L 560 436 L 560 439 L 556 440 L 554 445 L 536 461 L 534 465 L 534 479 L 527 492 L 688 508 L 691 483 L 697 473 L 697 467 L 709 456 L 709 435 L 711 433 L 718 434 L 721 432 L 718 425 L 718 412 L 720 408 L 712 398 Z","La Plaine-des-Palmistes":"M 448 374 L 449 378 L 454 379 L 457 382 L 455 389 L 462 395 L 462 399 L 465 403 L 463 413 L 467 417 L 467 421 L 475 421 L 476 425 L 484 430 L 489 429 L 490 426 L 493 430 L 499 429 L 503 418 L 509 414 L 515 413 L 533 447 L 538 449 L 537 452 L 541 451 L 545 444 L 549 444 L 556 434 L 560 432 L 569 435 L 573 434 L 579 429 L 579 424 L 582 426 L 593 420 L 535 350 L 525 343 L 514 347 L 511 353 L 511 358 L 495 362 L 486 370 L 479 369 L 474 374 L 470 375 L 465 369 L 459 368 Z","Saint-Benoît":"M 647 343 L 641 337 L 637 327 L 622 313 L 611 297 L 611 282 L 605 277 L 600 265 L 587 259 L 583 254 L 583 249 L 579 241 L 579 234 L 568 238 L 559 238 L 552 248 L 549 248 L 552 260 L 546 265 L 537 268 L 531 266 L 525 268 L 518 267 L 512 269 L 508 274 L 496 274 L 496 278 L 491 280 L 489 288 L 479 301 L 473 305 L 472 309 L 469 310 L 461 324 L 454 325 L 430 311 L 426 311 L 417 316 L 411 316 L 407 321 L 398 323 L 395 320 L 392 330 L 388 334 L 382 335 L 381 338 L 377 339 L 368 352 L 375 361 L 379 380 L 393 377 L 408 378 L 409 376 L 412 378 L 416 375 L 422 377 L 426 376 L 427 379 L 437 379 L 455 365 L 466 365 L 470 370 L 473 370 L 477 365 L 485 366 L 492 359 L 505 356 L 513 342 L 522 339 L 529 340 L 539 348 L 597 417 L 611 414 L 616 408 L 616 401 L 620 400 L 624 391 L 620 382 L 621 374 L 630 363 L 632 354 L 639 352 Z","Bras-Panon":"M 577 206 L 567 206 L 555 212 L 548 212 L 532 203 L 524 203 L 515 206 L 514 209 L 502 219 L 492 219 L 490 225 L 486 228 L 476 231 L 460 229 L 462 231 L 461 233 L 450 239 L 446 239 L 444 244 L 440 248 L 435 249 L 432 254 L 428 269 L 431 269 L 435 276 L 435 299 L 431 307 L 442 312 L 452 320 L 459 320 L 459 317 L 467 306 L 485 287 L 490 272 L 499 269 L 503 271 L 517 263 L 533 262 L 536 264 L 548 259 L 545 246 L 550 245 L 550 241 L 554 239 L 556 235 L 568 234 L 570 231 L 578 230 Z","Saint-André":"M 577 196 L 563 169 L 544 149 L 541 143 L 522 131 L 508 128 L 508 139 L 512 139 L 514 143 L 519 145 L 525 152 L 524 160 L 517 166 L 515 172 L 507 176 L 498 175 L 496 178 L 488 182 L 485 187 L 481 188 L 480 191 L 477 190 L 470 193 L 467 196 L 467 199 L 464 200 L 454 212 L 454 215 L 450 220 L 455 224 L 472 228 L 486 223 L 487 218 L 491 215 L 500 215 L 513 203 L 521 200 L 536 200 L 549 208 L 554 208 L 566 202 L 577 202 Z","Sainte-Suzanne":"M 504 127 L 495 127 L 466 110 L 459 112 L 451 111 L 451 117 L 446 127 L 446 141 L 452 153 L 452 159 L 442 170 L 437 184 L 424 208 L 424 212 L 414 228 L 415 230 L 426 231 L 444 219 L 467 190 L 484 183 L 487 178 L 500 169 L 503 172 L 512 169 L 515 162 L 521 158 L 521 154 L 518 153 L 517 148 L 513 148 L 510 143 L 504 142 Z","Sainte-Marie":"M 445 107 L 429 105 L 423 109 L 416 109 L 373 95 L 376 104 L 375 113 L 377 116 L 377 124 L 384 136 L 384 140 L 373 152 L 371 163 L 366 172 L 365 183 L 361 185 L 362 214 L 349 220 L 348 226 L 350 228 L 345 232 L 371 224 L 382 225 L 387 233 L 411 227 L 433 183 L 437 170 L 448 157 L 442 137 L 443 123 L 447 116 Z","Saint-Denis":"M 262 93 L 257 96 L 254 101 L 244 105 L 239 111 L 245 128 L 253 137 L 253 144 L 256 150 L 255 155 L 264 164 L 264 167 L 269 170 L 272 176 L 268 205 L 280 204 L 286 206 L 291 211 L 304 213 L 310 220 L 318 224 L 326 238 L 329 240 L 332 236 L 339 233 L 344 226 L 346 217 L 358 212 L 356 209 L 358 202 L 356 187 L 358 182 L 361 181 L 361 170 L 368 158 L 368 152 L 371 146 L 375 145 L 380 139 L 373 123 L 370 95 L 358 99 L 335 97 L 316 83 L 305 89 L 287 86 L 274 91 Z","Salazie":"M 455 228 L 446 222 L 429 234 L 414 234 L 410 232 L 391 237 L 386 237 L 379 228 L 372 228 L 342 239 L 334 240 L 329 245 L 331 256 L 323 261 L 322 293 L 313 302 L 317 301 L 317 305 L 322 313 L 325 313 L 326 316 L 331 317 L 334 321 L 345 327 L 350 333 L 350 337 L 357 339 L 365 348 L 377 333 L 388 329 L 394 315 L 397 315 L 401 319 L 409 312 L 422 310 L 427 305 L 431 298 L 431 276 L 424 270 L 428 253 L 434 245 L 437 245 L 440 240 L 443 239 L 444 236 L 454 232 Z","Cilaos":"M 333 325 L 324 332 L 325 337 L 322 341 L 307 349 L 302 354 L 295 356 L 290 360 L 286 360 L 276 371 L 274 380 L 270 381 L 270 386 L 279 399 L 280 410 L 298 427 L 300 433 L 303 433 L 307 438 L 324 440 L 329 443 L 337 438 L 349 436 L 361 427 L 368 406 L 369 392 L 375 382 L 375 375 L 369 359 L 361 352 L 354 342 L 346 339 L 344 331 Z","Entre-Deux":"M 392 382 L 377 385 L 372 397 L 372 407 L 363 431 L 346 442 L 338 442 L 332 447 L 330 457 L 333 470 L 330 476 L 329 499 L 332 503 L 334 516 L 331 530 L 329 532 L 329 538 L 331 537 L 332 531 L 336 529 L 336 516 L 347 512 L 350 508 L 355 506 L 355 495 L 364 495 L 367 492 L 368 487 L 378 483 L 380 468 L 377 467 L 376 463 L 378 461 L 377 457 L 382 454 L 383 436 L 390 431 L 399 433 L 400 423 L 396 418 L 393 395 L 389 387 L 392 386 Z","Le Tampon":"M 445 379 L 440 382 L 427 384 L 418 379 L 412 382 L 398 382 L 395 391 L 397 394 L 397 404 L 400 409 L 400 417 L 404 422 L 402 437 L 400 439 L 397 439 L 394 436 L 387 438 L 387 453 L 381 463 L 384 467 L 383 483 L 379 487 L 371 490 L 371 493 L 367 498 L 361 499 L 362 504 L 352 512 L 359 523 L 368 532 L 369 538 L 373 539 L 374 544 L 380 545 L 382 549 L 386 550 L 389 555 L 387 562 L 405 579 L 411 575 L 420 573 L 426 565 L 430 565 L 430 561 L 433 563 L 444 558 L 451 546 L 462 540 L 474 530 L 475 524 L 472 514 L 474 503 L 477 499 L 478 482 L 487 464 L 493 457 L 507 445 L 515 444 L 525 451 L 529 457 L 534 458 L 534 454 L 527 445 L 518 426 L 514 425 L 515 422 L 512 418 L 508 419 L 503 429 L 505 431 L 497 434 L 483 434 L 476 431 L 472 425 L 465 424 L 458 412 L 461 403 L 451 390 L 452 383 L 447 382 Z"};
function choroplethColor(value,min,max){if(!value)return '#eef2f6';const t=max===min?.35:(value-min)/(max-min);const hue=120*(1-t);const light=86-54*t;return `hsl(${hue} 78% ${light}%)`;}
function recordDateValue(r){const raw=r.date||r.validation?.lockedAt||r.updatedAt||r.createdAt;const d=raw?new Date(raw):null;return d&&!Number.isNaN(d.getTime())?d:null}
function meaningfulRecord(r){return Boolean(r.codeGdo||r.rm||r.rng||r.rni||r.rmn||r.rcDirect||r.validation?.locked||r.statut&&r.statut!=='Brouillon')}
function percent(n,d){return d?Math.round(n*1000/d)/10:0}
function countPhotos(r){return Object.values(r.measurePhotos||{}).filter(Boolean).length+(r.photos||[]).length+(r.afterWorkPhoto?1:0)+(r.reinstatementPhoto?1:0)}
function Reporting({records,setCurrent,setTab}){
  const base=useMemo(()=>records.filter(r=>!r.deletedAt&&!r.isTest&&meaningfulRecord(r)),[records]);
  const dates=base.map(recordDateValue).filter(Boolean).sort((a,b)=>a-b);
  const [from,setFrom]=useState(dates[0]?.toISOString().slice(0,10)||'');
  const [to,setTo]=useState(new Date().toISOString().slice(0,10));
  const [commune,setCommune]=useState('Toutes');
  const [technicien,setTechnicien]=useState('Tous');
  const [nature,setNature]=useState('Toutes');
  const [status,setStatus]=useState('Tous');
  const [ouvrage,setOuvrage]=useState('Tous');
  const [focus,setFocus]=useState('all');
  const [selectedCommune,setSelectedCommune]=useState('');
  const detailRef=useRef(null);
  const technicians=[...new Set(base.map(r=>r.technicien).filter(Boolean))].sort();
  const ouvrages=[...new Set(base.map(r=>r.typeOuvrage).filter(Boolean))].sort();
  const focusMatch=r=>{
    const compliant=computeFinal(r).ok||compute(r).ok;
    if(focus==='conformes')return compliant;
    if(focus==='nonConformes')return !compliant;
    if(focus==='travaux')return Boolean(r.solutionRetenue&&r.solutionRetenue!=='none');
    if(focus==='sansTravaux')return r.solutionRetenue==='none';
    if(focus==='controleFinal')return Object.values(r.finalMeasurements||{}).some(Boolean);
    if(focus==='synced')return r.syncState?.status==='synced';
    if(focus==='pending')return ['pending','conflict'].includes(r.syncState?.status);
    if(focus==='photos')return countPhotos(r)>0;
    if(focus==='distance')return Boolean(distanceAlert(r));
    if(focus==='locked')return Boolean(r.validation?.locked);
    return true;
  };
  const filtered=useMemo(()=>base.filter(r=>{const d=recordDateValue(r),ds=d?.toISOString().slice(0,10)||'';return (!from||ds>=from)&&(!to||ds<=to)&&(commune==='Toutes'||r.commune===commune)&&(technicien==='Tous'||r.technicien===technicien)&&(nature==='Toutes'||r.affaire===nature)&&(status==='Tous'||r.statut===status)&&(ouvrage==='Tous'||r.typeOuvrage===ouvrage)&&focusMatch(r)}),[base,from,to,commune,technicien,nature,status,ouvrage,focus]);
  const total=filtered.length, ok=filtered.filter(r=>computeFinal(r).ok||compute(r).ok).length, ko=total-ok;
  const withWorks=filtered.filter(r=>r.solutionRetenue&&r.solutionRetenue!=='none').length;
  const noWorks=filtered.filter(r=>r.solutionRetenue==='none').length;
  const finalControlled=filtered.filter(r=>Object.values(r.finalMeasurements||{}).some(Boolean)).length;
  const locked=filtered.filter(r=>r.validation?.locked).length;
  const synced=filtered.filter(r=>r.syncState?.status==='synced').length;
  const pending=filtered.filter(r=>['pending','conflict'].includes(r.syncState?.status)).length;
  const distanceWarnings=filtered.filter(r=>distanceAlert(r)).length;
  const photos=filtered.reduce((a,r)=>a+countPhotos(r),0);
  const communes=COMMUNES.map(name=>{const rows=filtered.filter(r=>r.commune===name),co=rows.filter(r=>computeFinal(r).ok||compute(r).ok).length;return {name,total:rows.length,ok:co,ko:rows.length-co,works:rows.filter(r=>r.solutionRetenue&&r.solutionRetenue!=='none').length}}).filter(x=>x.total).sort((a,b)=>b.total-a.total);
  const statusRows=STATUSES.map(name=>({name,total:filtered.filter(r=>r.statut===name).length})).filter(x=>x.total);
  const natureRows=['Mesure','Amélioration','Mesure et amélioration'].map(name=>({name,total:filtered.filter(r=>r.affaire===name).length})).filter(x=>x.total);
  const ouvrageRows=[...new Set(filtered.map(r=>r.typeOuvrage).filter(Boolean))].map(name=>({name,total:filtered.filter(r=>r.typeOuvrage===name).length})).sort((a,b)=>b.total-a.total).slice(0,8);
  const techRows=technicians.map(name=>({name,total:filtered.filter(r=>r.technicien===name).length,ok:filtered.filter(r=>r.technicien===name&&(computeFinal(r).ok||compute(r).ok)).length})).filter(x=>x.total).sort((a,b)=>b.total-a.total);
  const selected=communes.find(x=>x.name===selectedCommune);
  const positiveCounts=communes.map(x=>x.total).filter(n=>n>0);
  const minCommuneCount=positiveCounts.length?Math.min(...positiveCounts):0, maxCommuneCount=positiveCounts.length?Math.max(...positiveCounts):0;
  const reset=()=>{setFrom(dates[0]?.toISOString().slice(0,10)||'');setTo(new Date().toISOString().slice(0,10));setCommune('Toutes');setTechnicien('Tous');setNature('Toutes');setStatus('Tous');setOuvrage('Tous');setFocus('all');setSelectedCommune('')};
  const jumpToDetails=()=>setTimeout(()=>detailRef.current?.scrollIntoView({behavior:'smooth',block:'start'}),30);
  const selectFocus=f=>{setFocus(f);jumpToDetails()};
  const exportCsv=()=>{const cols=['rapport','codeGdo','numeroPoste','affaire','date','commune','typeOuvrage','technicien','statut','conformite','rm','rng','rni','rmn','rc','coefficient','solution','photos','sync'];const rows=[cols.join(';'),...filtered.map(r=>{const c=compute(r);return [r.rapport,r.codeGdo,r.numeroPoste,r.affaire,r.date,r.commune,r.typeOuvrage,r.technicien,r.statut,(computeFinal(r).ok||c.ok)?'Conforme':'Non conforme',r.rm,r.rng,r.rni,r.rmn,fmt(c.rc,3),fmt(c.c,4),r.solutionRetenue==='none'?'Aucun travaux':(ELECTRODES.find(x=>x.id===r.solutionRetenue)?.title||r.solutionRetenue),countPhotos(r),r.syncState?.status].map(v=>`"${String(v??'').replace(/"/g,'""')}"`).join(';')})];download(`SECAB_reporting_${from||'debut'}_${to||'fin'}.csv`,rows.join('\n'),'text/csv;charset=utf-8')};
  const exportExcel=()=>{
    const details=filtered.map(r=>{const c=compute(r),cf=computeFinal(r);return {
      'Date':recordDateValue(r)?.toLocaleDateString('fr-FR')||'', 'Rapport':r.rapport||'', 'Code GDO':r.codeGdo||'', 'N° poste':r.numeroPoste||'', 'Nature':r.affaire||'', 'Commune':r.commune||'', 'Type ouvrage':r.typeOuvrage||'', 'Technicien':r.technicien||'', 'Statut':r.statut||'', 'Conformité':(cf.ok||c.ok)?'Conforme':'Non conforme',
      'RM (Ω)':r.rm||'', 'RNg (Ω)':r.rng||'', 'RNi (Ω)':r.rni||'', 'RMN (Ω)':r.rmn||'', 'Rc (Ω)':Number.isFinite(c.rc)?c.rc:'', 'Coefficient':Number.isFinite(c.c)?c.c:'', 'Distance terres (m)':r.distance||'', 'Alerte < 8 m':distanceAlert(r)?'Oui':'Non',
      'Solution':r.solutionRetenue==='none'?'Aucun travaux':(ELECTRODES.find(x=>x.id===r.solutionRetenue)?.title||r.solutionRetenue||''), 'Photos':countPhotos(r), 'Synchronisation':r.syncState?.status||'local', 'Parcelles':(r.implantation?.analysis||[]).map(x=>x.parcelle||x.numero).filter(Boolean).join(', '), 'Dernière mise à jour':r.updatedAt||''
    }});
    const summary=[
      {'Indicateur':'Période','Valeur':`${from||'Début'} au ${to||'Aujourd’hui'}`},{'Indicateur':'Affaires','Valeur':total},{'Indicateur':'Conformes','Valeur':ok},{'Indicateur':'Non conformes','Valeur':ko},{'Indicateur':'Taux de conformité (%)','Valeur':percent(ok,total)},{'Indicateur':'Travaux proposés','Valeur':withWorks},{'Indicateur':'Aucun travaux','Valeur':noWorks},{'Indicateur':'Contrôles finaux','Valeur':finalControlled},{'Indicateur':'Synchronisées','Valeur':synced},{'Indicateur':'En attente / conflits','Valeur':pending},{'Indicateur':'Photos archivées','Valeur':photos},{'Indicateur':'Alertes distance < 8 m','Valeur':distanceWarnings}
    ];
    const wb=XLSX.utils.book_new();
    const wsDash=XLSX.utils.json_to_sheet(summary); wsDash['!cols']=[{wch:32},{wch:24}]; XLSX.utils.book_append_sheet(wb,wsDash,'Tableau de bord');
    const wsDetails=XLSX.utils.json_to_sheet(details); wsDetails['!freeze']={xSplit:0,ySplit:1}; wsDetails['!autofilter']={ref:wsDetails['!ref']}; XLSX.utils.book_append_sheet(wb,wsDetails,'Toutes les affaires');
    const addSheet=(name,rows)=>{const ws=XLSX.utils.json_to_sheet(rows);ws['!cols']=[{wch:30},{wch:14},{wch:14},{wch:18}];XLSX.utils.book_append_sheet(wb,ws,name)};
    addSheet('Par commune',communes.map(x=>({'Commune':x.name,'Affaires':x.total,'Conformes':x.ok,'Non conformes':x.ko,'Avec travaux':x.works})));
    addSheet('Par technicien',techRows.map(x=>({'Technicien':x.name,'Affaires':x.total,'Conformes':x.ok,'Taux conformité (%)':percent(x.ok,x.total)})));
    addSheet('Par ouvrage',ouvrageRows.map(x=>({'Type ouvrage':x.name,'Affaires':x.total})));
    addSheet('Par statut',statusRows.map(x=>({'Statut':x.name,'Affaires':x.total,'Part (%)':percent(x.total,total)})));
    XLSX.writeFile(wb,`SECAB_reporting_${from||'debut'}_${to||'fin'}.xlsx`,{compression:true});
  };
  const exportWord=async()=>{
    const cell=(text,bold=false)=>new TableCell({children:[new Paragraph({children:[new TextRun({text:String(text??'—'),bold})]})]});
    const table=(headers,rows)=>new Table({width:{size:100,type:WidthType.PERCENTAGE},rows:[new TableRow({children:headers.map(h=>cell(h,true))}),...rows.map(row=>new TableRow({children:row.map(v=>cell(v))}))]});
    const children=[
      new Paragraph({text:'SECAB COUPLAGE EXPERT',heading:HeadingLevel.TITLE,alignment:AlignmentType.CENTER}),
      new Paragraph({text:'Reporting client — Contrôles et améliorations des mises à la terre',heading:HeadingLevel.HEADING_1,alignment:AlignmentType.CENTER}),
      new Paragraph({text:`Période : ${from||'Début'} au ${to||'Aujourd’hui'} · Édité le ${new Date().toLocaleString('fr-FR')}`,alignment:AlignmentType.CENTER}),
      new Paragraph({text:'Synthèse exécutive',heading:HeadingLevel.HEADING_1}),
      new Paragraph(`Sur la période, ${total} affaire(s) ont été analysée(s) dans ${communes.length} commune(s). Le taux de conformité est de ${percent(ok,total)} %. ${ko} affaire(s) sont non conformes ou à vérifier, ${withWorks} comportent une solution de travaux et ${noWorks} ne nécessitent aucune intervention.`),
      table(['Indicateur','Valeur'],[['Affaires',total],['Conformes',ok],['Non conformes',ko],['Taux de conformité',`${percent(ok,total)} %`],['Travaux proposés',withWorks],['Contrôles finaux',finalControlled],['Photos archivées',photos],['Alertes distance < 8 m',distanceWarnings],['Synchronisées',synced],['En attente / conflits',pending]]),
      new Paragraph({text:'Répartition par commune',heading:HeadingLevel.HEADING_1}),
      table(['Commune','Affaires','Conformes','Non conformes','Avec travaux'],communes.map(x=>[x.name,x.total,x.ok,x.ko,x.works])),
      new Paragraph({text:'Production par technicien',heading:HeadingLevel.HEADING_1}),
      table(['Technicien','Affaires','Conformes','Taux'],techRows.map(x=>[x.name,x.total,x.ok,`${percent(x.ok,x.total)} %`])),
      new Paragraph({children:[new PageBreak()]}),
      new Paragraph({text:'Détail des affaires',heading:HeadingLevel.HEADING_1}),
      table(['Date','GDO','N° poste','Commune','Nature','Ouvrage','Technicien','Résultat'],[...filtered].map(r=>{const c=compute(r);return [recordDateValue(r)?.toLocaleDateString('fr-FR')||'—',r.codeGdo||'—',r.numeroPoste||'—',r.commune||'—',r.affaire||'—',r.typeOuvrage||'—',r.technicien||'—',(computeFinal(r).ok||c.ok)?'Conforme':'Non conforme']}))
    ];
    const doc=new Document({sections:[{properties:{},children}]});
    const blob=await Packer.toBlob(doc); const url=URL.createObjectURL(blob); const a=document.createElement('a');a.href=url;a.download=`SECAB_reporting_${from||'debut'}_${to||'fin'}.docx`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  const openRows=communeName=>{setCommune(communeName);setSelectedCommune(communeName);jumpToDetails()};
  const kpi=(label,value,sub,cls='',action='all')=><button type="button" className={`reportKpi ${cls} ${focus===action?'selectedMetric':''}`} onClick={()=>selectFocus(action)}><span>{label}</span><b>{value}</b><em>{sub}</em><small>Voir les affaires →</small></button>;
  return <section className="reportingModule reportingPrintArea">
    <div className="reportingHero"><div><small>REPORTING CLIENT · SECAB COUPLAGE EXPERT</small><h2>Tableau de bord des contrôles et améliorations de prises de terre</h2><p>Données vivantes issues du registre bureau et des synchronisations terrain.</p></div><div className="reportingPeriod"><b>Période analysée</b><span>{from||'Début'} → {to||'Aujourd’hui'}</span><em>Édité le {new Date().toLocaleString('fr-FR')}</em></div></div>
    <div className="reportFilters noPrint"><label>Du<input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label><label>Au<input type="date" value={to} onChange={e=>setTo(e.target.value)}/></label><Select label="Commune" value={commune} onChange={v=>{setCommune(v);setSelectedCommune(v==='Toutes'?'':v)}} options={['Toutes',...COMMUNES]}/><Select label="Technicien" value={technicien} onChange={setTechnicien} options={['Tous',...technicians]}/><Select label="Nature" value={nature} onChange={setNature} options={['Toutes','Mesure','Amélioration','Mesure et amélioration']}/><Select label="Statut" value={status} onChange={setStatus} options={['Tous',...STATUSES]}/><Select label="Ouvrage" value={ouvrage} onChange={setOuvrage} options={['Tous',...ouvrages]}/><button className="secondaryAction" onClick={reset}>Réinitialiser</button></div>
    <div className="reportActions noPrint"><button onClick={()=>window.print()}>🖨 Imprimer / PDF</button><button onClick={exportCsv}>⬇ CSV détaillé</button><button onClick={exportExcel}>📊 Export Excel</button><button onClick={exportWord}>📝 Export Word</button><button className="secondaryAction" onClick={()=>setTab('registre')}>Ouvrir le registre</button></div>
    <div className="reportKpiGrid">{kpi('Affaires analysées',total,`${communes.length} commune(s)`,'','all')}{kpi('Conformes',ok,`${percent(ok,total)} %`,'good','conformes')}{kpi('Non conformes',ko,`${percent(ko,total)} %`,'bad','nonConformes')}{kpi('Travaux proposés',withWorks,`${percent(withWorks,total)} % des affaires`,'','travaux')}{kpi('Aucun travaux',noWorks,`${percent(noWorks,total)} %`,'good','sansTravaux')}{kpi('Contrôles finaux',finalControlled,`${percent(finalControlled,total)} % réalisés`,'','controleFinal')}{kpi('Affaires synchronisées',synced,`${pending} en attente / conflit`,'','synced')}{kpi('Photos archivées',photos,`${total?Math.round(photos/total):0} par affaire en moyenne`,'','photos')}</div>
    <div className="reportingLayout">
      <article className="reportPanel mapPanel"><div className="panelTitle"><div><h3>Répartition géographique — La Réunion</h3><p>Cliquez sur une commune pour afficher ses affaires.</p></div><span>{total} affaire(s)</span></div><div className="reunionMap choroplethMap"><svg viewBox="0 0 790 735" role="img" aria-label="Carte graduée des affaires par commune à La Réunion">{COMMUNES.map(name=>{const pos=COMMUNE_MAP_POSITIONS[name],row=communes.find(x=>x.name===name),d=COMMUNE_MAP_PATHS[name];if(!pos||!d)return null;const fill=row?choroplethColor(row.total,minCommuneCount,maxCommuneCount):'#eef2f6',x=pos[0]*7.9,y=pos[1]*7.35;return <g key={name} className={`communeShape ${selectedCommune===name?'selected':''} ${row?'hasData':'empty'}`} onClick={()=>row&&openRows(name)}><title>{row?`${name} : ${row.total} affaire(s), ${row.ko} non conforme(s)`: `${name} : aucune affaire sur la période`}</title><path d={d} fill={fill}/><text className="mapCityLabel" x={x} y={y-7} textAnchor="middle">{name}</text>{row&&<><circle className="mapCountCircle" cx={x} cy={y+10} r="13"/><text className="mapCountLabel" x={x} y={y+15} textAnchor="middle">{row.total}</text></>}</g>})}</svg><div className="mapScaleLegend"><span>Nombre d’affaires</span><div className="mapGradient"></div><b>{minCommuneCount||0}</b><b>{maxCommuneCount||0}</b><em>Vert clair = minimum · Rouge foncé = maximum</em></div></div>{selected&&<button className="communeFocus communeFocusButton" onClick={jumpToDetails}><h4>{selected.name}</h4><div><b>{selected.total}</b><span>affaires</span></div><div><b>{selected.ok}</b><span>conformes</span></div><div><b>{selected.ko}</b><span>non conformes</span></div><div><b>{selected.works}</b><span>avec travaux</span></div></button>}</article>
      <article className="reportPanel"><div className="panelTitle"><div><h3>Performance par commune</h3><p>Volumes et conformité. Cliquez sur une ligne.</p></div></div><div className="barList">{communes.slice(0,12).map(x=><button key={x.name} className="barRow" onClick={()=>openRows(x.name)}><span>{x.name}</span><div><i style={{width:`${percent(x.total,Math.max(...communes.map(c=>c.total),1))}%`}}></i></div><b>{x.total}</b><em>{x.ko} NC</em></button>)}</div></article>
    </div>
    <div className="reportingThree">
      <article className="reportPanel"><h3>Répartition par statut</h3><div className="donutLegend">{statusRows.map(x=><button type="button" key={x.name} className="metricLine" onClick={()=>{setStatus(x.name);jumpToDetails()}}><span>{x.name}</span><b>{x.total}</b><em>{percent(x.total,total)} %</em></button>)}</div></article>
      <article className="reportPanel"><h3>Nature des interventions</h3><div className="barList compact">{natureRows.map(x=><button type="button" className="barRow" key={x.name} onClick={()=>{setNature(x.name);jumpToDetails()}}><span>{x.name}</span><div><i style={{width:`${percent(x.total,total)}%`}}></i></div><b>{x.total}</b><em>{percent(x.total,total)} %</em></button>)}</div><div className="reportMiniStats"><button type="button" onClick={()=>selectFocus('distance')}>⚠ Distances &lt; 8 m <b>{distanceWarnings}</b></button><button type="button" onClick={()=>selectFocus('locked')}>🔒 Verrouillées <b>{locked}</b></button><button type="button" onClick={()=>selectFocus('pending')}>☁ À synchroniser / conflits <b>{pending}</b></button></div></article>
      <article className="reportPanel"><h3>Production par technicien</h3><div className="rankList">{techRows.slice(0,10).map((x,i)=><button type="button" key={x.name} onClick={()=>{setTechnicien(x.name);jumpToDetails()}}><b>#{i+1}</b><span>{x.name}</span><em>{x.total} affaires · {percent(x.ok,x.total)} % conformes</em></button>)}</div></article>
    </div>
    <div className="reportingLayout lower">
      <article className="reportPanel"><h3>Principaux types d’ouvrages</h3><div className="barList">{ouvrageRows.map(x=><button type="button" className="barRow" key={x.name} onClick={()=>{setOuvrage(x.name);jumpToDetails()}}><span>{x.name}</span><div><i style={{width:`${percent(x.total,Math.max(...ouvrageRows.map(o=>o.total),1))}%`}}></i></div><b>{x.total}</b><em>Voir</em></button>)}</div></article>
      <article className="reportPanel reportingConclusions"><h3>Synthèse client automatique</h3><p><button className="inlineMetric" onClick={()=>selectFocus('all')}><b>{total}</b> affaire(s)</button> ont été analysée(s) sur la période sélectionnée, réparties sur <b>{communes.length}</b> commune(s).</p><p>Le taux de conformité s’établit à <button className="inlineMetric" onClick={()=>selectFocus('conformes')}><b>{percent(ok,total)} %</b></button>. <button className="inlineMetric" onClick={()=>selectFocus('nonConformes')}><b>{ko}</b> affaire(s)</button> nécessitent une vérification ou une amélioration.</p><p><button className="inlineMetric" onClick={()=>selectFocus('travaux')}><b>{withWorks}</b> affaire(s)</button> comportent une solution de travaux et <button className="inlineMetric" onClick={()=>selectFocus('sansTravaux')}><b>{noWorks}</b></button> ont été conservées sans intervention.</p><p><button className="inlineMetric" onClick={()=>selectFocus('controleFinal')}><b>{finalControlled}</b> contrôle(s) final(aux)</button> ont été renseigné(s). <button className="inlineMetric" onClick={()=>selectFocus('distance')}><b>{distanceWarnings}</b> affaire(s)</button> présentent une alerte de distance inférieure à 8 m.</p><p>État de transmission : <button className="inlineMetric" onClick={()=>selectFocus('synced')}><b>{synced}</b> synchronisée(s)</button>, <button className="inlineMetric" onClick={()=>selectFocus('pending')}><b>{pending}</b> en attente ou en conflit</button>.</p></article>
    </div>
    <article ref={detailRef} className="reportPanel reportingTable" id="reporting-details"><div className="panelTitle"><div><h3>Détail des affaires</h3><p>{filtered.length} ligne(s) correspondant aux filtres actifs. Cliquez sur une affaire pour ouvrir son rapport.</p></div><button className="secondaryAction noPrint" onClick={reset}>Afficher toutes les affaires</button></div><div className="tableScroll"><table><thead><tr><th>Date</th><th>GDO</th><th>N° poste</th><th>Commune</th><th>Nature</th><th>Ouvrage</th><th>Technicien</th><th>Résultat</th><th>Statut</th></tr></thead><tbody>{[...filtered].sort((a,b)=>(recordDateValue(b)?.getTime()||0)-(recordDateValue(a)?.getTime()||0)).map(r=><tr key={r.id} onClick={()=>{setCurrent(r.id);setTab('rapport')}}><td>{recordDateValue(r)?.toLocaleDateString('fr-FR')||'—'}</td><td>{r.codeGdo||'—'}</td><td>{r.numeroPoste||'—'}</td><td>{r.commune||'—'}</td><td>{r.affaire||'—'}</td><td>{r.typeOuvrage||'—'}</td><td>{r.technicien||'—'}</td><td className={(computeFinal(r).ok||compute(r).ok)?'okText':'koText'}>{(computeFinal(r).ok||compute(r).ok)?'Conforme':'Non conforme'}</td><td>{r.statut||'—'}</td></tr>)}</tbody></table></div></article>
  </section>
}

function Field({label,value,onChange,type='text',disabled=false}){return <label>{label}<input type={type} value={value||''} disabled={disabled} onChange={e=>onChange(e.target.value)}/></label>}
function Select({label,value,onChange,options}){return <label>{label}<select value={value||''} onChange={e=>onChange(e.target.value)}>{options.map(o=><option key={o.value||o} value={o.value||o}>{o.label||o}</option>)}</select></label>}

function Identification({m,update,next}){ const setConfig=v=>update({terreConfig:v,rng:v==='interconnectee'?m.rng:'',rni:v==='separee'?m.rni:'',rmn:v==='separee'?m.rmn:'',rcDirect:v==='separee'?m.rcDirect:''}); const ready=Boolean(m.affaire&&m.codeGdo&&m.commune&&m.typeOuvrage&&m.technicien); return <section className="card guidedCard"><div className="stepTitle"><span>1</span><div><h2>Identification de l’affaire</h2><p>Le type d’affaire décrit l’intervention ; le code GDO identifie le chantier réalisé.</p></div></div><div className="form"><Select label="Affaire / nature de l’intervention" value={m.affaire} onChange={v=>update({affaire:v})} options={['Mesure','Amélioration','Mesure et amélioration']}/><Field label="Code GDO / référence chantier" value={m.codeGdo} onChange={v=>update({codeGdo:v})}/><Field label="Numéro de poste / repère ouvrage" value={m.numeroPoste} onChange={v=>update({numeroPoste:v})}/><Select label="Commune" value={m.commune} onChange={v=>update({commune:v})} options={COMMUNES}/><Select label="Type d’ouvrage" value={m.typeOuvrage} onChange={v=>update({typeOuvrage:v})} options={OUVRAGES}/><Select label="Régime" value={m.regime} onChange={v=>update({regime:v})} options={['150 A','300 A','1000 A','NC']}/><Field label="Technicien" value={m.technicien} onChange={v=>update({technicien:v})}/><Field label="Appareil de mesure" value={m.appareil} onChange={v=>update({appareil:v})}/><label className="testToggle"><input type="checkbox" checked={Boolean(m.isTest)} onChange={e=>update({isTest:e.target.checked})}/><span><b>Affaire de test</b><small>Exclue du reporting et supprimable en lot depuis Administration.</small></span></label></div><h3>Configuration des prises de terre</h3><div className="choice"><button className={m.terreConfig==='interconnectee'?'selected':''} onClick={()=>setConfig('interconnectee')}>Interconnectées</button><button className={m.terreConfig==='separee'?'selected':''} onClick={()=>setConfig('separee')}>Séparées</button></div><p className="hint">Le choix détermine automatiquement les champs de mesure demandés.</p><div className="workflowActions"><span className={ready?'readyText':'warningText'}>{ready?'✓ Identification complète':IS_DESKTOP?'Informations incomplètes — navigation autorisée au bureau':'Compléter nature, code GDO, commune, ouvrage et technicien'}</span><button disabled={!ready && !IS_DESKTOP} onClick={next}>{IS_DESKTOP?'Ouvrir Terrain / GPS (facultatif) →':'Continuer vers Terrain / GPS →'}</button></div></section> }

function PhotoField({m,update,photoKey}){ const meta=MEASURE_META[photoKey], p=m.measurePhotos?.[photoKey]; async function take(e){const f=e.target.files?.[0];if(!f)return;const data=await new Promise(res=>{const r=new FileReader();r.onload=()=>res(r.result);r.readAsDataURL(f)});update({measurePhotos:{...m.measurePhotos,[photoKey]:{name:f.name,type:f.type,size:f.size,lastModified:f.lastModified,data,label:meta.label}}});e.target.value=''} return <div className="measurePhoto"><div><b>{meta.label}</b><span>{p?'Photo originale jointe':'Photo obligatoire'}</span></div>{p&&<img src={p.data}/>}<label className="photoBtn">📷 Prendre la photo<input type="file" accept="image/*" capture="environment" onChange={take}/></label><label className="photoBtn secondary">🖼 Galerie<input type="file" accept="image/*" onChange={take}/></label>{p&&<><button onClick={()=>download(p.name||`${photoKey}.jpg`,p.data)}>Télécharger l’original</button><button className="danger" onClick={()=>update({measurePhotos:{...m.measurePhotos,[photoKey]:null}})}>Retirer</button></>}</div> }

function Measures({m,update,next,back}){ const c=compute(m), req=requiredPhotoKeys(m); const complete=req.every(k=>m.measurePhotos?.[k]); return <section><div className="card guidedCard"><div className="stepTitle"><span>3</span><div><h2>Mesures et photos obligatoires</h2><p>Chaque valeur mesurée doit être accompagnée de sa photo originale.</p></div></div><div className="measureColumns"><div><Field label="RM masses (Ω)" value={m.rm} onChange={v=>update({rm:v})}/><PhotoField m={m} update={update} photoKey="rm"/>{m.terreConfig==='interconnectee'?<><Field label="RNg neutre global (Ω)" value={m.rng} onChange={v=>update({rng:v})}/><PhotoField m={m} update={update} photoKey="rng"/></>:<><div className="choice small"><button className={m.mode==='edf'?'selected':''} onClick={()=>update({mode:'edf',rcDirect:''})}>Calcul EDF complet</button><button className={m.mode==='direct'?'selected':''} onClick={()=>update({mode:'direct',rni:'',rmn:''})}>Rc direct TERCA</button></div>{m.mode==='edf'?<><Field label="RNi neutre individuel (Ω)" value={m.rni} onChange={v=>update({rni:v})}/><PhotoField m={m} update={update} photoKey="rni"/><Field label="RMN mesuré (Ω)" value={m.rmn} onChange={v=>update({rmn:v})}/><PhotoField m={m} update={update} photoKey="rmn"/></>:<><Field label="Rc direct TERCA (Ω)" value={m.rcDirect} onChange={v=>update({rcDirect:v})}/><PhotoField m={m} update={update} photoKey="rc"/></>}</>}</div><div><Field label="Résistivité du sol ρ (Ω.m)" value={m.resistivite} onChange={v=>update({resistivite:v})}/><Field label="Distance entre terres (m)" value={m.distance} onChange={v=>update({distance:v})}/>{distanceAlert(m)&&<div className="status ko distanceWarning">⚠ {distanceAlert(m)}</div>}<div className={c.ok?'status ok':'status ko'}>{c.ok?'CONFORME':'À TRAITER'}</div><p><b>{c.mode==='interconnectee'?'RNg':'Rc'} :</b> {fmt(c.mode==='interconnectee'?c.rng:c.rc,3)} Ω</p>{c.mode==='separee'&&<p><b>c = Rc / RM :</b> {fmt(c.c,4)}</p>}<p>{c.diagnostic}</p><div className="alerts"><b>Contrôle des photos :</b>{req.map(k=><p key={k}>{m.measurePhotos?.[k]?'✅':'❌'} {MEASURE_META[k].label}</p>)}</div></div></div><div className="workflowActions"><button className="secondaryAction" onClick={back}>← Retour Terrain</button><span className={complete?'readyText':'warningText'}>{complete?'✓ Photos obligatoires complètes':IS_DESKTOP?'Photos manquantes — contrôle bureau à compléter':'Photos obligatoires manquantes'}</span><button disabled={!complete && !IS_DESKTOP} onClick={next}>{IS_DESKTOP&&!complete?'Continuer malgré les pièces manquantes →':'Analyser les mesures →'}</button></div></div></section> }

function ReferenceDiagram({solutionId,title}){ return <figure className="referenceDiagram"><img src={`./b1323/${solutionId}.png`} alt={`Extrait officiel B13-23 - ${title}`} onError={e=>{e.currentTarget.src='./b1323/page-08-reference.png'}}/><figcaption>Extrait exact, non redessiné, du mémento EDF B13-23 - page 8 « Choix de la forme des prises de terre ».</figcaption><details><summary>Afficher la planche officielle complète</summary><img className="officialFullPlate" src="./b1323/page-08-reference.png" alt="Planche officielle B13-23 page 8"/></details><details><summary>Afficher les détails officiels de mise en œuvre</summary><img className="officialFullPlate" src="./b1323/details-mise-en-oeuvre.png" alt="Détails officiels de mise en œuvre B13-23"/></details></figure> }
function Solutions({m,update,next,nextNoWork,back}){
  const c=compute(m);
  const sols=estimateSolutions(m);
  const chosen=sols.find(s=>s.id===m.solutionRetenue);
  const noWork=m.solutionRetenue==='none';
  const toggleNoWork=()=>{
    if(noWork){
      update({solutionRetenue:'',reprise:'',materielReprise:''});
      return;
    }
    update({solutionRetenue:'none',reprise:'Aucun travaux nécessaires',materielReprise:'Aucun',diagnosticTerrain:c.diagnostic});
  };
  return <section className="solutionsPage">
    <div className="card diagnosticHeaderCard">
      <h2>Diagnostic et solutions d’amélioration</h2>
      <div className={`status ${c.ok?'ok':'ko'}`}>{c.diagnostic}</div>
      {c.mode==='separee'&&<div className="couplingAdvice"><h3>Comment améliorer le coefficient de couplage</h3><p>{couplingAdvice(m)}</p></div>}
      {distanceAlert(m)&&<div className="status ko">⚠ {distanceAlert(m)}</div>}
      <div className="noWorkChoice">
        <h3>Aucun travaux nécessaires</h3>
        <p>Décision manuelle activable ou désactivable. Lorsqu’elle est retenue, le technicien passe directement au contrôle final.</p>
        <button type="button" className={noWork?'selected toggleDecision':''} onClick={toggleNoWork}>{noWork?'✓ Aucun travaux nécessaires — cliquer pour désactiver':'Aucun travaux nécessaires'}</button>
      </div>
      {!c.ok&&<p className="hint">Les solutions sont classées du moins de travaux au plus important. Les valeurs après travaux sont des estimations à confirmer par une nouvelle mesure.</p>}
    </div>
    {!noWork&&<>
      <div className="solutionGrid">
        {sols.map((s,i)=><article className={`solution ${m.solutionRetenue===s.id?'chosen':''}`} key={s.id}>
          <div className="solutionHead"><span>#{i+1} · Niveau travaux {s.work}/8</span><b>{s.title}</b></div>
          <ReferenceDiagram solutionId={s.id} title={s.title}/>
          <p><b>Emprise :</b> {s.footprint}</p>
          <p><b>Matériel :</b> {s.material}</p>
          <ol>{s.steps.map(x=><li key={x}>{x}</li>)}</ol>
          <div className="values"><span>Initiale <b>{fmt(c.initial)} Ω</b></span><span>Électrode théorique <b>{fmt(s.electrode)} Ω</b></span><span>Après travaux estimée <b>{fmt(s.after)} Ω</b></span><span>Gain estimé <b>{fmt(s.gain)} Ω</b></span></div>
          <button type="button" onClick={()=>update({solutionRetenue:s.id,reprise:s.steps.join(' · '),materielReprise:s.material})}>{m.solutionRetenue===s.id?'Solution retenue':'Choisir cette solution'}</button>
        </article>)}
      </div>
      {chosen&&<div className="card chosenSolutionCard"><h2>Solution retenue</h2><h3>{chosen.title}</h3><textarea value={m.diagnosticTerrain||''} onChange={e=>update({diagnosticTerrain:e.target.value})} placeholder="Diagnostic détaillé et justification du choix"/><textarea value={m.reprise||''} onChange={e=>update({reprise:e.target.value})} placeholder="Travaux à réaliser"/></div>}
      <PlanAction m={m} update={update} field="surfaceWorks" title="Plan d’action prévisionnel et quantités de réfection avant travaux"/>
    </>}
    <div className="workflowActions"><button className="secondaryAction" onClick={back}>← Retour Mesures</button><span className={(chosen||noWork)?'readyText':'warningText'}>{noWork?'✓ Aucun travaux nécessaires retenu':chosen?'✓ Solution retenue':IS_DESKTOP?'Aucune décision — navigation autorisée':'Choisir une solution ou aucun travaux nécessaires'}</span><button disabled={!chosen&&!noWork&&!IS_DESKTOP} onClick={noWork?nextNoWork:next}>{noWork?'Passer directement au contrôle final →':'Continuer vers Implantation →'}</button></div>
  </section>
}

function WorkPhoto({title,required,value,onChange}){async function take(e){const f=e.target.files?.[0];if(!f)return;onChange(await fileToData(f));e.target.value=''}return <div className={`workPhoto ${required&&!value?'missingPhoto':''}`}><div><b>{title}</b><span>{required?'Photo obligatoire':'Photo facultative'}</span></div>{value&&<img src={value.data}/>}<label className="photoBtn">📷 Appareil photo<input type="file" accept="image/*" capture="environment" onChange={take}/></label><label className="photoBtn secondary">🖼 Galerie<input type="file" accept="image/*" onChange={take}/></label>{value&&<><button onClick={()=>download(value.name||'photo.jpg',value.data)}>Original</button><button className="danger" onClick={()=>onChange(null)}>Retirer</button></>}</div>}
const WORK_TYPES=[['beton','Béton'],['enrobe','Enrobé'],['bitume','Bitume'],['terre','Terre / terrain naturel'],['dallage','Dallage'],['paves','Pavés']];
function workVolume(x){const l=num(x?.l),w=num(x?.w),d=num(x?.d);return [l,w,d].every(Number.isFinite)?l*w*d:0}
function PlanAction({m,update,field='surfaceWorks',title='Plan d’action et quantités de réfection'}){const works=m[field]||{};const change=(key,sub,val)=>update({[field]:{...works,[key]:{...(works[key]||{}),[sub]:val}}});return <div className="card planAction"><h2>🚧 {title}</h2><p className="hint">Ces quantités sont indépendantes des quantités finales. Renseigner longueur, largeur et profondeur/épaisseur prévues ou réellement exécutées selon l’étape.</p><div className="workGrid">{WORK_TYPES.map(([key,label])=>{const x=works[key]||{};return <article key={key} className={key==='terre'?'earthWork':''}><h3>{label}</h3><div className="miniForm"><Field label="Longueur (m)" value={x.l} onChange={v=>change(key,'l',v)}/><Field label="Largeur (m)" value={x.w} onChange={v=>change(key,'w',v)}/><Field label="Profondeur / épaisseur (m)" value={x.d} onChange={v=>change(key,'d',v)}/></div><b>Quantité calculée : {fmt(workVolume(x),3)} m³</b></article>})}</div></div>}
function wordHtml(m){const c=compute(m), sol=estimateSolutions(m).find(s=>s.id===m.solutionRetenue), works=WORK_TYPES.map(([k,l])=>({label:l,v:workVolume(m.surfaceWorks?.[k])})).filter(x=>x.v>0), finalWorks=WORK_TYPES.map(([k,l])=>({label:l,v:workVolume(m.finalSurfaceWorks?.[k])})).filter(x=>x.v>0);const photos=[...Object.entries(m.measurePhotos||{}).filter(([,p])=>p).map(([k,p])=>({...p,caption:MEASURE_META[k]?.label||k})),...(m.photos||[]),...(m.afterWorkPhoto?[{...m.afterWorkPhoto,caption:'Photo après travaux'}]:[]),...(m.reinstatementPhoto?[{...m.reinstatementPhoto,caption:'Photo de la réfection terminée'}]:[])];return `<!doctype html><html><head><meta charset="utf-8"><style>@page{size:A4;margin:18mm}body{font-family:Arial;color:#10213a}h1,h2{color:#12315f}table{border-collapse:collapse;width:100%;margin:12px 0}td,th{border:1px solid #aab8cc;padding:7px}.photo{page-break-inside:avoid;margin:18px 0}.photo img{max-width:100%;max-height:520px}.watermark{position:fixed;top:35%;left:12%;width:76%;opacity:.15;z-index:-1}</style></head><body><img class="watermark" src="./secab-logo.jpg"><h1>Rapport de contrôle des prises de terre</h1><p><b>SECAB — Référentiel EDF B13-23</b></p><h2>Identification</h2><table><tr><td>Affaire</td><td>${xmlEsc(m.affaire)}</td></tr><tr><td>Code GDO</td><td>${xmlEsc(m.codeGdo)}</td></tr><tr><td>Commune</td><td>${xmlEsc(m.commune)}</td></tr><tr><td>Type d’ouvrage</td><td>${xmlEsc(m.typeOuvrage)}</td></tr><tr><td>Technicien</td><td>${xmlEsc(m.technicien)}</td></tr><tr><td>Date intervention</td><td>${xmlEsc(m.date)}</td></tr><tr><td>Rapport généré</td><td>${new Date().toLocaleString('fr-FR')}</td></tr>${m.arcgisData?.nearest?`<tr><td>Donnée EDF SEI / ArcGIS</td><td>${xmlEsc(arcgisFeatureSummary(m.arcgisData.nearest).numeroPoste||arcgisFeatureSummary(m.arcgisData.nearest).nom||'Objet réseau détecté')} · ${xmlEsc(m.arcgisData.nearest.properties?.__secabLayer||'')} · ${xmlEsc(m.arcgisData.nearest.properties?.__secabDistanceM||'—')} m</td></tr>`:''}</table><h2>Mesures et conclusion</h2><table><tr><td>RM</td><td>${xmlEsc(m.rm||'—')} Ω</td></tr>${m.terreConfig==='interconnectee'?`<tr><td>RNg</td><td>${xmlEsc(m.rng||'—')} Ω</td></tr>`:`<tr><td>RNi</td><td>${xmlEsc(m.rni||'—')} Ω</td></tr><tr><td>RMN</td><td>${xmlEsc(m.rmn||'—')} Ω</td></tr><tr><td>Rc</td><td>${fmt(c.rc,3)} Ω</td></tr><tr><td>c</td><td>${fmt(c.c,4)}</td></tr>`}<tr><td>Conclusion</td><td><b>${c.ok?'CONFORME':'NON CONFORME'}</b></td></tr></table>${distanceAlert(m)?`<p><b>ALERTE :</b> ${xmlEsc(distanceAlert(m))}</p>`:''}${c.mode==='separee'?`<p><b>Amélioration du coefficient :</b> ${xmlEsc(couplingAdvice(m))}</p>`:''}<h2>Décision / solution</h2><p>${m.solutionRetenue==='none'?'Aucune intervention — installation existante conservée':xmlEsc(sol?.title||'Non renseignée')}</p>${works.length?`<h2>Quantités prévisionnelles avant travaux</h2><table><tr><th>Matériau</th><th>Quantité</th></tr>${works.map(x=>`<tr><td>${x.label}</td><td>${fmt(x.v,3)} m³</td></tr>`).join('')}</table>`:''}${finalWorks.length?`<h2>Quantités réellement réalisées après travaux</h2><table><tr><th>Matériau</th><th>Quantité</th></tr>${finalWorks.map(x=>`<tr><td>${x.label}</td><td>${fmt(x.v,3)} m³</td></tr>`).join('')}</table>`:''}<h2>Photos</h2>${photos.map(p=>`<div class="photo"><h3>${xmlEsc(p.caption||p.label||p.name)}</h3><img src="${p.data}"></div>`).join('')}</body></html>`}
function buildWordReport(m){const html=wordHtml(m);download(`${safe(m.rapport||m.affaire||m.uuid)}_Rapport_SECAB.doc`,html,'application/msword;charset=utf-8')}


function FinalControl({m,update,next,back}){
  const fm=m.finalMeasurements||{}, final=computeFinal(m), initial=compute(m), required=m.terreConfig==='interconnectee'?['rm','rng']:(m.mode==='direct'?['rm','rc']:['rm','rni','rmn']);
  const set=(k,v)=>update({finalMeasurements:{...fm,[k]:v}});
  const photoSet=(k,v)=>update({finalMeasurePhotos:{...(m.finalMeasurePhotos||{}),[k]:v}});
  const complete=required.every(k=>Number.isFinite(num(k==='rc'?fm.rcDirect:fm[k]))) && Boolean(m.afterWorkPhoto);
  const validateTech=()=>update({statut:'À contrôler',validation:{...(m.validation||{}),technicianAt:new Date().toISOString()},audit:[...(m.audit||[]),auditEntry('Contrôle final renseigné',`Conclusion ${final.ok?'conforme':'non conforme'}`)]});
  return <section className="card guidedCard"><div className="stepTitle"><span>6</span><div><h2>Contrôle final après travaux</h2><p>Comparer les valeurs initiales et finales, documenter les travaux et préparer la validation bureau.</p></div></div>
    <div className="comparisonBanner"><div><span>Avant travaux</span><b>{initial.ok?'Conforme':'Non conforme'}</b><small>{initial.mode==='separee'?`c ${fmt(initial.c,4)}`:`RNg ${fmt(initial.rng,2)} Ω`}</small></div><div className="arrowCompare">→</div><div className={final.ok?'finalOk':'finalKo'}><span>Après travaux</span><b>{final.ok?'Conforme':'À reprendre'}</b><small>{final.mode==='separee'?`c ${fmt(final.c,4)}`:`RNg ${fmt(final.rng,2)} Ω`}</small></div></div>
    <div className="measureColumns"><div><h3>Mesures finales</h3><div className="form"><Field label="RM final (Ω)" value={fm.rm} onChange={v=>set('rm',v)}/>{m.terreConfig==='interconnectee'?<Field label="RNg final (Ω)" value={fm.rng} onChange={v=>set('rng',v)}/>:m.mode==='direct'?<Field label="Rc final direct TERCA (Ω)" value={fm.rcDirect} onChange={v=>set('rcDirect',v)}/>:<><Field label="RNi final (Ω)" value={fm.rni} onChange={v=>set('rni',v)}/><Field label="RMN final (Ω)" value={fm.rmn} onChange={v=>set('rmn',v)}/></>}<Field label="Résistivité finale / contrôle (Ω.m)" value={fm.resistivite} onChange={v=>set('resistivite',v)}/></div><div className={`status ${final.ok?'ok':'ko'}`}>{final.diagnostic}</div></div>
    <div><h3>Photos du contrôle final</h3>{required.map(k=><FinalPhoto key={k} m={m} photoKey={k} value={m.finalMeasurePhotos?.[k]} onChange={v=>photoSet(k,v)}/>)}</div></div>
    <PlanAction m={m} update={update} field="finalSurfaceWorks" title="Quantités réellement réalisées après travaux"/><div className="afterPhotos"><WorkPhoto title="Photo après travaux" required value={m.afterWorkPhoto} onChange={v=>update({afterWorkPhoto:v})}/><WorkPhoto title="Photo de la réfection définitive" required={false} value={m.reinstatementPhoto} onChange={v=>update({reinstatementPhoto:v})}/></div>
    <div className="validationStrip"><Select label="Statut de l’affaire" value={m.statut} onChange={v=>update({statut:v,audit:[...(m.audit||[]),auditEntry('Changement de statut',v)]})} options={STATUSES}/><div><b>Visa technicien</b><p>{m.validation?.technicianAt?new Date(m.validation.technicianAt).toLocaleString('fr-FR'):'Non validé'}</p><button onClick={validateTech}>Valider le contrôle terrain</button></div></div>
    <div className="workflowActions"><button className="secondaryAction" onClick={back}>← Retour Implantation</button><span className={complete?'readyText':'warningText'}>{complete?'✓ Contrôle final complet':IS_DESKTOP?'Données finales incomplètes — navigation autorisée au bureau':'Mesures finales et photo après travaux requises'}</span><button disabled={!complete&&!IS_DESKTOP} onClick={next}>Ouvrir le rapport final →</button></div>
  </section>
}
function FinalPhoto({m,photoKey,value,onChange}){const label=`${MEASURE_META[photoKey]?.label||photoKey} — après travaux`;async function take(e){const f=e.target.files?.[0];if(!f)return;onChange({...await fileToData(f),label});e.target.value=''}return <div className={`measurePhoto ${!value?'missingPhoto':''}`}><div><b>{label}</b><span>{value?'Photo finale jointe':'Photo finale recommandée'}</span></div>{value&&<img src={value.data}/>}<label className="photoBtn">📷 Appareil photo<input type="file" accept="image/*" capture="environment" onChange={take}/></label><label className="photoBtn secondary">🖼 Galerie<input type="file" accept="image/*" onChange={take}/></label>{value&&<button className="danger" onClick={()=>onChange(null)}>Retirer</button>}</div>}

function gpsBufferPolygon(lng,lat,radiusM=50,steps=32){
  const ring=[];
  const latRad=lat*Math.PI/180;
  for(let i=0;i<=steps;i++){
    const a=2*Math.PI*i/steps;
    const dx=Math.cos(a)*radiusM, dy=Math.sin(a)*radiusM;
    ring.push([lng+dx/(EARTH_M*Math.cos(latRad))*180/Math.PI,lat+dy/EARTH_M*180/Math.PI]);
  }
  return {type:'Polygon',coordinates:[ring]};
}
function cadastreCommuneName(fc){
  const p=fc?.features?.[0]?.properties||{};
  return p.nom_com||p.nom_commune||p.commune||p.libcom||p.libelle_commune||'';
}
async function fetchGeoJson(url){const r=await fetch(url,{headers:{accept:'application/json'}});if(!r.ok)throw new Error(`Service cartographique : erreur ${r.status}`);return r.json();}
async function requestCartography(lng,lat,radiusM=50){
  const geom=gpsBufferPolygon(lng,lat,radiusM);
  if(window.secabDesktop?.fetchCartography){
    const result=await window.secabDesktop.fetchCartography({geom,radiusM,lng,lat});
    if(!result?.ok)throw new Error(result?.error||'Services cartographiques indisponibles');
    return result.data;
  }
  const g=encodeURIComponent(JSON.stringify(geom));
  const endpoints={
    cadastre:`https://apicarto.ign.fr/api/cadastre/parcelle?geom=${g}&source_ign=PCI&_limit=300`,
    documents:`https://apicarto.ign.fr/api/gpu/document?geom=${g}`,
    zones:`https://apicarto.ign.fr/api/gpu/zone-urba?geom=${g}`,
    prescriptionsSurf:`https://apicarto.ign.fr/api/gpu/prescription-surf?geom=${g}`,
    prescriptionsLin:`https://apicarto.ign.fr/api/gpu/prescription-lin?geom=${g}`
  };
  const entries=await Promise.all(Object.entries(endpoints).map(async([k,u])=>{try{return [k,await fetchGeoJson(u)]}catch(e){return [k,{type:'FeatureCollection',features:[],error:e.message}]}}));
  return Object.fromEntries(entries);
}
async function requestCadastre(lng,lat,radiusM=50){return (await requestCartography(lng,lat,radiusM)).cadastre;}


const EDF_ARCGIS_PORTAL='https://edfseicorseore.maps.arcgis.com';
const EDF_ARCGIS_WEBMAP_ID='897f5f20fed7477b881653ac31b98520';
function arcgisItemDataUrl(itemId=EDF_ARCGIS_WEBMAP_ID){return `${EDF_ARCGIS_PORTAL}/sharing/rest/content/items/${encodeURIComponent(itemId)}/data?f=json`;}
function arcgisItemInfoUrl(itemId=EDF_ARCGIS_WEBMAP_ID){return `${EDF_ARCGIS_PORTAL}/sharing/rest/content/items/${encodeURIComponent(itemId)}?f=json`;}
function flattenArcgisLayers(layers=[],parent=''){
  const out=[];
  for(const l of layers||[]){
    const title=[parent,l.title||l.name||'Couche ArcGIS'].filter(Boolean).join(' / ');
    if(l.url)out.push({title,url:l.url,id:l.id,visibility:l.visibility!==false});
    if(Array.isArray(l.layers))out.push(...flattenArcgisLayers(l.layers,title));
  }
  return out;
}
function arcgisServiceLayerUrls(layer){
  const u=String(layer?.url||'').replace(/\/$/,'');
  if(!u)return [];
  if(/\/(FeatureServer|MapServer)\/\d+$/i.test(u))return [{...layer,url:u}];
  return [{...layer,url:u,serviceRoot:true}];
}
function arcgisGeometryPoint(geometry){
  if(!geometry)return null;
  if(geometry.type==='Point')return geometry.coordinates;
  const pts=[];const walk=c=>{if(!Array.isArray(c))return;if(c.length>=2&&Number.isFinite(Number(c[0]))&&Number.isFinite(Number(c[1])))pts.push([Number(c[0]),Number(c[1])]);else c.forEach(walk)};walk(geometry.coordinates);
  if(!pts.length)return null;
  return [pts.reduce((a,p)=>a+p[0],0)/pts.length,pts.reduce((a,p)=>a+p[1],0)/pts.length];
}
function distanceMeters(aLng,aLat,bLng,bLat){const p1=aLat*Math.PI/180,p2=bLat*Math.PI/180,dP=(bLat-aLat)*Math.PI/180,dL=(bLng-aLng)*Math.PI/180;const q=Math.sin(dP/2)**2+Math.cos(p1)*Math.cos(p2)*Math.sin(dL/2)**2;return 2*6371000*Math.atan2(Math.sqrt(q),Math.sqrt(1-q));}
function arcgisFeatureDistance(feature,lng,lat){const p=arcgisGeometryPoint(feature?.geometry);return p?distanceMeters(lng,lat,p[0],p[1]):Infinity;}
function arcgisFirstAttr(attrs,keys){const low={};Object.entries(attrs||{}).forEach(([k,v])=>low[String(k).toLowerCase()]=v);for(const k of keys){const v=low[k.toLowerCase()];if(v!==undefined&&v!==null&&String(v).trim())return String(v).trim()}return ''}
function arcgisFeatureSummary(feature){const a=feature?.properties||{};return {
  numeroPoste:arcgisFirstAttr(a,['numero_poste','num_poste','n_poste','poste','code_poste','id_poste','nom_poste','repere','ouvrage']),
  codeGdo:arcgisFirstAttr(a,['code_gdo','numero_gdo','num_gdo','gdo','affaire']),
  nom:arcgisFirstAttr(a,['nom','name','libelle','designation','ouvrage','poste']),
  commune:arcgisFirstAttr(a,['commune','nom_commune','nom_com','libcom']),
  type:arcgisFirstAttr(a,['type','type_ouvrage','nature','categorie','classe'])
}}
async function fetchArcgisJson(url,opts={}){const r=await fetch(url,{...opts,headers:{accept:'application/json',...(opts.headers||{})}});if(!r.ok)throw new Error(`ArcGIS HTTP ${r.status}`);const j=await r.json();if(j?.error)throw new Error(j.error.message||'Erreur ArcGIS');return j;}
async function requestArcgisNetwork(lng,lat,radiusM=100,itemId=EDF_ARCGIS_WEBMAP_ID){
  if(window.secabDesktop?.fetchArcgis){const result=await window.secabDesktop.fetchArcgis({lng,lat,radiusM,itemId,portal:EDF_ARCGIS_PORTAL});if(!result?.ok)throw new Error(result?.error||'ArcGIS indisponible');return result.data;}
  const info=await fetchArcgisJson(arcgisItemInfoUrl(itemId));
  const webmap=await fetchArcgisJson(arcgisItemDataUrl(itemId));
  const refs=flattenArcgisLayers(webmap.operationalLayers||[]).filter(x=>x.visibility!==false);
  const features=[],layers=[];
  for(const ref of refs.slice(0,30)){
    try{
      let targets=[];
      if(/\/(FeatureServer|MapServer)\/\d+$/i.test(ref.url)){targets=[ref]}
      else{
        const meta=await fetchArcgisJson(`${String(ref.url).replace(/\/$/,'')}?f=json`);
        targets=(meta.layers||[]).slice(0,50).map(x=>({title:`${ref.title} / ${x.name||x.id}`,url:`${String(ref.url).replace(/\/$/,'')}/${x.id}`}));
      }
      for(const t of targets){
        try{
          const q=new URLSearchParams({f:'geojson',where:'1=1',geometry:`${lng},${lat}`,geometryType:'esriGeometryPoint',inSR:'4326',spatialRel:'esriSpatialRelIntersects',distance:String(radiusM),units:'esriSRUnit_Meter',outFields:'*',returnGeometry:'true',outSR:'4326',resultRecordCount:'100'});
          const fc=await fetchArcgisJson(`${t.url}/query?${q.toString()}`);
          const fs=(fc.features||[]).map(f=>({...f,properties:{...(f.properties||{}),__secabLayer:t.title,__secabLayerUrl:t.url}}));
          if(fs.length){layers.push({title:t.title,url:t.url,count:fs.length});features.push(...fs)}
        }catch(e){layers.push({title:t.title,url:t.url,count:0,error:e.message})}
      }
    }catch(e){layers.push({title:ref.title,url:ref.url,count:0,error:e.message})}
  }
  features.forEach(f=>{f.properties={...(f.properties||{}),__secabDistanceM:Math.round(arcgisFeatureDistance(f,lng,lat)*10)/10}});
  features.sort((a,b)=>(a.properties?.__secabDistanceM??Infinity)-(b.properties?.__secabDistanceM??Infinity));
  const likely=features.filter(f=>/poste|hta|bt|transform|ouvrage/i.test(`${f.properties?.__secabLayer||''} ${Object.values(f.properties||{}).join(' ')}`));
  const nearest=likely[0]||features[0]||null;
  return {item:{id:itemId,title:info.title||'Carte EDF SEI',owner:info.owner||'',modified:info.modified||null},layers,features,nearest,loadedAt:new Date().toISOString(),radiusM};
}


function Terrain({m,update,next,back}){
  const [mapLoading,setMapLoading]=useState(false);
  const [gpsLoading,setGpsLoading]=useState(false);
  async function captureAndLoad(p){
    const lat=p.coords.latitude,lng=p.coords.longitude,accuracy=Math.round(p.coords.accuracy||0),radius=Number(m.cadastreSync?.radius||50);
    update({gpsLat:lat.toFixed(6),gpsLng:lng.toFixed(6),gpsAccuracy:accuracy,gpsCapturedAt:new Date().toISOString(),gpsElapsedMs:String(p.__secabElapsedMs||''),gpsSource:p.__secabSource||'',cadastreSync:{...(m.cadastreSync||{}),status:'loading',message:'Position enregistrée. Cadastre et réseau EDF SEI chargés en arrière-plan…',radius},arcgisData:{...(m.arcgisData||{}),status:'loading',message:'Recherche du réseau EDF SEI / ArcGIS en arrière-plan…',webmapId:EDF_ARCGIS_WEBMAP_ID}});
    setMapLoading(true);
    try{const [data,arcResult]=await Promise.all([requestCartography(lng,lat,radius),requestArcgisNetwork(lng,lat,Math.max(100,radius*2)).catch(error=>({error:error.message,layers:[],features:[],nearest:null,loadedAt:new Date().toISOString()}))]);const cadastre=data.cadastre||{type:'FeatureCollection',features:[]};const contraintes={type:'FeatureCollection',features:[...(data.documents?.features||[]),...(data.zones?.features||[]),...(data.prescriptionsSurf?.features||[]),...(data.prescriptionsLin?.features||[])]};const commune=cadastreCommuneName(cadastre);const arcNearest=arcResult?.nearest||null;const arcSummary=arcNearest?arcgisFeatureSummary(arcNearest):{};update({cadastre,contraintes,cartographyData:data,arcgisData:{status:arcResult?.error?'error':'ready',message:arcResult?.error||`${arcResult.features?.length||0} objet(s) EDF SEI détecté(s) dans ${arcResult.layers?.filter(x=>x.count).length||0} couche(s)`,loadedAt:arcResult.loadedAt||new Date().toISOString(),webmapId:EDF_ARCGIS_WEBMAP_ID,layers:arcResult.layers||[],features:arcResult.features||[],nearest:arcNearest,item:arcResult.item||null},cadastreSync:{status:'ready',message:`${cadastre.features?.length||0} parcelle(s), ${contraintes.features?.length||0} contrainte(s) chargée(s)`,loadedAt:new Date().toISOString(),radius,source:'IGN API Carto — Cadastre PCI + Géoportail de l’Urbanisme'},...(commune&&COMMUNES.includes(commune)?{commune}:{}),...(arcSummary.numeroPoste&&!m.numeroPoste?{numeroPoste:arcSummary.numeroPoste}:{}),...(arcSummary.codeGdo&&!m.codeGdo?{codeGdo:arcSummary.codeGdo}:{}),implantation:{...(m.implantation||{}),centerLat:String(lat),centerLng:String(lng)}})}catch(e){update({cadastreSync:{...(m.cadastreSync||{}),status:'error',message:e.message||'Chargement cartographique impossible'},arcgisData:{...(m.arcgisData||{}),status:'error',message:e.message||'ArcGIS indisponible'}})}finally{setMapLoading(false)}
  }
  async function gps(){
    setGpsLoading(true);
    try{
      const position=await getSecabPosition();
      const {latitude,longitude,accuracy}=position.coords;
      update({gpsLat:latitude.toFixed(6),gpsLng:longitude.toFixed(6),gpsAccuracy:Math.round(accuracy||0),gpsCapturedAt:new Date().toISOString(),gpsElapsedMs:String(position.__secabElapsedMs||''),gpsSource:position.__secabSource||'',implantation:{...(m.implantation||{}),centerLat:String(latitude),centerLng:String(longitude)}});
      // La carte, le cadastre et ArcGIS continuent ensuite sans bloquer le parcours terrain.
      captureAndLoad(position);
    }
    catch(e){alert(IS_DESKTOP?'Géolocalisation indisponible sur ce poste. Saisissez les coordonnées si nécessaire.':(e?.message||'GPS indisponible ou refusé'))}
    finally{setGpsLoading(false)}
  }
  async function add(e){
    const fs=[...e.target.files];
    const arr=await Promise.all(fs.map(f=>new Promise(res=>{const r=new FileReader();r.onload=()=>res({name:f.name,type:f.type,size:f.size,lastModified:f.lastModified,data:r.result,caption:''});r.readAsDataURL(f)})));
    update({photos:[...(m.photos||[]),...arr]});e.target.value=''
  }
  const gpsReady=Boolean(m.gpsLat&&m.gpsLng);
  const gpsState=gpsQuality(m.gpsAccuracy);
  return <section className="grid two">
    <div className="card"><h2>Terrain / GPS</h2>
      <div className="modeNotice">{IS_DESKTOP?'💻 Mode bureau : géolocalisation Windows disponible. Le GPS reste facultatif et les coordonnées restent modifiables manuellement.':'📱 Mode terrain : capture GPS requise avant la poursuite.'}</div>
      <button onClick={gps} disabled={gpsLoading}>📍 {gpsLoading?'Acquisition GPS rapide…':IS_DESKTOP?'Géolocaliser ce PC':'Capturer le GPS maintenant'}</button>
      {IS_DESKTOP&&<div className="form desktopGps"><Field label="Latitude (facultative)" value={m.gpsLat} onChange={v=>update({gpsLat:v})}/><Field label="Longitude (facultative)" value={m.gpsLng} onChange={v=>update({gpsLng:v})}/><Field label="Précision GPS (m)" value={m.gpsAccuracy} onChange={v=>update({gpsAccuracy:v})}/></div>}
      <div className={`gpsQuickStatus ${gpsState.key}`}><strong>{gpsState.icon} {gpsState.label}</strong><span>{m.gpsLat||'—'}, {m.gpsLng||'—'}{m.gpsElapsedMs?` · obtenu en ${(Number(m.gpsElapsedMs)/1000).toFixed(1)} s`:''}</span><small>La précision n’empêche jamais de poursuivre. Repositionnez le point sur la carte uniquement si nécessaire.</small></div><div className={`mapLoadSummary ${m.cadastreSync?.status||'idle'}`}><b>{m.cadastreSync?.status==='ready'?'✓ Données cartographiques prêtes':m.cadastreSync?.status==='loading'?'⏳ Chargement cartographique':'Carte non chargée'}</b><span>{m.cadastreSync?.message||'Le cadastre, les parcelles et les contraintes d’urbanisme seront récupérés automatiquement avec le GPS.'}</span></div>
      {gpsReady&&<div className="terrainInlineMap"><div className="terrainMapHeader"><div><h3>Carte du poste</h3><p>La carte s’affiche immédiatement après la capture GPS. Le cadastre et les objets EDF SEI se superposent dès leur chargement.</p></div><span className={`mapStatusBadge ${m.cadastreSync?.status||'idle'}`}>{m.cadastreSync?.status==='ready'?'Cadastre chargé':m.cadastreSync?.status==='loading'?'Chargement…':'Position GPS'}</span></div><LiveMap m={m} analysis={{lines:[],parcels:[]}} onMoveCenter={(lat,lng)=>update({gpsLat:lat.toFixed(6),gpsLng:lng.toFixed(6),gpsManuallyAdjusted:true,implantation:{...(m.implantation||{}),centerLat:String(lat),centerLng:String(lng)}})}/><div className="terrainMapFooter"><span>📍 Point déplaçable manuellement</span><span>Précision : {m.gpsAccuracy||'—'} m</span><span>{m.gpsManuallyAdjusted?'Position corrigée manuellement':'Position GPS d’origine'}</span></div></div>}
      <ArcgisNetworkPanel m={m} update={update}/>
      <textarea placeholder="Observations terrain" value={m.observations||''} onChange={e=>update({observations:e.target.value})}/>
      <label className="photoBtn">Ajouter photos générales<input type="file" accept="image/*" multiple capture={IS_DESKTOP?undefined:'environment'} onChange={add}/></label>
    </div>
    <div className="card"><h2>Photos complémentaires</h2><div className="photos">{(m.photos||[]).map((p,i)=><figure key={i}><img src={p.data}/><input value={p.caption||''} placeholder="Légende" onChange={e=>{const a=[...m.photos];a[i]={...a[i],caption:e.target.value};update({photos:a})}}/><button onClick={()=>download(p.name,p.data)}>Original</button><button className="danger" onClick={()=>update({photos:m.photos.filter((_,x)=>x!==i)})}>Retirer</button></figure>)}</div></div>
    {IS_NATIVE_ANDROID&&<div className="card driveFolderCard"><h3>📁 Dossier d’envoi vers le bureau</h3><p>Choisissez une seule fois le dossier Google Drive <b>Synchronisation / A_importer</b>. Les prochaines affaires y seront déposées automatiquement.</p><div className="actions"><button type="button" onClick={async()=>{try{const r=await chooseSecabDriveFolder();alert(`Dossier mémorisé : ${r.name||'Google Drive'}`)}catch(e){alert(e.message)}}}>Choisir ou changer le dossier Drive</button><span className={localStorage.getItem(SAF_FOLDER_KEY)?'readyText':'warningText'}>{localStorage.getItem(SAF_FOLDER_KEY)?'✓ Dossier autorisé':'Dossier non configuré'}</span></div></div>}
    <div className="workflowActions"><button className="secondaryAction" onClick={back}>← Retour Identification</button><span className={gpsReady?'readyText':IS_DESKTOP?'desktopInfo':'warningText'}>{gpsReady?`✓ GPS capturé rapidement · précision ${m.gpsAccuracy||'—'} m`:IS_DESKTOP?'GPS non renseigné — étape facultative au bureau':'Capturer la position avant de continuer'}</span><button disabled={!gpsReady&&!IS_DESKTOP} onClick={next}>{IS_DESKTOP&&!gpsReady?'Passer aux mesures →':'Continuer vers Mesures →'}</button></div>
  </section>
}


function ArcgisNetworkPanel({m,update}){
  const a=m.arcgisData||{};const nearest=a.nearest||null;const sum=nearest?arcgisFeatureSummary(nearest):{};
  const attrs=nearest?.properties||{};
  const apply=()=>{const patch={};if(sum.numeroPoste)patch.numeroPoste=sum.numeroPoste;if(sum.codeGdo)patch.codeGdo=sum.codeGdo;if(sum.commune&&COMMUNES.includes(sum.commune))patch.commune=sum.commune;if(Object.keys(patch).length)update(patch);else alert('Aucun numéro de poste ou code GDO identifiable dans les attributs publics de cet objet.')};
  return <div className={`arcgisPanel ${a.status||'idle'}`}><div className="arcgisHead"><div><b>Réseau EDF SEI / ArcGIS</b><span>Webmap {a.webmapId||EDF_ARCGIS_WEBMAP_ID}</span></div><strong>{a.status==='ready'?'Connecté':a.status==='loading'?'Recherche…':a.status==='error'?'Indisponible':'En attente GPS'}</strong></div><p>{a.message||'La carte publique EDF SEI sera interrogée automatiquement autour de la position.'}</p>{nearest&&<div className="arcgisNearest"><h3>Objet réseau le plus proche</h3><div className="arcgisFacts"><span><b>Couche</b>{attrs.__secabLayer||'—'}</span><span><b>Distance</b>{Number.isFinite(num(attrs.__secabDistanceM))?`${attrs.__secabDistanceM} m`:'—'}</span><span><b>Poste / repère</b>{sum.numeroPoste||sum.nom||'Non publié'}</span><span><b>Code GDO</b>{sum.codeGdo||'Non publié'}</span><span><b>Type</b>{sum.type||'—'}</span><span><b>Commune</b>{sum.commune||m.commune||'—'}</span></div><button type="button" onClick={apply}>Utiliser les informations disponibles</button><details><summary>Voir tous les attributs publics</summary><div className="arcgisAttrs">{Object.entries(attrs).filter(([k])=>!k.startsWith('__secab')).slice(0,40).map(([k,v])=><p key={k}><b>{k}</b><span>{String(v??'—')}</span></p>)}</div></details></div>}</div>
}

function xmlEsc(v){return String(v??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;')}
function featureCollection(name,features){return {type:'FeatureCollection',name,crs:{type:'name',properties:{name:'urn:ogc:def:crs:OGC:1.3:CRS84'}},features}}
function qgisProjectXml(m,layers){
  const layerXml=layers.map((l,i)=>`<maplayer type="vector" geometry="${l.geometry}" simplifyDrawingHints="1"><id>${l.id}</id><datasource>./${l.file}</datasource><layername>${xmlEsc(l.name)}</layername><provider encoding="UTF-8">ogr</provider><renderer-v2 type="singleSymbol"><symbols><symbol type="${l.symbol}" name="0"><layer class="${l.symbol==='line'?'SimpleLine':l.symbol==='marker'?'SimpleMarker':'SimpleFill'}" enabled="1"/></symbol></symbols></renderer-v2></maplayer>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><qgis projectname="SECAB_${xmlEsc(m.affaire||m.uuid)}" version="3.34"><title>SECAB Couplage Expert — ${xmlEsc(m.affaire||m.uuid)}</title><projectCrs><spatialrefsys><authid>EPSG:4326</authid><description>WGS 84</description></spatialrefsys></projectCrs><layer-tree-group name="SECAB Couplage Expert">${layers.map(l=>`<layer-tree-layer id="${l.id}" name="${xmlEsc(l.name)}" checked="Qt::Checked"/>`).join('')}</layer-tree-group><projectlayers>${layerXml}</projectlayers><properties><Paths><Absolute type="bool">false</Absolute></Paths></properties></qgis>`;
}

function LiveMap({m,analysis,onMoveCenter}){
  const el=useRef(null), mapRef=useRef(null), layersRef=useRef([]);
  useEffect(()=>{
    if(!el.current||mapRef.current)return;
    const lat=num(m.implantation?.centerLat||m.gpsLat),lng=num(m.implantation?.centerLng||m.gpsLng);
    const map=L.map(el.current,{zoomControl:true,attributionControl:true}).setView([Number.isFinite(lat)?lat:-20.89,Number.isFinite(lng)?lng:55.47],Number.isFinite(lat)?19:10);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:20,attribution:'© OpenStreetMap'}).addTo(map);
    mapRef.current=map;
    setTimeout(()=>map.invalidateSize(),50);
    return()=>{map.remove();mapRef.current=null}
  },[]);
  useEffect(()=>{
    const map=mapRef.current;if(!map)return;
    layersRef.current.forEach(x=>map.removeLayer(x));layersRef.current=[];
    const add=x=>{x.addTo(map);layersRef.current.push(x);return x};
    const lat=num(m.implantation?.centerLat||m.gpsLat),lng=num(m.implantation?.centerLng||m.gpsLng);
    if(Number.isFinite(lat)&&Number.isFinite(lng)){
      const marker=add(L.marker([lat,lng],{draggable:true,title:'Position du poste'}));
      marker.bindPopup('Position du poste — déplaçable manuellement');
      marker.on('dragend',e=>{const p=e.target.getLatLng();onMoveCenter?.(p.lat,p.lng)});
      const acc=num(m.gpsAccuracy);if(Number.isFinite(acc)&&acc>0)add(L.circle([lat,lng],{radius:acc,color:acc<=2?'#16a34a':acc<=5?'#eab308':'#dc2626',fillOpacity:.08}));
    }
    const fc=m.cadastre?.features?.length?m.cadastre:null;
    if(fc){
      const traversed=new Map((analysis.parcels||[]).map(p=>[p.id,p]));
      const labelLayer=add(L.layerGroup());
      const gj=add(L.geoJSON(fc,{
        style:(f)=>({color:'#245b91',weight:1.5,fillColor:traversed.has(parcelLabel(f,0))?'#f59e0b':'#bcd2e8',fillOpacity:traversed.has(parcelLabel(f,0))?.42:.24}),
        onEachFeature:(f,layer)=>{
          const info=parcelInfo(f,0), hit=traversed.get(info.id);
          const surface=info.surface?`${info.surface} m²`:'Non disponible';
          const popup=`<div class="parcelPopup"><b>${htmlEsc(info.id)}</b><br/>Commune : ${htmlEsc(info.commune||m.commune||'—')}<br/>Section : ${htmlEsc(info.section||'—')}<br/>Parcelle : ${htmlEsc(info.numero||'—')}<br/>Code INSEE : ${htmlEsc(info.insee||'—')}<br/>Surface cadastrale : ${htmlEsc(surface)}<br/>Traversée : ${hit?'Oui':'Non'}${hit?`<br/>Longueur estimée : ${htmlEsc(hit.lengthM||0)} m`:''}<br/>Convention : ${htmlEsc(hit?landRule(hit.status).need:'À vérifier')}</div>`;
          layer.bindPopup(popup,{maxWidth:320});
          layer.on('click',()=>layer.openPopup());
          try{
            const center=layer.getBounds().getCenter();
            const icon=L.divIcon({className:'parcelNumberIcon',html:`<span>${htmlEsc(info.id)}</span>`,iconSize:[86,24],iconAnchor:[43,12]});
            const marker=L.marker(center,{icon,interactive:true,zIndexOffset:500}).bindPopup(popup,{maxWidth:320});
            marker.addTo(labelLayer);
          }catch{}
        }
      }));
      try{map.fitBounds(gj.getBounds().pad(.18))}catch{}
    }
    const arcFc=(m.arcgisData?.features||[]).length?{type:'FeatureCollection',features:m.arcgisData.features}:null;
    if(arcFc){
      const ag=add(L.geoJSON(arcFc,{style:()=>({color:'#7c3aed',weight:3,fillColor:'#8b5cf6',fillOpacity:.18}),pointToLayer:(f,ll)=>L.circleMarker(ll,{radius:7,color:'#5b21b6',weight:2,fillColor:'#a78bfa',fillOpacity:.9}),onEachFeature:(f,layer)=>{const p=f.properties||{},sum=arcgisFeatureSummary(f);const rows=Object.entries(p).filter(([k])=>!k.startsWith('__secab')).slice(0,12).map(([k,v])=>`<br/><b>${htmlEsc(k)}</b> : ${htmlEsc(v)}`).join('');layer.bindPopup(`<div class="arcgisPopup"><b>${htmlEsc(sum.numeroPoste||sum.nom||p.__secabLayer||'Objet EDF SEI')}</b><br/>Couche : ${htmlEsc(p.__secabLayer||'—')}<br/>Distance : ${htmlEsc(p.__secabDistanceM??'—')} m${rows}</div>`)}}));
      try{if(!fc)map.fitBounds(ag.getBounds().pad(.18))}catch{}
    }
    (analysis.lines||[]).forEach(line=>add(L.polyline(line.map(([x,y])=>[y,x]),{color:'#e11d48',weight:5})).bindTooltip('Implantation proposée'));
    setTimeout(()=>map.invalidateSize(),50);
  },[m.cadastre,m.arcgisData,m.gpsLat,m.gpsLng,m.gpsAccuracy,m.implantation?.centerLat,m.implantation?.centerLng,JSON.stringify(analysis.lines||[]),JSON.stringify(analysis.parcels||[])]);
  return <div className="liveMap" ref={el}/>;
}

function Implantation({m,update,next,back}){
  const c=compute(m), solutions=estimateSolutions(m);
  const [loadingCadastre,setLoadingCadastre]=useState(false);
  const [cadastreError,setCadastreError]=useState('');
  const autoStarted=React.useRef(false);
  const selected=m.implantation?.selectedSolution || (c.ok?'none':m.solutionRetenue||solutions[0]?.id||'none');
  const angle=Number(m.implantation?.orientation||0), noWork=selected==='none';
  const sol=solutions.find(x=>x.id===selected)||solutions[0];
  const analysis=noWork?{lines:[],parcels:[],convention:'NON',ruleText:'Installation existante conservée : aucune emprise nouvelle.'}:sol?analyzeImplantation(m,sol,angle):{lines:[],parcels:[],convention:'SOLUTION MANQUANTE',ruleText:'Sélectionner une solution.'};
  const lat=num(m.implantation?.centerLat||m.gpsLat),lng=num(m.implantation?.centerLng||m.gpsLng);
  const geo=allCoords(m.cadastre); const lineCoords=analysis.lines.flat(); const bounds=bbox(geo.length||lineCoords.length?[...geo,...lineCoords]:[[lng-.0002,lat-.0002],[lng+.0002,lat+.0002]]);
  const allParcels=(m.cadastre?.features||[]).map((f,i)=>({id:parcelId(f,i),f}));
  const solutionOptions=[{value:'none',label:'Aucune intervention — installation conforme'},...solutions.map(x=>({value:x.id,label:x.title}))];

  const loadCadastreAt=async(position)=>{
    const latitude=position.coords.latitude, longitude=position.coords.longitude, accuracy=Math.round(position.coords.accuracy||0);
    const radius=Math.max(30,Math.min(100,Number(m.cadastreSync?.radius||50)));
    setLoadingCadastre(true);setCadastreError('');
    update({gpsLat:String(latitude),gpsLng:String(longitude),gpsAccuracy:String(accuracy),cadastreSync:{...(m.cadastreSync||{}),status:'loading',message:'Interrogation automatique du cadastre IGN…',radius},implantation:{...(m.implantation||{}),centerLat:String(latitude),centerLng:String(longitude)}});
    try{
      const bundle=await requestCartography(longitude,latitude,radius);
      const data=bundle.cadastre;
      if(data?.type!=='FeatureCollection')throw new Error('Réponse cadastrale non exploitable');
      const contraintes={type:'FeatureCollection',features:[...(bundle.documents?.features||[]),...(bundle.zones?.features||[]),...(bundle.prescriptionsSurf?.features||[]),...(bundle.prescriptionsLin?.features||[])]};
      const commune=cadastreCommuneName(data);
      const patch={cadastre:data,contraintes,cartographyData:bundle,cadastreSync:{status:'ready',message:`${data.features?.length||0} parcelle(s) et ${contraintes.features?.length||0} contrainte(s) chargées automatiquement`,loadedAt:new Date().toISOString(),radius,source:'IGN API Carto — PCI + GPU'},implantation:{...(m.implantation||{}),centerLat:String(latitude),centerLng:String(longitude)}};
      if(commune && COMMUNES.includes(commune))patch.commune=commune;
      update(patch);
    }catch(err){
      const msg=err?.message||'Impossible de charger le cadastre';setCadastreError(msg);
      update({cadastreSync:{...(m.cadastreSync||{}),status:'error',message:msg,radius}});
    }finally{setLoadingCadastre(false)}
  };
  const locateAndLoad=async()=>{
    setLoadingCadastre(true);setCadastreError('');
    try{const position=await getSecabPosition();await loadCadastreAt(position)}
    catch(e){setLoadingCadastre(false);const msg=`Position impossible : ${e?.message||'GPS indisponible'}`;setCadastreError(msg);update({cadastreSync:{...(m.cadastreSync||{}),status:'error',message:msg}})}
  };
  useEffect(()=>{if(!autoStarted.current&&!m.cadastre?.features?.length){autoStarted.current=true;locateAndLoad()}},[]);

  const importGeo=async(e,key)=>{const f=e.target.files?.[0];if(!f)return;try{const data=JSON.parse(await f.text());if(data.type!=='FeatureCollection')throw new Error();update({[key]:data});}catch{alert('Le fichier doit être un GeoJSON FeatureCollection en EPSG:4326.')}e.target.value=''};
  const setSelected=v=>update({solutionRetenue:v,implantation:{...(m.implantation||{}),selectedSolution:v}});
  const setAngle=v=>update({implantation:{...(m.implantation||{}),orientation:v}});
  const save=()=>update({solutionRetenue:selected,implantation:{...(m.implantation||{}),selectedSolution:selected,orientation:angle,analysis:{...analysis,parcels:analysis.parcels.map(x=>({id:x.id,status:x.status})),savedAt:new Date().toISOString()}}});

  const autoCandidates=useMemo(()=>{
    if(c.ok)return [{id:'none',title:'Aucune intervention',short:'Installation existante conservée',work:0,eff:10,angle:0,analysis:{lines:[],parcels:[],convention:'NON',ruleText:'Mesures conformes.'},score:100,reason:'Valeurs conformes : aucun travail nécessaire.'}];
    const out=[];
    solutions.forEach(s=>[0,45,90,135,180,225,270,315].forEach(a=>{
      const an=analyzeImplantation(m,s,a); const privateCount=an.parcels.filter(p=>landRule(p.status).need==='OUI').length; const unknownCount=an.parcels.filter(p=>landRule(p.status).need==='À VÉRIFIER').length;
      const constraintHits=(m.contraintes?.features||[]).filter(f=>sampleLines(solutionShape(s.id,a),.75).map(([x,y])=>toLngLat(x,y,lng,lat)).some(pt=>pointInGeom(pt,f.geometry))).length;
      const score=Math.max(0,100-s.work*5-privateCount*20-unknownCount*8-constraintHits*30+Math.min(20,s.eff*2));
      out.push({...s,angle:a,analysis:an,constraintHits,score,reason:constraintHits?`${constraintHits} contrainte(s) cartographique(s) détectée(s)`:privateCount?'Convention probable sur parcelle privée':an.parcels.length?'Implantation réalisable à confirmer sur site':'Données cadastrales insuffisantes'});
    }));
    const best=new Map();out.sort((a,b)=>b.score-a.score||a.work-b.work).forEach(x=>{if(!best.has(x.id))best.set(x.id,x)});return [...best.values()].sort((a,b)=>b.score-a.score||a.work-b.work);
  },[m.cadastre,m.contraintes,m.parcelStatus,m.implantation?.centerLat,m.implantation?.centerLng,m.gpsLat,m.gpsLng,m.resistivite,m.rm,m.rng,m.rni,m.rmn,m.rcDirect,m.terreConfig,m.mode,c.ok]);

  const chooseCandidate=x=>{setSelected(x.id);setAngle(x.angle);update({implantation:{...(m.implantation||{}),selectedSolution:x.id,orientation:x.angle,autoChoice:{score:x.score,reason:x.reason}}});};
  const exportGeo=()=>{if(noWork)return;download(`${safe(m.affaire)}_implantation.geojson`,JSON.stringify({type:'FeatureCollection',name:'SECAB implantation',features:analysis.lines.map((coordinates,i)=>({type:'Feature',properties:{affaire:m.affaire,solution:sol.title,branche:i+1,orientation:angle},geometry:{type:'LineString',coordinates}}))},null,2),'application/geo+json')};
  const exportSvg=()=>{const el=document.getElementById('implantation-plan');if(!el)return;download(`${safe(m.affaire)}_plan.svg`,new XMLSerializer().serializeToString(el),'image/svg+xml')};
  const sync=m.cadastreSync||{};

  return <section className="grid two"><div className="card"><h2>Carte et implantation automatique</h2><p className="hint">Le technicien ne prépare rien en amont : le GPS localise le poste puis SECAB Couplage Expert interroge automatiquement le cadastre IGN autour de la position.</p>
    <div className="actions"><button onClick={locateAndLoad} disabled={loadingCadastre}>{loadingCadastre?'⏳ Chargement GPS + cadastre…':'📍 Localiser le poste et charger le cadastre'}</button></div>
    <div className={`status ${sync.status==='ready'?'ok':sync.status==='error'?'ko':''}`}><b>{sync.status==='ready'?'Cadastre chargé automatiquement':sync.status==='loading'?'Chargement en cours':'Cadastre à charger'}</b><span>{sync.message||'Le chargement démarre automatiquement à l’ouverture de cet onglet.'}</span>{cadastreError&&<small>{cadastreError}</small>}</div>
    <div className="mapSyncStatus"><b>Situation terrain</b><span>GPS : {Number.isFinite(lat)&&Number.isFinite(lng)?`${fmt(lat,6)} / ${fmt(lng,6)}`:'non positionné'}</span><span>Précision : {m.gpsAccuracy?`${m.gpsAccuracy} m`:'—'}</span><span>Rayon cadastral : {sync.radius||50} m</span><span>Parcelles : {m.cadastre?.features?.length||0}</span><span>Source : {sync.source||'IGN API Carto — PCI Express'}</span></div>
    <div className="form"><Field label="Latitude centre" value={m.implantation?.centerLat||m.gpsLat} onChange={v=>update({implantation:{...(m.implantation||{}),centerLat:v}})}/><Field label="Longitude centre" value={m.implantation?.centerLng||m.gpsLng} onChange={v=>update({implantation:{...(m.implantation||{}),centerLng:v}})}/><label>Rayon de chargement cadastral<select value={sync.radius||50} onChange={e=>update({cadastreSync:{...sync,radius:Number(e.target.value)}})}><option value="30">30 m</option><option value="50">50 m</option><option value="75">75 m</option><option value="100">100 m</option></select></label><Select label="Décision / solution" value={selected} onChange={setSelected} options={solutionOptions}/>{!noWork&&<label>Orientation : {angle}°<input type="range" min="0" max="355" step="5" value={angle} onChange={e=>setAngle(Number(e.target.value))}/></label>}</div>
    {c.ok&&<div className="status ok">Mesures conformes : aucune intervention peut être retenue.</div>}
    <div className={`status ${analysis.convention==='OUI'?'ko':analysis.convention==='NON'||analysis.convention==='NON*'?'ok':''}`}>Convention : {analysis.convention}</div><p>{analysis.ruleText||'Les parcelles sont déterminées automatiquement autour du GPS.'}</p>
    <h3>Parcelles traversées</h3>{analysis.parcels.length?analysis.parcels.map(p=><div className="parcelRow" key={p.id}><b>{p.id}</b><span>{p.lengthM?`${p.lengthM} m traversés · `:''}{p.status}</span><strong>{landRule(p.status).need}</strong></div>):<p className="hint">{noWork?'Aucune emprise nouvelle.':m.cadastre?.features?.length?'La solution ne traverse aucune parcelle détectée.':'Cadastre non encore disponible.'}</p>}
    <div className="actions"><button onClick={save}>Enregistrer l’implantation</button><button onClick={exportGeo} disabled={noWork}>Exporter GeoJSON</button><button onClick={exportSvg}>Exporter le plan</button></div>
    <details className="advanced"><summary>Secours / administration cartographique</summary><p>L’import manuel reste disponible uniquement en secours si le service IGN ou la connexion terrain est indisponible.</p><label className="photoBtn">Importer cadastre GeoJSON<input type="file" accept=".geojson,.json" onChange={e=>importGeo(e,'cadastre')}/></label><label className="photoBtn secondary">Importer réseaux / contraintes<input type="file" accept=".geojson,.json" onChange={e=>importGeo(e,'contraintes')}/></label></details>
  </div><div className="card mapCard"><h2>Plan cadastral intégré</h2><LiveMap m={m} analysis={analysis} onMoveCenter={(lat,lng)=>update({implantation:{...(m.implantation||{}),centerLat:lat.toFixed(7),centerLng:lng.toFixed(7)}})}/><div className="mapAccuracyNotice"><b>Précision GPS : {m.gpsAccuracy?`${m.gpsAccuracy} m`:'—'}</b><span>{num(m.gpsAccuracy)<=2?'Implantation exploitable':num(m.gpsAccuracy)<=5?'Contrôle terrain conseillé':'Position à confirmer manuellement'}</span></div><div className="legend"><span><i className="parcelHit"></i> Parcelle traversée</span><span><i className="implantLine"></i> Implantation proposée</span></div>
    <h3>Propositions automatiques</h3><div className="candidateList">{autoCandidates.map((x,i)=><button key={`${x.id}-${x.angle}`} className={`candidate ${selected===x.id&&angle===x.angle?'selectedCandidate':''}`} onClick={()=>chooseCandidate(x)}><span>#{i+1} · score {Math.round(x.score)}/100</span><b>{x.title}</b><small>{x.id==='none'?x.reason:`Orientation ${x.angle}° · travaux ${x.work}/8 · efficacité ${x.eff}/10`}</small><em>{x.reason}</em></button>)}</div>
    <h3>Nature foncière des parcelles</h3><div className="parcelEditor">{allParcels.map(p=><label key={p.id}>{p.id}<select value={m.parcelStatus?.[p.id]||'Non renseigné'} onChange={e=>update({parcelStatus:{...(m.parcelStatus||{}),[p.id]:e.target.value}})}>{['Non renseigné','EDF / Enedis','Privé','Commune','Département','État','ONF','Domaine public routier'].map(x=><option key={x}>{x}</option>)}</select></label>)}</div>
  </div><div className="workflowActions"><button className="secondaryAction" onClick={back}>← Retour Diagnostic</button><span className={m.implantation?.selectedSolution?'readyText':'warningText'}>{m.implantation?.selectedSolution?'✓ Implantation enregistrée':IS_DESKTOP?'Implantation facultative au bureau':'Sélectionner ou confirmer une implantation'}</span><button disabled={!m.implantation?.selectedSolution && !IS_DESKTOP} onClick={next}>{IS_DESKTOP&&!m.implantation?.selectedSolution?'Ouvrir le rapport sans implantation →':'Générer le rapport →'}</button></div></section>
}


function Administration({records,setRecords,driveConfig}){
  const active=records.filter(r=>!r.deletedAt), trash=records.filter(r=>r.deletedAt), tests=active.filter(r=>r.isTest);
  const [selected,setSelected]=useState('');
  const target=records.find(r=>r.id===selected);
  const restoreRecord=async r=>{const now=new Date().toISOString();const restored={...r,deletedAt:'',deletedReason:'',deletedBy:'',deleteExpiresAt:'',updatedAt:now,audit:[...(r.audit||[]),auditEntry('Restauration depuis la corbeille','Affaire réintégrée dans les listes et le reporting selon son mode Test/Réelle')]};setRecords(rs=>rs.map(x=>x.id===r.id?restored:x));if(driveConfigured(driveConfig)){try{await callDriveBridge(driveConfig,{action:'restoreRecord',uuid:r.uuid||r.id,record:packageRecord(restored)})}catch(e){console.warn(e)}}};
  const trashRecord=async r=>{const reason=prompt('Motif de mise en corbeille :','Essai logiciel')||'';if(!reason)return;const now=new Date().toISOString();const deleted={...r,deletedAt:now,deletedReason:reason,deletedBy:r.responsable||'Responsable bureau',deleteExpiresAt:new Date(Date.now()+30*86400000).toISOString(),updatedAt:now,audit:[...(r.audit||[]),auditEntry('Mise en corbeille',reason)]};setRecords(rs=>rs.map(x=>x.id===r.id?deleted:x));if(driveConfigured(driveConfig)){try{await callDriveBridge(driveConfig,{action:'trashRecord',uuid:r.uuid||r.id,record:packageRecord(deleted)})}catch(e){console.warn(e)}}};
  const hardDelete=async r=>{if(!confirm(`SUPPRESSION DÉFINITIVE de ${r.codeGdo||r.rapport||r.uuid} ?\nLes données locales et le package Drive seront supprimés.`))return;setRecords(rs=>rs.filter(x=>x.id!==r.id));if(driveConfigured(driveConfig)){try{await callDriveBridge(driveConfig,{action:'deleteRecord',uuid:r.uuid||r.id})}catch(e){alert(`Suppression locale effectuée, mais nettoyage Drive à vérifier : ${e.message}`)}}};
  const deleteTests=()=>{if(!tests.length)return alert('Aucune affaire de test active.');if(!confirm(`Placer ${tests.length} affaire(s) de test dans la corbeille ?`))return;const now=new Date().toISOString(),expiry=new Date(Date.now()+30*86400000).toISOString();setRecords(rs=>rs.map(r=>r.isTest&&!r.deletedAt?{...r,deletedAt:now,deletedReason:'Nettoyage des essais',deletedBy:'Administration',deleteExpiresAt:expiry,updatedAt:now,audit:[...(r.audit||[]),auditEntry('Mise en corbeille groupée','Nettoyage des affaires de test')]}:r))};
  const emptyTrash=()=>{if(!trash.length)return alert('La corbeille est vide.');if(!confirm(`Supprimer définitivement ${trash.length} affaire(s) de la corbeille ?`))return;setRecords(rs=>rs.filter(r=>!r.deletedAt));};
  const dbSize=new Blob([JSON.stringify(records)]).size;
  return <section className="adminModule"><div className="adminHero"><div><small>V46 ARCGIS CONNECT</small><h2>Administration et maintenance de la base</h2><p>Les affaires placées dans la corbeille sont immédiatement exclues du reporting et de la carte client.</p></div><div className="adminHealth"><b>{active.length}</b><span>actives</span><b>{tests.length}</b><span>tests</span><b>{trash.length}</b><span>corbeille</span></div></div>
    <div className="adminGrid"><article className="card"><h3>Gestion ciblée</h3><select value={selected} onChange={e=>setSelected(e.target.value)}><option value="">Sélectionner une affaire</option>{active.map(r=><option key={r.id} value={r.id}>{r.isTest?'[TEST] ':''}{r.codeGdo||r.numeroPoste||r.rapport} · {r.commune}</option>)}</select><div className="actions">{target&&!target.deletedAt&&<button className="danger" onClick={()=>trashRecord(target)}>Mettre dans la corbeille</button>}</div></article>
    <article className="card"><h3>Nettoyage rapide</h3><p>Les données de test ne sont jamais comptées dans les statistiques.</p><div className="actions"><button onClick={deleteTests}>🧪 Supprimer les affaires de test</button><button className="danger" onClick={emptyTrash}>🗑 Vider la corbeille</button></div></article>
    <article className="card"><h3>Santé de la base</h3><div className="healthRows"><p><b>Taille des données indexées</b><span>{(dbSize/1024/1024).toFixed(2)} Mo</span></p><p><b>Synchronisations en attente/conflit</b><span>{active.filter(r=>['pending','conflict'].includes(r.syncState?.status)).length}</span></p><p><b>Dernière activité</b><span>{new Date(Math.max(...records.map(r=>new Date(r.updatedAt||0).getTime()),0)).toLocaleString('fr-FR')}</span></p></div></article></div>
    <div className="card"><div className="panelTitle"><div><h3>Corbeille</h3><p>Restaurez une affaire ou supprimez-la définitivement.</p></div></div>{trash.length?<div className="trashList">{trash.map(r=><div className="trashRow" key={r.id}><div><b>{r.codeGdo||r.numeroPoste||r.rapport||r.uuid}</b><span>{r.commune} · supprimée le {new Date(r.deletedAt).toLocaleString('fr-FR')}</span><small>{r.deletedReason||'Sans motif'}</small></div><button onClick={()=>restoreRecord(r)}>♻ Restaurer</button><button className="danger" onClick={()=>hardDelete(r)}>Supprimer définitivement</button></div>)}</div>:<p className="hint">La corbeille est vide.</p>}</div>
  </section>
}

function packageRecord(r){return {type:'SECAB_AFFAIRE_PACKAGE',version:'49.0.0',uuid:r.uuid||r.id,exportedAt:new Date().toISOString(),record:r};}
function Registry({records,allRecords,setRecords,active,exportTerrainDay,driveConfig,setDriveConfigState,pushDrive,simpleSyncSummary={},driveFolderStatus={},setDriveFolderStatus}){
  const activeRecords=Array.isArray(records)?records.filter(Boolean):[];
  const safeAllRecords=Array.isArray(allRecords)?allRecords.filter(Boolean):activeRecords;
  const safeActive=active||activeRecords[0]||{};
  const [unlockReason,setUnlockReason]=useState(''); const [unlockUuid,setUnlockUuid]=useState(safeActive?.uuid||safeActive?.id||'');
  function backup(){download(`SECAB_sauvegarde_complete_${today()}.secabbackup`,JSON.stringify({type:'SECAB_BACKUP',version:'42.0.0',exportedAt:new Date().toISOString(),records},null,2),'application/json')}
  function restore(e){const f=e.target.files?.[0];if(!f)return;const rd=new FileReader();rd.onload=()=>{try{const d=JSON.parse(rd.result);if(d.type!=='SECAB_BACKUP'||!Array.isArray(d.records))throw new Error();if(confirm(`Restaurer ${d.records.length} affaire(s) ?`))setRecords(d.records.map(normalizeRecord))}catch{alert('Sauvegarde incompatible')}};rd.readAsText(f);e.target.value=''}
  function expOne(){download(`${safe(active.affaire||active.uuid)}.secabpkg`,JSON.stringify(packageRecord(safeActive),null,2),'application/json')}
  function expDay(){exportTerrainDay?.('manual')}
  async function moveToTrash(record){
    if(!IS_DESKTOP){alert('La suppression est réservée au logiciel bureau.');return}
    const reason=prompt(`Motif de suppression pour ${record.codeGdo||record.numeroPoste||record.rapport||'cette affaire'} :`,'Essai logiciel')||'';
    if(!reason)return;
    if(!confirm('Placer cette affaire dans la corbeille ? Elle sera exclue immédiatement du reporting.'))return;
    const now=new Date().toISOString(), expiry=new Date(Date.now()+30*86400000).toISOString();
    const deleted={...record,deletedAt:now,deletedReason:reason,deletedBy:record.responsable||'Responsable bureau',deleteExpiresAt:expiry,updatedAt:now,audit:[...(record.audit||[]),auditEntry('Mise en corbeille',reason)]};
    setRecords(rs=>rs.map(r=>r.id===record.id?deleted:r));
    if(driveConfigured(driveConfig)){try{await callDriveBridge(driveConfig,{action:'trashRecord',uuid:record.uuid||record.id,record:packageRecord(deleted)})}catch(e){console.warn('Drive corbeille',e)}}
  }
  function requestUnlock(){if(!safeActive.validation?.locked){alert('Cette affaire n’est pas verrouillée.');return}const reason=unlockReason.trim()||prompt('Motif de la demande de réouverture :')||'';if(!reason)return;const request={type:'SECAB_UNLOCK_REQUEST',version:'42.0.0',uuid:safeActive.uuid||safeActive.id,affaire:active.affaire,requestedAt:new Date().toISOString(),technicien:active.technicien,reason};download(`${safe(active.affaire||active.uuid)}_demande_reouverture.secabunlockrequest`,JSON.stringify(request,null,2),'application/json');setRecords(rs=>rs.map(r=>r.id===active.id?{...r,validation:{...(r.validation||{}),unlockRequestedAt:request.requestedAt,unlockReason:reason},audit:[...(r.audit||[]),auditEntry('Demande de réouverture',reason)]}:r));setUnlockReason('')}
  async function authorizeUnlock(){if(!IS_DESKTOP){alert('Autorisation disponible uniquement dans le logiciel bureau.');return}const target=records.find(r=>(r.uuid||r.id)===unlockUuid);if(!target){alert('Sélectionnez une affaire à déverrouiller.');return}const token=uid();const auth={type:'SECAB_UNLOCK_AUTHORIZATION',version:'37.0.0',uuid:target.uuid||target.id,affaire:target.affaire,authorizedAt:new Date().toISOString(),responsable:target.responsable||'Responsable SECAB',token};setRecords(rs=>rs.map(r=>r.id===target.id?{...r,validation:{...(r.validation||{}),locked:false,managerAt:auth.authorizedAt,unlockToken:token,unlockRequestedAt:'',unlockReason:''},audit:[...(r.audit||[]),auditEntry('Réouverture autorisée',`Par ${auth.responsable}`)]}:r));if(driveConfigured(driveConfig)){try{await callDriveBridge(driveConfig,{action:'unlockAuthorize',authorization:auth})}catch(e){alert(`Autorisation locale créée, mais dépôt Drive impossible : ${e.message}`)}}download(`${safe(target.affaire||target.uuid)}_autorisation_reouverture.secabunlock`,JSON.stringify(auth,null,2),'application/json')}
  function importUnlock(e){const f=e.target.files?.[0];if(!f)return;const rd=new FileReader();rd.onload=()=>{try{const d=JSON.parse(rd.result);if(d.type!=='SECAB_UNLOCK_AUTHORIZATION')throw new Error();let found=false;setRecords(rs=>rs.map(r=>{if((r.uuid||r.id)!==d.uuid)return r;found=true;return {...r,validation:{...(r.validation||{}),locked:false,managerAt:d.authorizedAt,unlockToken:d.token,unlockRequestedAt:'',unlockReason:''},audit:[...(r.audit||[]),auditEntry('Affaire déverrouillée sur le terminal',`Autorisation ${d.responsable||'responsable'}`)]}}));if(!found)alert('Affaire correspondante introuvable sur ce terminal.');else alert('Affaire déverrouillée. Le technicien peut reprendre la saisie.')}catch{alert('Autorisation de réouverture incompatible')}};rd.readAsText(f);e.target.value=''}
  function imp(e){[...e.target.files].forEach(f=>{const rd=new FileReader();rd.onload=()=>{try{const d=JSON.parse(rd.result);if(d.type==='SECAB_UNLOCK_REQUEST'){alert(`Demande de réouverture reçue pour ${d.affaire||d.uuid}\nMotif : ${d.reason}`);return}const incoming=d.type==='SECAB_TERRAIN_SYNC'?d.records.map(x=>x.record):d.type==='SECAB_DAY'?d.records.map(x=>x.record):[d.record||d];setRecords(old=>{const map=new Map(old.map(x=>[x.uuid||x.id,x]));incoming.forEach(x=>map.set(x.uuid||x.id,normalizeRecord(x)));return [...map.values()]});alert(`${incoming.length} affaire(s) importée(s) dans le logiciel bureau.`)}catch{alert(`Fichier incompatible : ${f.name}`)}};rd.readAsText(f)});e.target.value=''}
  async function pullDrive(){try{const result=await callDriveBridge(driveConfig,{action:'pull'});const incoming=(result.records||[]).map(x=>normalizeRecord(x.record||x));let conflicts=0,created=0,updated=0;const pending=await getPendingSync();const pendingIds=new Set(pending.map(x=>x.uuid));setRecords(old=>{const map=new Map(old.map(x=>[x.uuid||x.id,x]));incoming.forEach(x=>{const key=x.uuid||x.id;const existing=map.get(key);if(!existing){map.set(key,{...x,syncState:{...(x.syncState||{}),status:'synced',lastPull:new Date().toISOString()}});created++;return}const remoteNewer=String(x.updatedAt||'')>String(existing.updatedAt||'');if(remoteNewer&&pendingIds.has(key)){conflicts++;map.set(key,{...existing,syncState:{...(existing.syncState||{}),status:'conflict',error:'Version Drive plus récente pendant des modifications locales'},audit:[...(existing.audit||[]),auditEntry('Conflit de synchronisation','La version locale a été conservée ; arbitrage bureau requis')],remoteConflict:x});return}if(remoteNewer){map.set(key,{...x,syncState:{...(x.syncState||{}),status:'synced',lastPull:new Date().toISOString()}});updated++}});return [...map.values()]});const next={...driveConfig,lastPull:new Date().toISOString(),status:`${created} nouvelle(s), ${updated} mise(s) à jour, ${conflicts} conflit(s)`};setDriveConfigState(next);saveDriveConfig(next);await writeSyncLog(conflicts?'warning':'success','Récupération Drive',next.status);alert(`Drive : ${created} nouvelle(s), ${updated} mise(s) à jour, ${conflicts} conflit(s). Aucun doublon créé.`)}catch(e){await writeSyncLog('error','Échec récupération Drive',e.message);alert(`Synchronisation impossible : ${e.message}`)}}
  async function pushAllDrive(){try{const result=await pushDrive(activeRecords,'bureau-manuel');alert(`Drive mis à jour : ${result.created||0} créée(s), ${result.updated||0} mise(s) à jour, ${result.unchanged||0} inchangée(s).`)}catch(e){alert(`Synchronisation impossible : ${e.message}`)}}
  function updateDriveConfig(p){const next={...driveConfig,...p};setDriveConfigState(next);saveDriveConfig(next)}
  function csv(){const cols=['uuid','rapport','affaire','codeGdo','commune','typeOuvrage','terreConfig','date','technicien','rm','rng','rni','rmn','rcDirect','resistivite','distance','diagnosticTerrain','solutionRetenue','observations','statut'];const rows=[cols.join(';'),...activeRecords.map(r=>cols.map(k=>`"${String(r[k]??'').replace(/"/g,'""')}"`).join(';'))];download(`SECAB_registre_${today()}.csv`,rows.join('\n'),'text/csv;charset=utf-8')}
  const [simpleSync,setSimpleSync]=React.useState({importFolder:'',processedFolder:'',lastScan:'',lastResult:''});
  React.useEffect(()=>{if(IS_DESKTOP&&window.secabDesktop?.getSimpleSyncConfig)window.secabDesktop.getSimpleSyncConfig().then(r=>r?.ok&&setSimpleSync(r.config||{}))},[]);
  async function chooseSimpleFolder(){const r=await window.secabDesktop?.chooseSimpleSyncFolder();if(r?.ok){setSimpleSync(r.config||{});alert('Dossier A_importer configuré. Le logiciel le surveillera automatiquement toutes les 10 secondes.')}}
  async function scanSimpleNow(){const r=await window.secabDesktop?.scanSimpleSyncFolder();if(!r?.ok)return alert(r?.error||'Dossier indisponible');const merged=mergeIncomingRecords(allRecords||records,r.records||[]);setRecords(merged.records);setSimpleSync(r.config||{});alert(`${merged.created} nouvelle(s), ${merged.updated} mise(s à jour), ${merged.ignored} déjà connue(s), ${merged.conflicts} conflit(s).`)}
  return <section className="card"><h2>Registre EDF / DOE et synchronisation simple Google Drive</h2>
    {IS_DESKTOP&&<div className={`driveStatus ${simpleSync.importFolder?'driveOk':'driveKo'}`}><b>{simpleSync.importFolder?'✓ Dossier Google Drive local configuré':'⚠ Choisissez le dossier A_importer synchronisé par Google Drive'}</b><span>{simpleSync.importFolder||'Exemple : G:\Mon Drive\mesure & amélioration 26\Synchronisation\A_importer'}</span>{simpleSync.lastScan&&<small>Dernier contrôle : {new Date(simpleSync.lastScan).toLocaleString('fr-FR')} · {simpleSync.lastResult}</small>}<div className="actions"><button onClick={chooseSimpleFolder}>Choisir / changer A_importer</button><button onClick={scanSimpleNow} disabled={!simpleSync.importFolder}>Importer maintenant</button></div></div>}
    {IS_DESKTOP&&simpleSync.importFolder&&<div className="syncMonitorGrid"><div><b>Dernier contrôle</b><span>{simpleSyncSummary.lastScan?new Date(simpleSyncSummary.lastScan).toLocaleString('fr-FR'):'En attente'}</span></div><div><b>Dernier résultat</b><span>{simpleSyncSummary.lastResult||'Aucune nouveauté'}</span></div><div><b>Affaires reçues</b><span>{simpleSyncSummary.imported||0}</span></div><div><b>Conflits</b><span>{simpleSyncSummary.conflicts||0}</span></div><div><b>Erreurs</b><span>{simpleSyncSummary.errors||0}</span></div></div>}
    {!IS_DESKTOP&&<div className={`driveStatus ${driveFolderStatus.configured||localStorage.getItem(SAF_FOLDER_KEY)?'driveOk':'driveKo'}`}><b>{driveFolderStatus.configured||localStorage.getItem(SAF_FOLDER_KEY)?'✓ Dossier Google Drive autorisé':'⚠ Dossier Google Drive à sélectionner une seule fois'}</b><span>{driveFolderStatus.name?`Dossier : ${driveFolderStatus.name}`:'Choisissez le dossier partagé A_importer réservé au technicien.'}</span><div className="actions"><button onClick={async()=>{try{const r=await chooseSecabDriveFolder();setDriveFolderStatus?.({checked:true,configured:true,name:r.name||'Dossier Google Drive'});alert('Dossier mémorisé. Les prochaines affaires seront déposées automatiquement.')}catch(e){alert(e.message)}}}>Choisir / changer le dossier Drive</button><button className="secondaryAction" disabled={!(driveFolderStatus.configured||localStorage.getItem(SAF_FOLDER_KEY))} onClick={async()=>{try{await testSecabDriveFolder();alert('Test réussi : le dossier accepte les fichiers SECAB.')}catch(e){alert(e.message)}}}>Tester l’envoi</button></div></div>}
    <details className="driveSettings legacySettings"><summary>Options avancées anciennes (ne pas utiliser)</summary><div className="form"><Field label="URL Web App" value={driveConfig.webAppUrl} onChange={v=>updateDriveConfig({webAppUrl:v})}/><Field label="ID dossier" value={driveConfig.folderId} onChange={v=>updateDriveConfig({folderId:v})}/><Field label="Clé" value={driveConfig.secret} onChange={v=>updateDriveConfig({secret:v})}/></div></details>
    <div className="actions driveActions"><button onClick={expOne}>Exporter l’affaire complète</button><button onClick={expDay}>Exporter secours (.secabday)</button><label className="photoBtn">Importer transfert secours<input type="file" multiple accept=".secabpkg,.secabday,.json,application/json" onChange={imp}/></label><button onClick={csv}>Exporter CSV global</button><button onClick={backup}>Sauvegarde complète</button><label className="photoBtn secondary">Restaurer sauvegarde<input type="file" accept=".secabbackup,application/json" onChange={restore}/></label></div>
    <div className="unlockPanel"><h3>Gestion du verrouillage</h3><p><b>État :</b> {safeActive.validation?.locked?'🔒 Verrouillée terrain':'🔓 Modifiable'}</p>{!IS_DESKTOP&&safeActive.validation?.locked&&<><textarea value={unlockReason} onChange={e=>setUnlockReason(e.target.value)} placeholder="Motif de la demande de réouverture"/><button onClick={requestUnlock}>Demander l’autorisation au responsable</button><label className="photoBtn secondary">Importer l’autorisation du responsable<input type="file" accept=".secabunlock,application/json" onChange={importUnlock}/></label></>}{IS_DESKTOP&&<><label>Affaire à déverrouiller<select value={unlockUuid} onChange={e=>setUnlockUuid(e.target.value)}><option value="">Sélectionner une affaire</option>{activeRecords.map(r=><option key={r.id} value={r.uuid||r.id}>{r.rapport||r.uuid} · {r.codeGdo||r.affaire}</option>)}</select></label><button onClick={authorizeUnlock} disabled={!unlockUuid}>Déverrouiller uniquement cette affaire et générer l’autorisation</button></>}</div>
    <p className="hint">Le format .secabday est un fichier JSON métier lisible par SECAB Couplage Expert Bureau. Il contient les affaires, les mesures, les commentaires et les photos originales.</p>{activeRecords.map(r=><div className="recordRow" key={r.id}><b>{r.isTest?'🧪 TEST · ':''}{r.codeGdo||r.affaire||'Sans affaire'}</b><span>{r.commune}</span><span>{r.rapport||r.uuid}</span><span>{r.date||'Date non renseignée'}</span><span>{r.validation?.locked?'🔒 Verrouillée':r.statut||'Brouillon'}</span><span className={`syncPill ${r.syncState?.status||'local'}`}>{r.syncState?.status==='synced'?'☁ Synchronisée':r.syncState?.status==='pending'?'⏳ En attente':r.syncState?.status==='conflict'?'⚠ Conflit':'💾 Locale'}</span><span>Rév. {r.revisions?.length||0}</span>{IS_DESKTOP&&<button className="danger compactDanger" onClick={()=>moveToTrash(r)}>🗑 Corbeille</button>}</div>)}</section>
}

async function buildPortfolioPdf(m){
  const pdf=await PDFDocument.create(); const font=await pdf.embedFont(StandardFonts.Helvetica), bold=await pdf.embedFont(StandardFonts.HelveticaBold); const logoBytes=await fetch('./secab-logo.jpg').then(r=>r.arrayBuffer()); const logo=await pdf.embedJpg(logoBytes);
  const addPage=()=>{const p=pdf.addPage([595.28,841.89]);const {width,height}=p.getSize();p.drawImage(logo,{x:55,y:height/2-100,width:485,height:190,opacity:.15});return p};
  let page=addPage(), y=790; const text=(t,size=10,b=false)=>{if(y<70){page=addPage();y=790}page.drawText(String(t||'—'),{x:45,y,size,font:b?bold:font,color:rgb(.08,.12,.2)});y-=size+8};
  text('RAPPORT DE CONTRÔLE DES PRISES DE TERRE',17,true); text(`SECAB · Référentiel EDF B13-23`,11,true); y-=10; [['Affaire',m.affaire],['Code GDO',m.codeGdo],['Commune',m.commune],['Type d’ouvrage',m.typeOuvrage],['Configuration',m.terreConfig==='interconnectee'?'Interconnectée':'Séparée'],['Technicien',m.technicien],['Date intervention',m.date],['Rapport généré',new Date().toLocaleString('fr-FR')]].forEach(([a,b])=>text(`${a} : ${b}`)); const c=compute(m); y-=8;text('RÉSULTATS',13,true);text(`RM : ${m.rm||'—'} Ω`);if(m.terreConfig==='interconnectee')text(`RNg : ${m.rng||'—'} Ω`);else {text(`RNi : ${m.rni||'—'} Ω`);text(`RMN : ${m.rmn||'—'} Ω`);text(`Rc : ${fmt(c.rc,3)} Ω`);text(`c = Rc / RM : ${fmt(c.c,4)}`)}text(`Conclusion : ${c.ok?'CONFORME':'NON CONFORME'}`,12,true);if(distanceAlert(m))text(distanceAlert(m),10,true);if(c.mode==='separee')text(couplingAdvice(m),9,false);y-=8;text('DIAGNOSTIC ET SOLUTION',13,true);text(m.diagnosticTerrain||c.diagnostic);const s=ELECTRODES.find(x=>x.id===m.solutionRetenue);const noWork=m.solutionRetenue==='none';text(`Décision : ${noWork?'Aucune intervention — installation existante conservée':(s?.title||'Non renseignée')}`);text(`Matériel : ${noWork?'Aucun':(m.materielReprise||s?.material||'—')}`);
  if(s){try{
    page=addPage();
    page.drawText(`SOLUTION RETENUE - ${s.title}`,{x:45,y:790,size:14,font:bold,color:rgb(.08,.12,.2)});
    const refBytes=await fetch(`./b1323/${s.id}.png`).then(r=>r.arrayBuffer());
    const refImg=await pdf.embedPng(refBytes);
    const refScale=Math.min(430/refImg.width,620/refImg.height);
    page.drawImage(refImg,{x:(595-refImg.width*refScale)/2,y:120,width:refImg.width*refScale,height:refImg.height*refScale});
    page.drawText('Extrait du mémento EDF B13-23 - page 8.',{x:45,y:90,size:9,font});
  }catch{}}

  const originals=[...Object.values(m.measurePhotos||{}).filter(Boolean),...(m.photos||[]),...(m.afterWorkPhoto?[m.afterWorkPhoto]:[]),...(m.reinstatementPhoto?[m.reinstatementPhoto]:[])]; for(const p of originals){ try{await pdf.attach(dataUrlBytes(p.data),p.name||'photo.jpg',{mimeType:p.type||'image/jpeg',description:p.label||p.caption||'Photo originale SECAB',creationDate:new Date(p.lastModified||Date.now())})}catch{} }
  for(const p of originals){try{page=addPage();const bytes=dataUrlBytes(p.data);const img=(p.type||'').includes('png')?await pdf.embedPng(bytes):await pdf.embedJpg(bytes);const scale=Math.min(500/img.width,650/img.height,1);page.drawText(p.label||p.caption||p.name||'Photo',{x:45,y:790,size:14,font:bold});page.drawImage(img,{x:(595-img.width*scale)/2,y:100,width:img.width*scale,height:img.height*scale})}catch{}}
  const bytes=await pdf.save();download(`${safe(m.rapport||m.affaire||m.uuid)}_Portfolio_SECAB.pdf`,bytes,'application/pdf');
}

function Report({m}){ 
  const c=compute(m), sol=estimateSolutions(m).find(s=>s.id===m.solutionRetenue), photos=[...Object.entries(m.measurePhotos||{}).filter(([,p])=>p).map(([k,p])=>({...p,caption:MEASURE_META[k].label})),...(m.photos||[]),...(m.afterWorkPhoto?[{...m.afterWorkPhoto,caption:'Photo après travaux'}]:[]),...(m.reinstatementPhoto?[{...m.reinstatementPhoto,caption:'Photo de la réfection terminée'}]:[])]; 
  return <section className="report card">
    <img className="watermark" src="./secab-logo.jpg"/>
    <div className="reportContent">
      <div className="reportHead reportBlock">
        <div><h2>Rapport de contrôle des prises de terre</h2><p>SECAB · Référentiel EDF B13-23</p></div>
        <div className="actions"><button onClick={()=>window.print()}>Imprimer / PDF</button><button onClick={()=>buildPortfolioPdf(m)}>PDF Portfolio + originaux</button><button onClick={()=>buildWordReport(m)}>Rapport Word</button></div>
      </div>

      <section className="reportBlock">
        <h3>Identification de l’affaire</h3>
        <div className="reportGrid">
          <p><b>Affaire :</b> {m.affaire}</p>
          <p><b>Code GDO :</b> {m.codeGdo}</p>
          <p><b>Commune :</b> {m.commune}</p>
          <p><b>Type d’ouvrage :</b> {m.typeOuvrage}</p>
          <p><b>Configuration :</b> {m.terreConfig==='interconnectee'?'Interconnectée':'Séparée'}</p>
          <p><b>Technicien :</b> {m.technicien||'—'}</p><p><b>Date de l’intervention :</b> {m.date||'—'}</p><p><b>Rapport généré le :</b> {new Date().toLocaleString('fr-FR')}</p>
        </div>
      </section>

      <section className="reportBlock">
        <h3>Mesures et conclusion</h3>
        <table><tbody>
          <tr><td>RM</td><td>{m.rm||'—'} Ω</td></tr>
          {m.terreConfig==='interconnectee'
            ?<tr><td>RNg</td><td>{m.rng||'—'} Ω</td></tr>
            :<><tr><td>RNi</td><td>{m.rni||'—'} Ω</td></tr><tr><td>RMN</td><td>{m.rmn||'—'} Ω</td></tr><tr><td>Rc</td><td>{fmt(c.rc,3)} Ω</td></tr><tr><td>c = Rc / RM</td><td>{fmt(c.c,4)}</td></tr></>}
          <tr><td>Conclusion</td><td><b>{c.ok?'CONFORME':'NON CONFORME'}</b></td></tr>
        </tbody></table>{distanceAlert(m)&&<div className="status ko">⚠ {distanceAlert(m)}</div>}
      </section>

      <section className="reportBlock">
        <h3>Diagnostic</h3>
        <p>{m.diagnosticTerrain||c.diagnostic}</p>{c.mode==='separee'&&<p><b>Amélioration du coefficient :</b> {couplingAdvice(m)}</p>}
      </section>

      <section className="reportBlock solutionReportBlock">
        <h3>Solution retenue</h3>
        {m.solutionRetenue==='none'?<div className="status ok"><h4>Aucune intervention nécessaire</h4><p>Les valeurs sont conformes. L’installation existante est conservée sans création d’une nouvelle prise de terre.</p></div>:sol?<div className="reportSolution">
          <h4>{sol.title}</h4>
          <ReferenceDiagram solutionId={sol.id} title={sol.title}/>
          <p><b>Valeur initiale :</b> {fmt(c.initial)} Ω</p>
          <p><b>Valeur estimée après travaux :</b> {fmt(sol.after)} Ω</p>
          <p><b>Matériel :</b> {sol.material}</p>
          <ol>{sol.steps.map(x=><li key={x}>{x}</li>)}</ol>
          <p className="sourceNote">Schéma reproduit à partir du tableau « Choix de la forme des prises de terre » du mémento EDF B13-23.</p>
        </div>:<p>Non renseignée.</p>}
      </section>

      <section className="reportBlock">
        <h3>Plan d’action prévisionnel — quantités avant travaux</h3>
        <table><tbody>{WORK_TYPES.map(([k,label])=>{const v=workVolume(m.surfaceWorks?.[k]);return v>0?<tr key={k}><td>{label}</td><td>{fmt(v,3)} m³</td></tr>:null})}</tbody></table>
        {!WORK_TYPES.some(([k])=>workVolume(m.surfaceWorks?.[k])>0)&&<p>Aucune quantité prévisionnelle renseignée.</p>}<h3>Quantités réellement réalisées après travaux</h3><table><tbody>{WORK_TYPES.map(([k,label])=>{const v=workVolume(m.finalSurfaceWorks?.[k]);return v>0?<tr key={k}><td>{label}</td><td>{fmt(v,3)} m³</td></tr>:null})}</tbody></table>{!WORK_TYPES.some(([k])=>workVolume(m.finalSurfaceWorks?.[k])>0)&&<p>Aucune quantité finale renseignée.</p>}
      </section>

      <section className="reportBlock">
        <h3>Implantation et analyse foncière</h3>
        {m.implantation?.analysis?.parcels?.length?<><p><b>Solution implantée :</b> {ELECTRODES.find(x=>x.id===m.implantation.selectedSolution)?.title||'—'}</p><p><b>Orientation :</b> {m.implantation.orientation||0}°</p><p><b>Parcelles traversées :</b> {m.implantation.analysis.parcels.map(x=>`${x.id}${x.lengthM?` (${x.lengthM} m)`:''}`).join(', ')}</p><p><b>Convention :</b> {m.implantation.analysis.convention}</p><p>{m.implantation.analysis.ruleText}</p></>:<p>Plan d’implantation non renseigné.</p>}
      </section>

      <section className="reportBlock photosReportBlock">
        <h3>Photos et pièces justificatives</h3>
        <div className="reportPhotos">{photos.map((p,i)=><figure key={i}><img src={p.data}/><figcaption>{p.caption||p.label||p.name}<br/><button onClick={()=>download(p.name||`photo-${i+1}.jpg`,p.data)}>Extraire l’original</button></figcaption></figure>)}</div>
        <p className="hint">Le bouton « PDF Portfolio + originaux » joint les fichiers photo originaux au PDF sans recompression.</p>
      </section>
    </div>
  </section> 
}

createRoot(document.getElementById('root')).render(<ErrorBoundary name="application"><App/></ErrorBoundary>);
