const SECAB_INDEX_NAME = 'SECAB_index.json';

function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const expected = PropertiesService.getScriptProperties().getProperty('SECAB_SECRET');
    if (!expected || body.secret !== expected) return json({ok:false,error:'Clé SECAB invalide'});
    const folder = DriveApp.getFolderById(body.folderId);
    if (body.action === 'push') return json(pushRecords(folder, body.records || []));
    if (body.action === 'pull') return json(pullRecords(folder));
    if (body.action === 'trashRecord') return json(trashRecord(folder, body.uuid, body.record));
    if (body.action === 'restoreRecord') return json(restoreRecord(folder, body.uuid, body.record));
    if (body.action === 'deleteRecord') return json(deleteRecord(folder, body.uuid));
    if (body.action === 'ping') return json({ok:true,folder:folder.getName()});
    if (body.action === 'unlockRequest') return json(saveControlFile(folder, 'unlock-requests', body.request.uuid + '.json', body.request));
    if (body.action === 'unlockAuthorize') return json(saveControlFile(folder, 'unlock-authorizations', body.authorization.uuid + '.json', body.authorization));
    if (body.action === 'listUnlockRequests') return json(listControlFiles(folder, 'unlock-requests'));
    if (body.action === 'listUnlockAuthorizations') return json(listControlFiles(folder, 'unlock-authorizations'));
    return json({ok:false,error:'Action inconnue'});
  } catch (err) { return json({ok:false,error:String(err && err.message || err)}); }
}

function pushRecords(folder, records) {
  const lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    let created=0, updated=0, unchanged=0, conflicts=0;
    const index = loadIndex(folder);
    records.forEach(pkg => {
      const uuid = pkg.uuid || (pkg.record && (pkg.record.uuid || pkg.record.id));
      if (!uuid) return;
      const name = uuid + '.secabpkg';
      const incomingUpdated = String((pkg.record&&pkg.record.updatedAt)||pkg.exportedAt||'');
      const known=index[uuid];
      if(known&&String(known.updatedAt||'')>incomingUpdated){conflicts++;return;}
      const content = JSON.stringify(pkg);
      const hash = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, content));
      const files = folder.getFilesByName(name);
      if (files.hasNext()) {
        const file = files.next();
        const oldHash = file.getDescription() || '';
        if (oldHash === hash) unchanged++; else { file.setContent(content); file.setDescription(hash); updated++; }
        while (files.hasNext()) files.next().setTrashed(true); // nettoyage des anciens doublons éventuels
        index[uuid] = makeIndexRow(pkg,file.getId(),hash);
      } else {
        const file = folder.createFile(name,content,MimeType.PLAIN_TEXT); file.setDescription(hash); created++;
        index[uuid] = makeIndexRow(pkg,file.getId(),hash);
      }
    });
    saveIndex(folder,index);
    return {ok:true,created,updated,unchanged,conflicts,total:Object.keys(index).length};
  } finally { lock.releaseLock(); }
}

function pullRecords(folder) {
  const records=[]; const files=folder.getFiles();
  while(files.hasNext()){
    const f=files.next(); if(!f.getName().endsWith('.secabpkg')) continue;
    try{ records.push(JSON.parse(f.getBlob().getDataAsString('UTF-8'))); }catch(e){}
  }
  return {ok:true,records,count:records.length};
}
function makeIndexRow(pkg,fileId,hash){ const r=pkg.record||{}; return {uuid:pkg.uuid||r.uuid||r.id,fileId,hash,affaire:r.affaire||'',rapport:r.rapport||'',commune:r.commune||'',statut:r.statut||'',updatedAt:r.updatedAt||pkg.exportedAt||new Date().toISOString()}; }
function loadIndex(folder){ const it=folder.getFilesByName(SECAB_INDEX_NAME); if(!it.hasNext())return {}; try{return JSON.parse(it.next().getBlob().getDataAsString('UTF-8'))||{}}catch(e){return {}} }
function saveIndex(folder,index){ const text=JSON.stringify(index,null,2); const it=folder.getFilesByName(SECAB_INDEX_NAME); if(it.hasNext()){const f=it.next();f.setContent(text);while(it.hasNext())it.next().setTrashed(true)}else folder.createFile(SECAB_INDEX_NAME,text,MimeType.PLAIN_TEXT); }
function json(v){ return ContentService.createTextOutput(JSON.stringify(v)).setMimeType(ContentService.MimeType.JSON); }


function getOrCreateSubfolder(parent,name){ const it=parent.getFoldersByName(name); return it.hasNext()?it.next():parent.createFolder(name); }
function saveControlFile(parent,sub,name,obj){ const folder=getOrCreateSubfolder(parent,sub); const text=JSON.stringify(obj,null,2); const it=folder.getFilesByName(name); if(it.hasNext()){const f=it.next();f.setContent(text);while(it.hasNext())it.next().setTrashed(true);return {ok:true,updated:true,fileId:f.getId()}} const f=folder.createFile(name,text,MimeType.PLAIN_TEXT);return {ok:true,created:true,fileId:f.getId()}; }
function listControlFiles(parent,sub){ const folder=getOrCreateSubfolder(parent,sub),out=[],it=folder.getFiles();while(it.hasNext()){const f=it.next();try{out.push(JSON.parse(f.getBlob().getDataAsString('UTF-8')))}catch(e){}}return {ok:true,records:out,count:out.length}; }

function trashRecord(folder, uuid, pkg) {
  if (!uuid) return {ok:false,error:'UUID manquant'};
  const name = uuid + '.secabpkg';
  const it = folder.getFilesByName(name);
  if (it.hasNext()) {
    const f=it.next();
    if(pkg) f.setContent(JSON.stringify(pkg));
    f.setDescription('SECAB_TRASHED');
    while(it.hasNext()) it.next().setTrashed(true);
  }
  const index=loadIndex(folder);
  if(index[uuid]) { index[uuid].deletedAt=(pkg&&pkg.record&&pkg.record.deletedAt)||new Date().toISOString(); index[uuid].trashed=true; }
  saveIndex(folder,index);
  return {ok:true,uuid,trashed:true};
}
function restoreRecord(folder, uuid, pkg) {
  if (!uuid || !pkg) return {ok:false,error:'Données de restauration incomplètes'};
  const name=uuid+'.secabpkg', text=JSON.stringify(pkg), it=folder.getFilesByName(name);
  let f;
  if(it.hasNext()){f=it.next();f.setContent(text);f.setDescription('');while(it.hasNext())it.next().setTrashed(true)}else f=folder.createFile(name,text,MimeType.PLAIN_TEXT);
  const index=loadIndex(folder); index[uuid]=makeIndexRow(pkg,f.getId(),''); delete index[uuid].deletedAt; delete index[uuid].trashed; saveIndex(folder,index);
  return {ok:true,uuid,restored:true};
}
function deleteRecord(folder, uuid) {
  if (!uuid) return {ok:false,error:'UUID manquant'};
  const it=folder.getFilesByName(uuid+'.secabpkg'); while(it.hasNext())it.next().setTrashed(true);
  const index=loadIndex(folder); delete index[uuid]; saveIndex(folder,index);
  return {ok:true,uuid,deleted:true};
}
