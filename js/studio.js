import {confirmAction,exactNameAction,textEntry} from './app-dialogs.js';
import {claimProfileTab,clearOnlyCurrentToken,requireSharedBackend} from './profile-session-ownership.js';
import {makeRealmCards} from './realm-gallery.js';
import {mentionQuery,mentionCandidates,insertMention,sceneReferenceQuery,sceneReferenceCandidates,insertSceneReference,activeReferenceQuery} from './chat-mentions.js';
import {collectionOf} from './scene-collections.js';
import {renderChatAttachment,ensureChatMediaViewer} from './chat-attachments.js';
import {compactMediaPlayer,makeVideoPoster} from './compact-media-player.js';
import {typeRobotReply} from './robot-typing.js';
import {atChatBottom,chatNextPage,chatTimeline} from './chat-timeline.js';
import {chooseDroppedMediaAction} from './media-drop-dialog.js';
import {ROBOT_DEBUG_ALL_KEY,robotDebugVisible,setRobotDebug,readDebugSelection} from './robot-debug.js';
import * as THREE from 'three';
import {SceneEditor} from './editor.js';
import {captureRobotView,captureRobotPortrait,robotHeadCameraPose} from './robots.js';
import {stitchRobotPanorama,panoramaMode} from './robot-panorama.js';
import {captureRobotWideSurvey,WIDE_EYE_FOV} from './robot-wide-eye.js';
import {initRobotBrains,runRobotVisualSearch,emitBrainTrace,rememberRobotObservationFrame,latestRobotObservationFrame} from './robot-brains.js';
import {parseAiChatCommand,safeAiFileName} from './ai-chat-command.js';
import {observationPlan,scanSummary} from './robot-observation.js';
import {observationTarget,matchesObservationTarget,pickTargetViews} from './target-view-filter.js';
import {readPreferences,updatePreferences,applyPreferences,themePalette,THEME_PRESETS,uiScalePercent,safeFontName,exportRoomTranscript,shouldGroupMessages} from './preferences.js';
import {playCue,primeAudio} from './audio-cues.js';
import {RobotSpeech} from './robot-speech.js';
import {installRobotComicBubbles} from './robot-comic-bubbles.js';
import {ENVIRONMENT_DEFAULTS,normalizeEnvironment} from './scene-environment.js';
import {createRoomAutosave} from './room-settings-autosave.js';
import {initCameraBookmarks} from './camera-bookmarks.js';
import {initExtendedSettings} from './settings-extended.js';
import {initRobotRoutines} from './robot-routines.js';
import {initRobotAutonomy} from './robot-autonomy.js';
import {groupBoxCleanupInstruction} from './robot-group-cleanup.js';
import {chatConstructionInstruction} from './robot-autonomy-policy.js';
import {cityTeamIntent} from './robot-city-team.js';
import {initRobotLife} from './robot-life.js';
import {ROBOT_PATH_ALL_KEY,robotPathVisible,setRobotPath,readPathSelection} from './robot-debug.js';

const $=id=>document.getElementById(id);
const random=()=>crypto.randomUUID();
const tab=sessionStorage.getItem('solvi-tab')||random();sessionStorage.setItem('solvi-tab',tab);
// Detect duplicated tabs that copied sessionStorage; server still enforces token rotation.
const pageNonce=random();let tabChannel=null;
function establishTabChannel(uid){
  tabChannel?.close();tabChannel=null;
  if(!('BroadcastChannel' in window))return;
  // Most recently authenticated tab takes ownership. Never let a stale tab
  // send ACTIVE back to evict a fresh login (the old handshake did just that).
  tabChannel=claimProfileTab(uid,pageNonce,window.BroadcastChannel,()=>{
    if(auth)needSignIn('This profile was opened in another browser tab.',{preserveSharedProfile:true});
  });
}

let recordStream=null,recorder=null,recKind=null,recTimer=null;
let pending=[],me=null,auth=null,online=false,modelIds=[],adminToken=null,adminExpiresAt=0;
let chatVisibleLimit=180;let cachedMessages=[],chatSignature='',lastBubbleEntry=null;let renderingChat=false,followChat=true;let chatEpoch=0,chatLoadSerial=0,chatClearingRoom=null;
function invalidateChatRoom(room,{dropTraces=false}={}){
 chatEpoch++;chatLoadSerial++;chatSignature='';chatVisibleLimit=180;cachedMessages=[];lastBubbleEntry=null;initialRoomLoads.delete(room);
 if(dropTraces){for(let i=localBrainTrace.length-1;i>=0;i--)if(localBrainTrace[i].room===room)localBrainTrace.splice(i,1);roomActivities.delete(room);}
 if(room===activeRoom){releaseChatAttachments();$('chatFeed').replaceChildren();updateChatPageDown();}
}
let chatAttachmentObserver=null;const chatAttachmentCache=new Map();
const roomActivities=new Map();const chatMediaURLs=new Set();const sharedPortraits=new Map();
const chatClearCutoffs=new Map();
function clearPortraitCache(){for(const value of sharedPortraits.values())if(value.url)URL.revokeObjectURL(value.url);sharedPortraits.clear();}
const runningRobotTasks=new Map();const localBrainTrace=[];const initialRoomLoads=new Set();
let activeRoom=localStorage.getItem('solvi-last-realm')||sessionStorage.getItem('solvi-room')||'main';window.solviRoom=activeRoom;window.solviRoomPolicy={objects:'open',robots:'open',physics:0};let sessionPrompt=false;
let robotSpeech=null;let suppressRobotSpeech=false;let currentlySpeakingRobot='';
const robotDebugAllowed=id=>robotDebugVisible(id,sessionStorage);
const debugRobotSelected=()=>window.solviEditor?.selected?.userData.editorKind==='robot'?window.solviEditor.selected.userData.editorId:null;
function syncRobotDebugUI(){
 const id=debugRobotSelected(),box=$('debugSelectedRobot');if(!box)return;
 box.disabled=!id;box.checked=!!id&&readDebugSelection(sessionStorage).has(id);
 const all=$('debugAllRobots');if(all)all.checked=sessionStorage.getItem(ROBOT_DEBUG_ALL_KEY)==='1';const path=$('pathSelectedRobot');if(path){path.disabled=!id;path.checked=!!id&&readPathSelection(sessionStorage).has(id);}
}

const toast=text=>{const t=$('toast');t.textContent=text;t.hidden=false;clearTimeout(toast.timer);toast.timer=setTimeout(()=>t.hidden=true,5200);};
const show=(id,yes=true)=>{$(id).hidden=!yes;};

function clearAdminSession(){
 const wasAdmin=!!adminToken;adminToken=null;adminExpiresAt=0;
 refreshProfileAdminUI();if(wasAdmin)window.dispatchEvent(new Event('solvi:admin-changed'));
}
function activeAdminToken(){
 if(adminToken&&Date.now()>=adminExpiresAt){clearAdminSession();return null;}
 return adminToken;
}
function refreshProfileAdminUI(){
 const section=$('profileAdminSection');if(!section)return;
 section.hidden=!me||!auth;const active=!!adminToken&&Date.now()<adminExpiresAt;
 $('profileAdminLoginRow').hidden=active;$('profileAdminActions').hidden=!active;
 $('profileAdminBadge').textContent=active?'Administrator':'Standard account';
 $('profileAdminBadge').classList.toggle('active',active);const chatAdmin=$('adminChatControls');if(chatAdmin)chatAdmin.hidden=!active;
 if(active)$('profileAdminStatus').textContent='Admin rights active across SOLVI in this tab until session expiry or Lock Admin.';
 else if(!$('profileAdminStatus').dataset.error)$('profileAdminStatus').textContent='Administrator password required for server-wide operations.';
}
async function unlockAdmin(password){
 if(!auth||!me)throw Error('Sign in to your SOLVI profile first.');
 if(!password)throw Error('Enter the separate administrator password.');
 const data=await api.req('/api/admin/login',{method:'POST',body:JSON.stringify({password})});
 if(typeof data.token!=='string'||!data.token)throw Error('Invalid administrator session response.');
 adminToken=data.token;
 adminExpiresAt=Date.now()+Math.max(1,Math.min(1800,Number(data.expires_in)||1800))*1000;
 $('profileAdminStatus').dataset.error='';refreshProfileAdminUI();
 window.dispatchEvent(new Event('solvi:admin-changed'));
 return true;
}
async function lockAdmin(){
 const token=activeAdminToken();let error='';
 if(token){try{await api.req('/api/admin/logout',{method:'POST',headers:{'X-Solvi-Admin':token},body:'{}'});}catch(e){error='Server revocation could not be confirmed: '+e.message;}}
 clearAdminSession();$('profileAdminPassword').value='';
 $('profileAdminStatus').dataset.error=error?'1':'';
 $('profileAdminStatus').textContent=error||'Administrator access locked. Normal profile remains signed in.';
}

const stored=()=>{try{return JSON.parse(localStorage.getItem('solvi-profile')||'null');}catch{return null;}};
const saveLocal=(o)=>localStorage.setItem('solvi-profile',JSON.stringify(o));
function needSignIn(message='Session expired. Sign in to continue.',{preserveSharedProfile=false}={}){
  if(sessionPrompt)return;
  sessionPrompt=true;
  const activeToken=auth?.token;
  const saved=stored();
  const {profile:previous,changed}=clearOnlyCurrentToken(saved,activeToken);
  // localStorage is shared between tabs. An old tab must not erase the newer
  // tab's token after that tab has successfully taken over the profile.
  if(changed&&!preserveSharedProfile)saveLocal(previous);
  tabChannel?.close();tabChannel=null;
  auth=null;me=null;$('profileLogout').hidden=true;clearAdminSession();clearPortraitCache();releaseChatAttachments();
  window.dispatchEvent(new Event('solvi:session-lost'));
  fillProfile(previous);
  $('profileBackdrop').classList.remove('profile-drawer-mode');$('profileStatus').textContent=message+' Enter your name and press Save / Sign in to reconnect.';
  show('profileBackdrop',true);
  $('profileName').focus();
  $('chatStatus').textContent='Sign-in required before sending messages.';
  $('backendLabel').textContent='Session expired · sign in';
  toast(message);
}
const api={
 online:false,
 auth:()=>auth?{token:auth.token,tab,profile:me}:null,
 async req(url,options={}){
  const headers={...(options.body instanceof FormData?{}:{'Content-Type':'application/json'}),...(options.headers||{})};
  if(auth?.token)headers.Authorization='Bearer '+auth.token;
  const sessionAdmin=activeAdminToken();
  if(sessionAdmin&&url.startsWith('/api/'))headers['X-Solvi-Admin']=sessionAdmin;
  headers['X-Solvi-Tab']=tab;
  if(['/api/models','/api/chat','/api/robots/react','/api/robots/discussion/step','/api/robots/discussion/start','/api/robots/scenario','/api/robots/vision-reply','/api/robots/perception/start','/api/robots/perception/complete','/api/robots/autonomy/plan','/api/robots/autonomy/design','/api/ai/vision','/api/ai/assist','/api/ai/analyze-logs','/api/ai/key-status'].includes(url.split('?')[0])){
    const key=sessionStorage.getItem('solvi-meta-session-key');if(key)headers['X-Solvi-Model-Key']=key;
  }
  const res=await fetch(url,{...options,headers,cache:'no-store'});
  const data=await res.json().catch(()=>({error:'Invalid server response'}));
  if(!res.ok){if((res.status===401||(res.status===409&&/active (?:in another|session|tab)|session.*(?:expired|conflict)|signed in elsewhere/i.test(data.error||'')))&&auth)needSignIn(data.error||'Session expired or active in another window.');
    if(res.status===403&&url.includes('/api/admin/stats')){clearAdminSession();$('adminStats').textContent='Admin session expired. Unlock from Profile again.';}
    const planError=url.split('?')[0]==='/api/robots/autonomy/plan';
    const message=planError?[data.error,data.detail,data.failure_code,data.failure_stage?`stage: ${data.failure_stage}`:null,data.remedy,data.retry_after_seconds?`Retry after ${data.retry_after_seconds}s`:null].filter(Boolean).join(' · '):data.error;
    const failure=new Error(message||`${res.status} ${res.statusText}`);failure.status=res.status;failure.failureCode=String(data.failure_code||'');failure.retryAfterSeconds=Number(data.retry_after_seconds)||0;throw failure;}
  return data;
 },
 async mediaBlobInfo(id){if(!auth)throw Error('Sign in to view media');const res=await fetch(`/api/media/${encodeURIComponent(id)}`,{headers:{Authorization:'Bearer '+auth.token,'X-Solvi-Tab':tab}});if([401,409].includes(res.status))needSignIn('Media session expired');if(!res.ok)throw Error('Media unavailable');const blob=await res.blob();return {id,url:URL.createObjectURL(blob),mime:blob.type,name:decodeURIComponent(res.headers.get('X-Solvi-File-Name')||''),blob};},
 async mediaBlob(id){
  if(!id)return '';const key=String(id),existing=sharedPortraits.get(key);if(existing)return existing.promise;
  const item={url:null,promise:null};item.promise=this.mediaBlobInfo(key).then(info=>{item.url=info.url;return info.url;}).catch(e=>{if(sharedPortraits.get(key)===item)sharedPortraits.delete(key);throw e;});
  sharedPortraits.set(key,item);return item.promise;
 }
};
window.solviAPI=api;
// One short-lived administrator session is shared by Profile, Realms, Libraries and Settings.
window.solviLibraryAdminToken=activeAdminToken;
window.solviIsAdmin=()=>Boolean(activeAdminToken());
window.solviOpenAdminProfile=()=>{
 $('profileButton').click();
 $('profileAdminPassword').focus();
};
function profileFields(){return {name:$('profileName').value.trim(),email:$('profileEmail').value.trim(),bio:$('profileBio').value.trim(),links:$('profileLinks').value.trim(),color:$('profileColor').value};}
function fillProfile(o){$('profileName').value=o?.name||'';$('profileEmail').value=o?.email||'';$('profileBio').value=o?.bio||'';$('profileLinks').value=o?.links||'';$('profileColor').value=o?.color||'#69c5e5';$('profileIdentity').textContent=o?.id||'New profile';}
async function checkBackend(){
 const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),6500);
 try{
  const res=await fetch('/api/health',{cache:'no-store',signal:controller.signal});
  if(!res.ok)throw Error('Health check HTTP '+res.status);
  const data=await res.json();online=!!data.backend;api.online=online;
  $('backendLabel').textContent=online?`Backend connected · AI ${data.ai?'configured':'key missing'}`:'Backend not available';
 }catch(error){
  online=false;api.online=false;
  $('backendLabel').textContent=requireSharedBackend(location.hostname)?'Backend unavailable · retry sign-in':'Local demo · backend not enabled';
 }finally{clearTimeout(timeout);}
 return online;
}
async function begin(){const p=stored();fillProfile(p);await checkBackend();
 if(!p?.name){$('profileLogout').hidden=true;$('profileBackdrop').classList.remove('profile-drawer-mode');show('profileBackdrop',true);$('profileName').focus();return;}
 if(!online){
  if(requireSharedBackend(location.hostname)){
   $('profileBackdrop').classList.remove('profile-drawer-mode');show('profileBackdrop',true);
   $('profileStatus').textContent='The SOLVI backend is temporarily unavailable. Your stored profile has not changed. Press Save / Sign in to retry the connection.';
   return;
  }
  me=p;show('profileBackdrop',false);show('chatPanel',true);identity();window.dispatchEvent(new CustomEvent('solvi:scene-ready'));return;
 }
 if(p.token){auth={token:p.token};try{const out=await api.req('/api/me');me=out.user;identity();await afterLogin();return;}catch(e){toast(e.message);}}
 $('profileLogout').hidden=true;$('profileBackdrop').classList.remove('profile-drawer-mode');show('profileBackdrop',true);$('profileStatus').textContent='Reconnect or take over this profile to continue. Export profile keeps a backup of your recovery key.';
}
function identity(){const text=me?.name||'Guest';$('profilePanelTitle').textContent=text;$('profilePanelNote').textContent='Profile';$('profileButton').textContent=text.split(/\s+/).slice(0,2).map(x=>x[0]).join('').toUpperCase()||'?';$('profilePhotoBadge').textContent=$('profileButton').textContent;$('profileButton').title='Profile · '+text;
 if(me?.avatar?.startsWith('data:image/')){for(const id of ['profilePhotoBadge','profileButton']){const el=$(id);el.replaceChildren();const img=document.createElement('img');img.src=me.avatar;img.alt='';el.append(img);}}
 if(me?.avatar&&online&&auth){api.mediaBlob(me.avatar).then(url=>{if(!me||!document.getElementById('profilePhotoBadge'))return;for(const id of ['profilePhotoBadge','profileButton']){const el=$(id);el.replaceChildren();const img=document.createElement('img');img.src=url;img.alt='';img.style.cssText='width:100%;height:100%;object-fit:cover;border-radius:50%';el.append(img);}}).catch(()=>{});}
 if(me?.intro&&online&&auth){api.mediaBlob(me.intro).then(url=>{if(me?.intro){$('introPreview').src=url;$('introPreview').hidden=false;const badge=$('profilePhotoBadge');badge.replaceChildren();const photo=document.createElement('img');photo.src=url;photo.alt='Profile animated GIF';badge.append(photo);}}).catch(()=>{});}
 $('profileLogout').hidden=!me;$('profileIdentity').textContent=me?.id||'Local demo profile';$('composerName').textContent=text;refreshProfileAdminUI();}
async function afterLogin(){
 sessionPrompt=false;show('profileBackdrop',false);show('chatPanel',true);identity();establishTabChannel(me.id);
 // Never block sign-in or occupy a Flask worker querying Meta's remote model
 // catalog (which can take 65 seconds). Model checks remain in Settings.
 const modelSelect=$('modelSelect');modelSelect.replaceChildren(new Option('World chat · people',''));
 modelSelect.hidden=true;modelSelect.disabled=false;modelSelect.value='';
 $('chatStatus').textContent='World chat available. Configure or check Meta models in Settings.';
 if(!auth||!me)return; // A server rejection may have invalidated this session.
 const remembered=localStorage.getItem('solvi-last-realm-'+me.id);if(remembered)activeRoom=remembered;
 try{
  await configureRooms();
  if(!auth||!me)return;
  // Room choice must precede WebSocket authentication.
  window.dispatchEvent(new CustomEvent('solvi:authenticated'));
  try{await loadWorldSettings();}catch(error){toast('World settings unavailable: '+error.message);}
 }catch(error){
  // A room-list/UI error must not strand the user on a blank canvas after login.
  toast('Room setup incomplete; loading available scene: '+error.message);
  window.dispatchEvent(new CustomEvent('solvi:authenticated'));
 }finally{
  if(auth&&me){
   window.dispatchEvent(new CustomEvent('solvi:scene-ready'));
   void loadMessages();
  }
 }
}
let profileSubmitBusy=false;
async function submitProfile(){
 if(profileSubmitBusy)return;
 const fields=profileFields();if(!fields.name){$('profileStatus').textContent='Name is required';return;}
 profileSubmitBusy=true;const button=$('saveProfile');button.disabled=true;
 $('profileStatus').textContent='Connecting to SOLVI…';
 try{
  if(!online){
   await checkBackend(); // Transient backend delay must not silently create an offline profile.
   if(!online&&requireSharedBackend(location.hostname)){
    $('profileStatus').textContent='SOLVI backend is unavailable. Your profile is unchanged. Check the connection and press Save / Sign in to retry.';
    return;
   }
  }
  if(!online){sessionPrompt=false;me={...fields,id:me?.id||random(),avatar:me?.avatar||''};saveLocal(me);show('profileBackdrop',false);show('chatPanel',true);identity();window.dispatchEvent(new CustomEvent('solvi:scene-ready'));return;}
  const previous=stored();
  if(!auth||!me){
   const data=await api.req('/api/onboard',{method:'POST',body:JSON.stringify({...fields,id:previous?.recovery?previous.id:undefined,recovery:previous?.recovery||undefined,tab})});
   if(!data?.token||!data?.user?.id)throw Error('Invalid profile response from server.');
   auth={token:data.token};me=data.user;saveLocal({...me,token:data.token,recovery:data.recovery||previous?.recovery});
   await afterLogin();
  }else{
   const data=await api.req('/api/profile',{method:'PUT',body:JSON.stringify({...fields,avatar:me.avatar||''})});
   me=data.user;saveLocal({...stored(),...me});show('profileBackdrop',false);identity();
  }
 }catch(error){
  const recoveryHint=/recovery key/i.test(error.message)?' Import your saved SOLVI profile backup to recover the original account.':'';
  $('profileStatus').textContent='Sign-in failed: '+error.message+recoveryHint;
  show('profileBackdrop',true);
 }finally{profileSubmitBusy=false;button.disabled=false;}
}
function safeTime(t){const d=new Date(t||Date.now());return isNaN(+d)?'':d.toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});}
async function bubble(entry){
 const renderEpoch=chatEpoch;const roomAtBubble=activeRoom;const feed=$('chatFeed');const role=entry.role==='assistant'?'assistant':'user';
 const mine=role==='user'&&(entry.user_id===me?.id||(!entry.user_id&&entry.speaker===me?.name));
 const previous=lastBubbleEntry;
 let wrap=feed.lastElementChild, panel=wrap?.querySelector('.chat-bubble');
 const group=!entry.isBrainTrace&&!previous?.isBrainTrace&&wrap&&shouldGroupMessages(previous,entry,readPreferences().group)&&wrap.classList.contains(mine?'mine':'theirs');
 if(!group){
  wrap=document.createElement('article');wrap.className='chat-row '+(mine?'mine':'theirs');
  if(role==='assistant'&&!renderingChat&&!entry.isBrainTrace)wrap.classList.add('robot-bubble-enter');
  wrap.dataset.messageId=entry.id||'';
  // Robot replies have their own stable visual hue, never the human command issuer's color.
  const speakerColor=role==='assistant'?null:(entry.speaker_color||(mine?me?.color:null));
  if(/^#[0-9a-fA-F]{6}$/.test(speakerColor||''))wrap.style.setProperty('--speaker-accent',speakerColor);
  else if(role==='assistant'){const hue=Array.from(entry.speaker||'Robot').reduce((v,c)=>(v*31+c.charCodeAt(0))%360,17);wrap.style.setProperty('--speaker-accent',`hsl(${hue} 65% 60%)`);}
  const pic=document.createElement('span');pic.className='chat-avatar';pic.textContent=(entry.speaker||(role==='assistant'?'AI':me?.name)||'?').slice(0,2).toUpperCase();
  if(role==='assistant'){pic.title='Open robot Brains and capture portrait';pic.tabIndex=0;pic.setAttribute('role','button');
    const open=()=>{const robot=window.solviEditor?.items?.find(o=>o.userData.editorKind==='robot'&&o.name===entry.speaker);if(robot){window.solviEditor.select(robot);window.dispatchEvent(new CustomEvent('solvi:open-brains'));}};
    pic.addEventListener('click',open);pic.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open();}});
  }else if(mine){pic.title='Open profile to take a 3D avatar headshot';pic.tabIndex=0;pic.setAttribute('role','button');
    pic.addEventListener('click',()=>$('profileButton').click());pic.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();$('profileButton').click();}});}
  panel=document.createElement('div');panel.className='chat-bubble';const meta=document.createElement('div');meta.className='chat-meta';
  const name=document.createElement('strong');name.textContent=role==='assistant'?(entry.speaker||entry.model||'Meta Model API'):(entry.speaker||me?.name||'Guest');
  const date=document.createElement('time');date.textContent=safeTime(entry.created);meta.append(name,date);panel.append(meta);
  const robotPortrait=role==='assistant'?window.solviEditor?.items?.find(o=>o.userData.editorKind==='robot'&&o.name===entry.speaker)?.userData.robotBrain?.portrait:null;
  if((robotPortrait||entry.avatar)&&online&&auth){api.mediaBlob(robotPortrait||entry.avatar).then(url=>{if(renderEpoch!==chatEpoch||roomAtBubble!==activeRoom||!pic.isConnected)return;pic.textContent='';const img=document.createElement('img');img.src=url;img.alt='';img.className='chat-profile-image';pic.append(img);}).catch(()=>{});}
  if(entry.isBrainTrace)wrap.classList.add('brain-trace');
  wrap.append(pic,panel);feed.append(wrap);
 }else{panel.querySelector('time').textContent=safeTime(entry.created);}
 const content=document.createElement('div');content.className='chat-body chat-message-item';content.dataset.messageId=entry.id||'';content.textContent=entry.text||'';panel.append(content);
 // Render the stable $[name](UUID) wire token as a legible scene-object chip.
 // Keep the original entry.text intact for the authenticated server parser.
 if(role==='user'&&/\$\[[^\]]+\]\([0-9a-f-]{36}\)/i.test(entry.text||'')){
  const pattern=/\$\[([^\]\n]{1,90})\]\(([0-9a-f-]{36})\)/gi;
  const fragment=document.createDocumentFragment();let last=0,match;
  while((match=pattern.exec(entry.text||''))){
   fragment.append(document.createTextNode(entry.text.slice(last,match.index)));
   const object=window.solviEditor?.items?.find(o=>o.userData?.editorId?.toLowerCase()===match[2].toLowerCase()&&o.name.toLowerCase()===match[1].toLowerCase());
   const chip=document.createElement('button');chip.type='button';chip.className='chat-object-ref';chip.textContent='$'+match[1];
   chip.title=object?'Select this object in the current realm':'Object is not loaded in the current realm';chip.disabled=!object;
   if(object)chip.onclick=()=>window.solviEditor?.select(object);
   fragment.append(chip);last=pattern.lastIndex;
  }
  fragment.append(document.createTextNode((entry.text||'').slice(last)));content.replaceChildren(fragment);
 }
 if(role==='assistant'&&entry.speaker!=='Meta AI'&&!renderingChat&&!entry.isBrainTrace&&(!entry.media||(Array.isArray(entry.media)?entry.media.length===0:entry.media==='[]')))typeRobotReply(content,entry.text||'',{active:()=>renderEpoch===chatEpoch&&roomAtBubble===activeRoom,onProgress:()=>{if(followChat)scrollChatToLatest();}});
 const marker=String(entry.text||'').match(/#bookmark=([0-9a-f-]{36})/i);
 if(marker){const teleport=document.createElement('button');teleport.type='button';teleport.className='chat-bookmark-teleport';teleport.textContent='Teleport to camera view';teleport.onclick=()=>window.dispatchEvent(new CustomEvent('solvi:bookmark-teleport',{detail:{id:marker[1]}}));content.append(document.createTextNode(' '),teleport);}

 let mids=[];try{mids=typeof entry.media==='string'?JSON.parse(entry.media):entry.media||[];}catch{}
 const mediaContainer=mids.length>1?document.createElement('div'):panel;
 if(mids.length>1){mediaContainer.className='chat-media-grid';mediaContainer.setAttribute('aria-label',mids.length+' attachments');panel.append(mediaContainer);}
 const slots=[];
 for(const [index,id] of mids.entries()){
  const slot=document.createElement('div');slot.className='chat-attachment';slot.dataset.mediaId=id;slot.textContent='Loading attachment…';mediaContainer.append(slot);slots.push(slot);
  if(online&&auth)observeChatAttachment(slot,()=>chatMediaInfo(id).then(info=>{
    if(!slot.isConnected||roomAtBubble!==activeRoom||renderEpoch!==chatEpoch)return;
    if(info.url)chatMediaURLs.add(info.url);
    renderChatAttachment(slot,info,detail=>ensureChatMediaViewer().showFile(detail),{addToScene:info=>addChatMediaToScene({...info,author:entry.speaker,created:entry.created}),deleteMedia:(info.user_id===me?.id||window.solviIsAdmin?.())?async(info,slot)=>{if(!await confirmAction('Permanently delete this uploaded media? Chat messages referencing it will lose the attachment. This cannot be undone.',{title:'Delete media',confirmLabel:'Delete',danger:true}))return;try{await api.req('/api/media/'+encodeURIComponent(info.id),{method:'DELETE'});document.querySelectorAll('#chatFeed [data-media-id]').forEach(el=>{if(el.dataset.mediaId===String(info.id)){el.querySelector('.chat-player')?.dispose?.();el.textContent='Attachment deleted';}});chatAttachmentCache.delete(String(info.id));toast('Media deleted');}catch(error){toast(error.message);}}:undefined});
    // A robot 360/180 scan includes the stitched panorama plus its source
    // frames. Keep the large panorama visible but collapse its camera frames.
    if(index===0&&role==='assistant'&&mids.length>=4&&/^robot-panorama-(?:180|360)/i.test(info.name||'')){
      mediaContainer.classList.add('chat-panorama-attachment');
      const details=document.createElement('details');details.className='chat-camera-source-frames';
      const summary=document.createElement('summary');summary.textContent=`View ${mids.length-1} camera source frames`;
      const grid=document.createElement('div');grid.className='chat-media-grid';
      for(const extra of slots.slice(1))grid.append(extra);
      details.append(summary,grid);mediaContainer.append(details);
    }
    if(!renderingChat)scrollChatToLatest();
  }).catch(()=>{if(slot.isConnected&&roomAtBubble===activeRoom&&renderEpoch===chatEpoch)slot.textContent='Attachment unavailable';}));
 }
 lastBubbleEntry=entry;if(!renderingChat)scrollChatToLatest();
 if(!renderingChat&&role==='assistant'&&entry.speaker!=='Meta AI'&&!entry.isBrainTrace&&entry.text){
  window.dispatchEvent(new CustomEvent('solvi:robot-comic',{detail:{name:entry.speaker,text:entry.text,kind:'speech'}}));
 }
 if(!suppressRobotSpeech&&role==='assistant'&&entry.speaker!=='Meta AI'&&!entry.isBrainTrace)robotSpeech?.speak(entry);
}
function observeChatAttachment(slot,load){
 // Defer large robot panoramas and thumbnails until they enter the chat viewport.
 if(typeof IntersectionObserver==='undefined'){void load();return;}
 if(!chatAttachmentObserver){chatAttachmentObserver=new IntersectionObserver(entries=>{
  for(const entry of entries)if(entry.isIntersecting){chatAttachmentObserver.unobserve(entry.target);const start=entry.target._solviLoadMedia;delete entry.target._solviLoadMedia;start?.();}
 },{root:$('chatFeed'),rootMargin:'240px'});}
 slot._solviLoadMedia=load;chatAttachmentObserver.observe(slot);
}
function chatMediaInfo(id){
 const key=String(id);if(chatAttachmentCache.has(key))return chatAttachmentCache.get(key);
 const generation=chatEpoch;
 const promise=api.req('/api/media/'+encodeURIComponent(key)+'/info').then(async info=>{
  // Audio remains metadata-first. Video uses an authenticated blob for a poster and reliable direct playback.
  if(generation!==chatEpoch)throw Error('Chat view changed');
  if(info.mime?.startsWith('audio/'))return {...info,url:'',blob:null};
  const fetched=await api.mediaBlobInfo(key);
  if(generation!==chatEpoch){URL.revokeObjectURL(fetched.url);throw Error('Chat view changed');}
  return {...info,...fetched};
 }).catch(error=>{if(chatAttachmentCache.get(key)===promise)chatAttachmentCache.delete(key);throw error;});
 // Attachments are viewport-lazy. Audio remains metadata-only; video downloads when a card appears.
 chatAttachmentCache.set(key,promise);return promise;
}
function clearChatAttachments(){document.getElementById('chatMediaViewer')?.dismiss?.();}
function releaseChatAttachments(){
 document.querySelectorAll('#chatFeed .chat-player').forEach(player=>player.dispose?.());
 chatAttachmentObserver?.disconnect();chatAttachmentObserver=null;clearChatAttachments();for(const url of chatMediaURLs)URL.revokeObjectURL(url);
 chatMediaURLs.clear();chatAttachmentCache.clear();
}
async function uploadFile(file){if(!online||!auth)throw Error('Enable the Flask backend to store media');if(file.size>11_000_000)throw Error('File must be under 11 MB');
 const body=new FormData();body.append('file',file,file.name);const response=await api.req('/api/media',{method:'POST',body});return response.media;}
function updateChatPageDown(){
 const feed=$('chatFeed'),button=$('chatPageDown');if(!feed||!button)return;
 const unread=feed.scrollHeight-feed.clientHeight-feed.scrollTop;
 button.hidden=feed.clientHeight<30||unread<=22;
}
function scrollChatToLatest(force=false){
 const feed=$('chatFeed');if(!feed||(!followChat&&!force))return;
 if(force)followChat=true;
 requestAnimationFrame(()=>{if(!followChat)return;feed.scrollTop=feed.scrollHeight;updateChatPageDown();
  requestAnimationFrame(()=>{if(followChat){feed.scrollTop=feed.scrollHeight;updateChatPageDown();}});});
}
function chatSystemLine(text,kind='activity'){
 const line=document.createElement('div');line.className='chat-system-line chat-system-'+kind;line.setAttribute('role','note');line.textContent=text;
 $('chatFeed').append(line);lastBubbleEntry=null;
}
function notePresence({id,name,action,room}){
 if(!id||id===me?.id||!['joined','left'].includes(action))return;
 const targetRoom=room||activeRoom;if(targetRoom!==activeRoom)return;
 const list=roomActivities.get(targetRoom)||[];
 const entry={id:random(),created:new Date().toISOString(),name:String(name||'Guest').slice(0,80),action};
 list.push(entry);roomActivities.set(targetRoom,list.slice(-45));
 const wasFollowing=followChat;chatSystemLine(entry.name+(action==='left'?' left the room':' joined the room'));
 if(wasFollowing)scrollChatToLatest();else updateChatPageDown();
}

function updatePending(){
 const p=$('pendingMedia');p.replaceChildren();
 for(const m of pending){
  const badge=document.createElement('button');badge.className='pending-attachment';badge.title='Remove '+(m.mime?.startsWith('video/')?'video':m.name);
  if(m.mime?.startsWith('video/')){
   const preview=m.poster?document.createElement('img'):document.createElement('span');
   if(m.poster){preview.src=m.poster;preview.alt='Video thumbnail';}else{preview.className='pending-video-placeholder';preview.textContent='Video';}
   badge.append(preview,document.createTextNode('Video ×'));
  }else badge.textContent=`${m.name} ×`;
  badge.onclick=()=>{pending=pending.filter(x=>x!==m);updatePending();};p.append(badge);
 }
}
async function pendingPoster(file){
 if(!String(file?.type||'').startsWith('video/'))return '';
 const url=URL.createObjectURL(file);try{return await makeVideoPoster(url);}finally{URL.revokeObjectURL(url);}
}
async function inspectMediaDimensions(source,mime=''){
 try{if(String(mime).startsWith('image/')){const bitmap=await createImageBitmap(source);const info={width:bitmap.width,height:bitmap.height};bitmap.close?.();return info;}
  if(String(mime).startsWith('video/')){const url=URL.createObjectURL(source);const video=document.createElement('video');video.preload='metadata';video.muted=true;video.playsInline=true;const meta=await new Promise((resolve,reject)=>{video.onloadedmetadata=()=>resolve({width:video.videoWidth,height:video.videoHeight});video.onerror=()=>reject(new Error('Video metadata unavailable'));video.src=url;});URL.revokeObjectURL(url);return meta;}
 }catch{}
 return {width:null,height:null};
}
async function addChatMediaToScene(info,{backing='white'}={}){
 const editor=window.solviEditor;if(!editor)throw Error('The scene editor is not ready');
 const dims=await inspectMediaDimensions(info.blob,info.mime);
 editor.addSceneMedia({id:info.id,mime:info.mime,name:info.name,width:dims.width,height:dims.height,author:info.author,created:info.created},{backing,width:dims.width,height:dims.height,source:'chat'});
 toast((String(info.mime).startsWith('audio/')?'Audio speaker':String(info.mime).startsWith('video/')?'Video screen':'Picture frame')+' added to the realm');
 return true;
}
// Share the existing authenticated upload pipeline with the surface media picker.
window.solviUploadMedia=file=>uploadFile(file);
async function attach(file){if(!file)return false;try{const [media,poster]=await Promise.all([uploadFile(file),pendingPoster(file)]);if(poster)media.poster=poster;pending.push(media);pending=pending.slice(-3);updatePending();toast('Attachment ready');return true;}catch(e){toast(e.message);return false;}}
async function postDroppedMediaToChat(file){
 if(!me)throw Error('Sign in before posting an attachment');
 const media=await uploadFile(file);
 let result;
 try{result=await api.req('/api/message',{method:'POST',body:JSON.stringify({room:activeRoom,text:'',media:[media.id]})});}
 catch(error){pending.push(media);pending=pending.slice(-3);updatePending();throw Error('Posting failed; attachment retained in composer: '+error.message);}
 window.solviSetChatMode?.('overlay');
 await bubble(result.message);playCue('sent');toast('Media posted to world chat');
 return true;
}
async function reportRobotTask(command,status){
 if(!command?.id||status==='cancelled')return;
 try{const result=await api.req('/api/robots/task-result',{method:'POST',body:JSON.stringify({room:command.room,task_id:command.id,status})});
  if(result.answer)await bubble(result.answer);
  if(result.forwarded_message){
   await bubble(result.forwarded_message);
   // The target is now invited into the normal depth-bounded dialogue flow.
   // Speech does not grant the recipient edit rights or start construction.
   await reactToRobotMessage(result.forwarded_message,1);
  }
 }catch(e){emitBrainTrace(command.robot_id,'Robot','TASK REPORT FAILED',e.message);$('chatStatus').textContent='Task report error: '+e.message;}
}
// Captures and uploads each actual camera direction. Images are attached to the
// robot reply, so everyone in the room can inspect the evidence used by Muse.
// Target searches do not describe every direction. First shortlist viewpoints
// from camera/frustum geometry; when no indexed target is visible, use SAM to
// filter the actual JPEGs. Empty scans never masquerade as observed objects.
async function captureRobotObservation(robot,question,{proactive=false}={}){
 const plan=observationPlan(question,proactive),ids=[],views=[],panoFrames=[];
 const target=observationTarget(question);
 const editor=window.solviEditor;
 emitBrainTrace(robot.userData.editorId,robot.name,'SCAN PLAN',scanSummary(plan));
 let selected=plan.map((view,index)=>({view,index}));
 let scenePrefilter=false;
 if(target&&!proactive){
  const candidates=editor.items.filter(o=>o!==robot&&o.visible&&o.userData.editorKind!=='robot'&&o.userData.editorKind!=='light'&&matchesObservationTarget(o.name,target))
   .map(o=>{const bounds=new THREE.Box3().setFromObject(o);const sphere=bounds.getBoundingSphere(new THREE.Sphere());return {position:sphere.center,radius:sphere.radius};});
  if(candidates.length){
   const poses=plan.map(view=>robotHeadCameraPose(robot,{yawOffset:view.yaw*Math.PI/180,pitchDegrees:view.pitch}));
   selected=pickTargetViews(plan,poses,candidates,3);
   scenePrefilter=selected.length>0;
   emitBrainTrace(robot.userData.editorId,robot.name,'TARGET PREFILTER',`${target.phrase}: ${selected.length} promising directions from scene geometry (${plan.length-selected.length} skipped). This is a candidate, not a visual detection.`);
  }
 }
 for(const {view} of (scenePrefilter?selected:plan.map((view,index)=>({view,index})))){
  if(window.solviRoom!==activeRoom)throw Error('Room changed during camera scan');
  const photo=await captureRobotView(editor.world,robot,{yawOffset:view.yaw*Math.PI/180,pitchDegrees:view.pitch});
  if(!photo?.size)throw Error('Head-camera JPEG capture failed at '+view.label);
  // In an unindexed target search, SAM checks whether the target appears.
  // No-match frames are discarded rather than sent to Muse or attached in chat.
  if(target&&!proactive&&!scenePrefilter){
   const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(photo);});
   const detection=await api.req('/api/ai/vision',{method:'POST',body:JSON.stringify({mode:'segment',prompt:target.phrase,image:data})});
   if(!(detection.result?.boxes||[]).length){
    emitBrainTrace(robot.userData.editorId,robot.name,'NO TARGET',`${view.label}: SAM did not detect ${target.phrase}; JPEG discarded.`);
    continue;
   }
  }
  rememberRobotObservationFrame(robot.userData.editorId,photo,'Target '+(target?.phrase||'room')+' · '+view.label);
  const upload=await uploadFile(new File([photo],`robot-eye-${view.yaw}-${view.pitch}-${Date.now()}.jpg`,{type:'image/jpeg'}));
  ids.push(upload.id);views.push(view.label);if(!target&&!proactive)panoFrames.push({blob:photo,yaw:view.yaw,pitch:view.pitch,label:view.label});
  emitBrainTrace(robot.userData.editorId,robot.name,'FRAME SELECTED',`${view.label}: ${photo.size} JPEG bytes`);
  if(target&&ids.length>=3)break;
 }
 if(target)emitBrainTrace(robot.userData.editorId,robot.name,'SCAN FILTER',`${ids.length} of ${plan.length} directions retained for ${target.phrase}.`);
 let panoramaMediaId='';const panoramaDegrees=panoramaMode(panoFrames);
 if(panoramaDegrees){
  const panorama=await stitchRobotPanorama(panoFrames);
  const label=`Stitched ${panoramaDegrees}° horizontal panorama · ${panoFrames.length} original camera frames`;
  rememberRobotObservationFrame(robot.userData.editorId,panorama,label);
  const upload=await uploadFile(new File([panorama],`robot-panorama-${panoramaDegrees}-${Date.now()}.jpg`,{type:'image/jpeg'}));
  panoramaMediaId=upload.id;
  emitBrainTrace(robot.userData.editorId,robot.name,'PANORAMA',`${panoramaDegrees}° stitched JPEG sent as chat preview; Muse receives ${ids.length} detailed source views.`);
 }
 return {media_ids:ids,views,panorama_media_id:panoramaMediaId,plan,target_phrase:target?.phrase||'',scanned_count:plan.length};
}
async function reactOneRobot(message,targetRobotId,interruptedRobot=''){
 if(!message?.id||!message.text||!online||!auth)return null;
 // Do not flood chat with a router diagnostic for messages no robot addresses.
 const response=await api.req('/api/robots/react',{method:'POST',body:JSON.stringify({room:activeRoom,text:message.text,message_id:message.id,target_robot_id:targetRobotId,interrupted_robot:interruptedRobot})});
 const traceRobot=response.command?.robot_id||response.robot_id||'chat';
 if(response.triggered)for(const item of response.trace||[])emitBrainTrace(traceRobot,response.answer?.speaker||response.robot_name||'Robot',item.step.toUpperCase(),`${item.result} [${item.source}]`);
 if(response.decision)emitBrainTrace(traceRobot,response.answer?.speaker||response.robot_name||'Robot','ROUTER / PARSER DECISION',response.decision);
 if(response.inference)emitBrainTrace(traceRobot,response.answer?.speaker||response.robot_name||'Robot','EXACT MODEL I/O (text; image bytes omitted)',response.inference);
 if(response.answer)await bubble(response.answer);
 if(response.needs_vision){
   const editor=window.solviEditor,robot=editor?.items?.find(o=>o.userData.editorId===response.robot_id&&o.userData.editorKind==='robot');
   if(!robot){const error=response.robot_name+' cannot capture a view because the robot is not loaded in this browser.';$('chatStatus').textContent=error;await bubble({role:'assistant',speaker:response.robot_name||'Robot',model:'camera-error',text:error,created:new Date().toISOString()});return;}
   try{
     const attached=response.vision_source==='attachment';
     emitBrainTrace(response.robot_id,robot.name,'VISUAL CONTEXT',attached?'Analysing saved chat images; these are not robot camera frames.':'Capturing actual head-camera context for natural conversation.');
     let payload={room:activeRoom,robot_id:response.robot_id,message_id:message.id};
     if(attached)payload.use_chat_attachments=true;
     else{
       const scan=await captureRobotObservation(robot,message.text);
       payload={...payload,media_ids:scan.media_ids,panorama_media_id:scan.panorama_media_id,views:scan.views,target_phrase:scan.target_phrase,scanned_count:scan.scanned_count,implicit_vision:response.implicit_vision===true};
       emitBrainTrace(response.robot_id,robot.name,'MUSE VISION',`Sending ${scan.media_ids.length} real JPEG frame(s), with labelled camera directions and the current conversation.`);
     }
     const answer=await api.req('/api/robots/vision-reply',{method:'POST',body:JSON.stringify(payload)});
     if(answer.inference)emitBrainTrace(response.robot_id,robot.name,'VISION MODEL I/O (text + frame references)',answer.inference);
     if(answer.answer)await bubble(answer.answer);
     emitBrainTrace(response.robot_id,robot.name,'VISION RESULT',`${answer.model||answer.answer?.model} · ${answer.answer?.text||'No text'} · estimated US$${Number(answer.usage?.estimated_usd||0).toFixed(6)}`);
     $('chatStatus').textContent=robot.name+' · camera observation shared'+(answer.usage?' · ~US$'+Number(answer.usage.estimated_usd||0).toFixed(5):'');
   }catch(error){$('chatStatus').textContent=robot.name+' vision failed: '+error.message;emitBrainTrace(response.robot_id,robot.name,'VISION ERROR',error.message);await bubble({role:'assistant',speaker:robot.name,model:'camera-error',text:'I could not capture or analyse my head-camera image: '+error.message,created:new Date().toISOString()});toast('Robot vision: '+error.message);}
   return response;
 }
 if(response.command){
   const command=response.command,editor=window.solviEditor;
   const robot=editor?.items?.find(o=>o.userData.editorId===command.robot_id&&o.userData.editorKind==='robot');
   const previous=runningRobotTasks.get(command.robot_id);if(previous)previous.cancelled=true;
   const run={cancelled:false,command};runningRobotTasks.set(command.robot_id,run);
   if(command.kind==='vision_search'){
     if(!robot||!editor.canEdit(robot)){emitBrainTrace(command.robot_id,robot?.name||'Robot','FAILED','Robot is missing or read-only');await reportRobotTask(command,'failed');return response;}
     $('chatStatus').textContent=`${robot.name}: searching through head-camera frames…`;
     // Start the model calls after the chat response; do not freeze the composer.
     (async()=>{
       try{
         const result=await runRobotVisualSearch(editor.world,editor,robot,command,api,()=>run.cancelled||window.solviRoom!==command.room);
         if(result.status==='cancelled')return;
         if(result.status==='found'){
           const action={...command,kind:command.sit?'go_sit':'go_to',target_id:result.targetId,target_name:result.target.name};
           const accepted=editor.receiveRobotCommand(action);
           emitBrainTrace(command.robot_id,robot.name,'ACTION',accepted?`Found ${result.target.name}; navigation started (estimated vision cost US$${(result.spend||0).toFixed(6)})`:'3D target discovered but navigation was rejected');
           if(!accepted)await reportRobotTask(command,'failed');
         }else{
           emitBrainTrace(command.robot_id,robot.name,'SEARCH FINISHED',`${result.status}; no verified 3D destination; estimated US$${(result.spend||0).toFixed(6)}`);
           await reportRobotTask(command,result.status);
         }
       }catch(error){emitBrainTrace(command.robot_id,robot.name,'SEARCH ERROR',error.message);await reportRobotTask(command,'vision-unavailable');}
     })();
   }else{
     const accepted=editor?.receiveRobotCommand(command);
     emitBrainTrace(command.robot_id,robot?.name||'Robot','ACTION',accepted?`Scene command ${command.kind} accepted; movement now running`:'Failed to start movement; robot, target or permission mismatch');
     $('chatStatus').textContent=accepted?`${robot.name} executing ${command.kind}`:'Robot action could not start. Check scene sync and permissions.';
     if(!accepted)await reportRobotTask(command,'failed');
     if(accepted&&command.kind==='stop')await reportRobotTask(command,'stopped');
   }
 }else if(response.triggered){
   $('chatStatus').textContent=response.model_access_required
     ?`${response.robot_name||'Robot'} needs Meta access · Settings → Meta AI · no model reply generated`
     :response.answer?`${response.answer.speaker} replied · ~US$${Number(response.usage?.estimated_usd||0).toFixed(5)}`
       :(response.note||'Robot observed the message');
 }
 return response;
}
// Evidence-aware, finite robot debates. The server verifies the original human
// message, recipient handles, source metadata and each step before a model call.
let discussionRun=null;
async function runRobotDiscussion(message,room){
 if(discussionRun)return; // A single discussion at a time per browser.
 const state={messageId:message.id,room,cancelled:false};discussionRun=state;
 const stop=$('stopDiscussionButton');if(stop)stop.hidden=false;
 try{
  const opened=await api.req('/api/robots/discussion/start',{method:'POST',body:JSON.stringify({room,message_id:message.id})});
  const topic=opened.topic||'the topic',steps=opened.steps||[];
  const count=(opened.sources||[]).length;
  $('chatStatus').textContent=opened.mode==='work-review'?'Project conversation: '+topic:'Discussion: '+topic+' · '+(count?`${count} external reference(s) retrieved`:'no live sources verified');
  for(const step of steps){
   if(state.cancelled||room!==activeRoom)break;
   if(step.index)await robotSpeech?.waitUntilQuiet();
   if(state.cancelled||room!==activeRoom)break;
   const result=await api.req('/api/robots/discussion/step',{method:'POST',body:JSON.stringify({room,discussion_id:message.id,step_index:step.index})});
   if(result.inference)emitBrainTrace(step.robot_id,step.robot_name,'DISCUSSION '+step.phase.toUpperCase()+' · EXACT MODEL I/O',result.inference);
   if(result.answer){await bubble(result.answer);if(step.phase==='synthesis')$('chatStatus').textContent='Discussion concluded: agreement and differences recorded';}
  }
  if(state.cancelled)$('chatStatus').textContent='Discussion stopped after the last completed robot turn';
  else if(opened.mode==='work-review')$('chatStatus').textContent='Project conversation finished · next work step recorded';
 }catch(error){$('chatStatus').textContent='Discussion failed: '+error.message;toast('Research discussion: '+error.message);}
 finally{if(discussionRun===state)discussionRun=null;if(stop)stop.hidden=true;}
}
// All turns for a single conversation are serialized. Each message has an ordered
// recipient list verified by the server, then optional bounded bot-to-bot handoffs.
let robotTurnSerial=Promise.resolve();
async function reactToRobotMessage(message,relayHops=0,interruptedRobot=''){
 if(!message?.id||!message.text||!online||!auth||window.solviRoomPolicy?.serverManaged)return;
 const room=activeRoom;
 const perform=async()=>{
  const queue=[{message,depth:relayHops,interruptedRobot}],seen=new Set();let count=0;
  while(queue.length&&count<10&&room===activeRoom){
   const item=queue.shift();
   const result=await api.req('/api/robots/queue',{method:'POST',body:JSON.stringify({room,message_id:item.message.id})});
   if(result.discussion?.enabled&&item.depth===0&&result.model_ready!==false){await runRobotDiscussion(item.message,room);continue;}
   for(const robot of result.targets||[]){
    if(count>=10||room!==activeRoom)break;
    const key=item.message.id+':'+robot.id;
    if(seen.has(key))continue;
    seen.add(key);
    // Speech has its own sequential playback queue; a new character waits for
    // the previous character's sentence before its response is displayed.
    if(count)await robotSpeech?.waitUntilQuiet();
    const response=await reactOneRobot(item.message,robot.id,item.interruptedRobot);
    count++;
    if(response?.answer?.model==='muse-spark-1.3'&&item.depth<2&&/@[\w-]+/.test(response.answer.text||'')){
     queue.push({message:response.answer,depth:item.depth+1});
    }
   }
  }
 };
 const next=robotTurnSerial.catch(()=>{}).then(perform);
 robotTurnSerial=next.catch(()=>{});
 return next;
}
async function send(){const text=$('chatInput').value.trim();if(!text&&!pending.length)return;if(!me){show('profileBackdrop',true);return;}
 if(online&&!auth){needSignIn('Sign in before sending messages.');return;}
 const ids=pending.map(x=>x.id);
 const interruptedRobot=currentlySpeakingRobot;
 if(interruptedRobot)robotSpeech?.stop(); // A human can interrupt a spoken turn.
 if(!online){await bubble({role:'user',text,speaker:me.name,user_id:me.id,created:new Date().toISOString()});toast('Local demo only. AI requires backend and MODEL_API_KEY.');return;}
 const ai=parseAiChatCommand(text);
 if(ai){
  if(!ai.prompt){$('chatStatus').textContent='Usage: /ai your question, /ai --file draft request, or /ai --eyes @Robot: question';return;}
  if(ai.mode==='image-generate'){$('chatStatus').textContent='Image generation is not configured in this Meta API integration; no image will be invented.';return;}
  const media=[...ids];
  if(ai.mode==='eyes'){
   const candidates=(window.solviEditor?.items||[]).filter(o=>o.userData.editorKind==='robot');
   const robot=ai.robot?candidates.find(o=>o.name.toLocaleLowerCase()===ai.robot.toLocaleLowerCase()):window.solviEditor?.selected;
   if(!robot||robot.userData.editorKind!=='robot'){$('chatStatus').textContent='Select a robot, or use /ai --eyes @Lemox: your question';return;}
   const last=latestRobotObservationFrame(robot.userData.editorId,activeRoom);
   if(!last?.blob){$('chatStatus').textContent='No real camera capture for this robot in the current realm; capture its eyes first.';return;}
   try{const uploaded=await uploadFile(new File([last.blob],`robot-eye-${Date.now()}.jpg`,{type:'image/jpeg'}));if(media.length>=3)media.pop();media.push(uploaded.id);}catch(error){$('chatStatus').textContent='Robot-eye upload failed: '+error.message;return;}
  }
  $('sendChat').disabled=true;$('chatStatus').textContent='Meta AI is analyzing the request…';
  try{
   const response=await api.req('/api/ai/assist',{method:'POST',body:JSON.stringify({room:activeRoom,prompt:ai.prompt,mode:ai.mode==='file'?'file':'ask',media,model:$('modelSelect')?.value||'muse-spark-1.3'})});
   $('chatInput').value='';pending=[];updatePending();await bubble(response.message);await bubble(response.answer);
   if(response.artifact?.text){const name=safeAiFileName(response.artifact.name);const row=$('chatFeed').lastElementChild?.querySelector('.chat-bubble');if(row){
     const button=document.createElement('button');button.type='button';button.className='chat-ai-download';button.textContent='Download draft · '+name;
     button.onclick=()=>{const url=URL.createObjectURL(new Blob([response.artifact.text],{type:'text/plain;charset=utf-8'}));const anchor=document.createElement('a');anchor.href=url;anchor.download=name;anchor.click();setTimeout(()=>URL.revokeObjectURL(url),2000);};row.append(button);
   }}
   $('chatStatus').textContent=`Meta AI · ${response.latency_ms||0} ms · answered without changing the scene`;
  }catch(error){$('chatStatus').textContent=error.message;toast(error.message);}finally{$('sendChat').disabled=false;}
  return;
 }
 const useAI=false; // Ordinary messages always go to shared chat; robots have their own AI route.
 $('sendChat').disabled=true;$('chatStatus').textContent='Model processing…';
 try{const response=await api.req(useAI?'/api/chat':'/api/message',{method:'POST',body:JSON.stringify({room:activeRoom,text,model:$('modelSelect').value,media:ids})});
  $('chatInput').value='';pending=[];updatePending();playCue('sent');await bubble(response.message);if(response.answer)await bubble(response.answer);
  $('chatStatus').textContent=response.answer?`${response.answer.model} · ${response.latency_ms} ms`:'Delivered to world chat';
  if(response.usage?.totals)$('metaUsageStatus').textContent=`Recorded ${response.usage.totals.requests} requests · ~US$${Number(response.usage.totals.usd).toFixed(4)} estimated`;
  if(response.message?.id && text){
    try{const work=await window.solviStartChatProjects?.(response.message);
     if(work>0)$('chatStatus').textContent='Human instruction saved to the task queue. Watch Robot Brains for assignment and verified scene receipts.';
     if(work<0){$('chatStatus').textContent='Robot task not authorised; no action or work order created.';return;}
     const eyes=/@([^\n@]+?)\s+\/eyes(?:\s+(180|360))?\s*$/i.exec(text);if(eyes){const name=eyes[1].trim().toLowerCase();const robot=window.solviEditor?.items.find(o=>o.userData.editorKind==='robot'&&o.name.toLowerCase()===name);if(robot)await window.solviPublishRobotEyes?.(Number(eyes[2]||180),robot);else toast('Robot for /eyes not found');}else if(!(work>0))await reactToRobotMessage(response.message,0,interruptedRobot);}
    catch(error){$('chatStatus').textContent='Message delivered; robot reaction failed: '+error.message;}
  }
 }catch(e){playCue('error');$('chatStatus').textContent=e.message;toast(e.message);$('chatInput').value=text;}
 finally{$('sendChat').disabled=false;}
}
// Editable controls own all their keyboard events. Never route arrows, G/R/S,
// I/O, Space or shortcuts into robot controls, movement or camera presets.
function editorKeyboardField(target){return Boolean(target?.closest?.('input,textarea,select,[contenteditable="true"],[role="textbox"],[role="spinbutton"]'));}
for(const type of ['keydown','keyup'])document.addEventListener(type,event=>{
 if(editorKeyboardField(event.target)||editorKeyboardField(document.activeElement))event.stopImmediatePropagation();
});
document.addEventListener('focusin',event=>{
 if(!editorKeyboardField(event.target))return;
 const editor=window.solviEditor;editor?.robotKeys?.clear?.();
 for(const key of ['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space','KeyI','KeyO'])editor?.world?.keys?.delete?.(key);
},true);
// A deliberate click back into the WebGL canvas exits editing mode.
document.addEventListener('pointerdown',event=>{if(event.target===window.solviEditor?.world?.renderer?.domElement&&editorKeyboardField(document.activeElement))document.activeElement.blur();},true);
let recordingCancelled=false,recordingFile=null,recordingUrl='',recordingSeconds=0,recordTick=null,recordingAudioContext=null,recordAnalyser=null,recordAnimation=0,preparedVideoStream=null;
// The live webcam, virtual camera and recorded video occupy one fixed stage.
// Controls change sources; they never move the preview vertically.
function ensureCameraStage(){
 const panel=$('webcamPanel'),head=panel?.querySelector('.webcam-head');if(!head)return null;
 let stage=$('webcamStage');if(stage)return stage;
 stage=document.createElement('div');stage.id='webcamStage';stage.className='webcam-stage';head.after(stage);
 stage.append($('facePreview'),$('composerRecorderLivePreview'));
 for(const cls of ['webcam-actions','webcam-record-actions']){const row=panel.querySelector('.'+cls);if(row)stage.append(row);}
 return stage;
}
function recordingUIVisible(on,video=recKind==='video'){
 const panel=$('composerRecorderPanel');if(!panel)return;
 const host=video?$('webcamRecordingHost'):$('pendingMedia')?.parentElement;
 if(host&&panel.parentElement!==host){
  if(video)host.append(panel);
  else $('pendingMedia').insertAdjacentElement('afterend',panel);
 }
 if(video&&on){$('webcamPanel').hidden=false;ensureCameraStage();}
 panel.classList.toggle('camera-recorder',video);panel.hidden=!on;
 if(!on&&$('webcamStage'))$('webcamStage').classList.remove('is-playback');
}
function showOnlyCameraPreview({virtual=false,playback=false}={}){
 const face=$('facePreview'),other=$('composerRecorderLivePreview'),stage=ensureCameraStage();
 if(!face||!other)return;
 face.hidden=virtual||playback;other.hidden=!virtual;
 stage?.classList.toggle('is-playback',playback);
 const player=$('composerRecorderPlayer');if(player?.parentElement===stage)player.hidden=!playback;
}
function reportRecordingError(error,context){
 console.error('SOLVI recording: '+context,error);
 const message=error?.name==='NotAllowedError'?'Microphone or camera permission denied':
  error?.name==='NotFoundError'?'No microphone or camera available':
  error?.message||String(error);
 toast('Recording unavailable: '+message);
}
function cleanupRecording(){preparedVideoStream?.getTracks().forEach(t=>t.stop());preparedVideoStream=null;const preview=$('composerRecorderLivePreview');if(preview){preview.pause();preview.srcObject=null;preview.hidden=true;}clearTimeout(recTimer);clearInterval(recordTick);recordTick=null;cancelAnimationFrame(recordAnimation);recordAnimation=0;recordStream?.getTracks().forEach(t=>t.stop());recordStream=null;recordingAudioContext?.close().catch(()=>{});recordingAudioContext=null;recordAnalyser=null;}
function discardRecording(){if(recorder&&['recording','paused'].includes(recorder.state)){recordingCancelled=true;recorder.stop();}cleanupRecording();recordingFile=null;if(recordingUrl)URL.revokeObjectURL(recordingUrl);recordingUrl='';$('composerRecorderPlayer')?.querySelector('.chat-player')?.dispose?.();$('composerRecorderPlayer')?.replaceChildren();recordingUIVisible(false);showOnlyCameraPreview();const mount=$('composerRecorderPlayer'),pane=$('composerRecorderPreview');if(mount&&pane&&mount.parentElement!==pane)pane.prepend(mount);if(mount)mount.hidden=false;}
async function prepareVideoRecording(sourceStream=null){
 if(recorder?.state==='recording'||recorder?.state==='paused'){toast('Finish the current recording first');return;}
 discardRecording();
 if(!online){toast('Recording requires a connected backend');return;}
 try{
  preparedVideoStream=sourceStream?new MediaStream(sourceStream.getTracks().filter(t=>t.readyState==='live').map(t=>t.clone())):await navigator.mediaDevices.getUserMedia({video:true,audio:true});
  const preview=$('composerRecorderLivePreview');preview.srcObject=preparedVideoStream;preview.hidden=false;preview.muted=true;preview.playsInline=true;
  await preview.play().catch(()=>{});
  $('composerRecorderLive').textContent='Camera ready · not recording';
  $('composerRecorderTime').textContent='00:00';$('composerRecorderPreview').hidden=true;
  $('composerRecorderStart').hidden=false;$('composerRecorderStop').hidden=true;$('composerRecorderPause').hidden=true;
  recordingUIVisible(true,true);
 }catch(error){cleanupRecording();recordingUIVisible(false);reportRecordingError(error,'camera preparation');}
}
function formatRecordingTime(seconds){const s=Math.max(0,Math.floor(seconds));return `${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;}
async function startRecording(video,forIntro=false,sourceStream=null){if(recorder?.state==='recording'||recorder?.state==='paused'){recorder.stop();return;}
 if(!online){toast('Recording requires a connected backend');return;}
 if(recordingFile)discardRecording();
 try{
  if(typeof MediaRecorder==='undefined')throw Error('Recording is unavailable in this browser');
  if(sourceStream){
   recordStream=new MediaStream(sourceStream.getVideoTracks().map(track=>track.clone()));
   if(!recordStream.getVideoTracks().length)throw Error('No camera or virtual-view track to record');
   // Microphone permission is separate. A denied microphone must not block video capture.
   if(sourceStream.getAudioTracks().length){for(const track of sourceStream.getAudioTracks())recordStream.addTrack(track.clone());}else try{const microphone=await navigator.mediaDevices.getUserMedia({audio:true});for(const track of microphone.getAudioTracks())recordStream.addTrack(track);}catch{}
  }else recordStream=await navigator.mediaDevices.getUserMedia({video,audio:true});
  recordingCancelled=false;
  if(sourceStream&&sourceStream===preparedVideoStream){sourceStream.getTracks().forEach(t=>t.stop());preparedVideoStream=null;}
  const livePreview=$('composerRecorderLivePreview');if(video){const virtual=sourceStream!==$('facePreview').srcObject;livePreview.srcObject=virtual?recordStream:null;showOnlyCameraPreview({virtual});if(virtual){livePreview.muted=true;livePreview.playsInline=true;livePreview.play().catch(()=>{livePreview.title='Virtual preview unavailable';});}}else{livePreview.srcObject=null;livePreview.hidden=true;}
  const preferences=video?['video/webm;codecs=vp8,opus','video/webm','video/mp4']:['audio/webm;codecs=opus','audio/mp4','audio/webm','audio/ogg;codecs=opus'];
  const mime=preferences.find(m=>MediaRecorder.isTypeSupported(m))||'';
  const chunks=[];recorder=new MediaRecorder(recordStream,{...(mime?{mimeType:mime}:{}),...(video?{videoBitsPerSecond:900_000,audioBitsPerSecond:64_000}: {audioBitsPerSecond:64_000})});recKind=forIntro?'intro':video?'video':'audio';
  recordingSeconds=0;$('composerRecorderTime').textContent='00:00';$('composerRecorderLive').textContent=video?'● Recording video':'● Recording audio';if(video)$('webcamPanel').hidden=false;
  $('composerRecorderPreview').hidden=true;$('composerRecorderStart').hidden=true;$('composerRecorderStop').hidden=false;$('composerRecorderPause').hidden=false;$('composerRecorderPause').textContent='Pause';$('webcamPause').disabled=false;$('webcamStop').disabled=false;$('webcamRecord').disabled=true;$('webcamRecord').setAttribute('aria-label','Recording in progress');
  recordingUIVisible(true,video);
  recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
  recorder.onstop=async()=>{
   const type=recorder.mimeType.split(';')[0]||(video?'video/webm':'audio/webm');const extension=type.includes('mp4')?'mp4':type.includes('ogg')?'ogg':'webm';
   const file=new File([new Blob(chunks,{type})],`${recKind}-${Date.now()}.${extension}`,{type});
   cleanupRecording();recorder=null;$('webcamPause').disabled=true;$('webcamStop').disabled=true;$('webcamRecord').disabled=false;$('webcamRecord').setAttribute('aria-label','Record video');$('composerRecorderPause').hidden=true;
   if(recordingCancelled){recordingUIVisible(false);return;}
   if(recKind==='intro'){try{const m=await uploadFile(file);const out=await api.req('/api/profile/intro',{method:'POST',body:JSON.stringify({id:m.id})});$('profileStatus').textContent='Intro video saved';$('introPreview').src=await api.mediaBlob(out.media.id);$('introPreview').hidden=false;}catch(e){toast(e.message);}recordingUIVisible(false);return;}
   recordingFile=file;recordingUrl=URL.createObjectURL(file);
   const player=compactMediaPlayer({url:recordingUrl,kind:video?'video':'audio',stream:false});const mount=$('composerRecorderPlayer');
   if(video){ensureCameraStage()?.prepend(mount);showOnlyCameraPreview({playback:true});}
   else{const pane=$('composerRecorderPreview');if(mount.parentElement!==pane)pane.prepend(mount);mount.hidden=false;}
   mount.replaceChildren(player);
   $('composerRecorderDuration').textContent=`${formatRecordingTime(recordingSeconds)} recorded · ready to share`;
   $('composerRecorderPreview').hidden=false;$('composerRecorderStop').hidden=true;
  };
  recorder.start(250);
  let lastTick=performance.now();recordTick=setInterval(()=>{const now=performance.now();if(recorder?.state==='recording')recordingSeconds+=(now-lastTick)/1000;lastTick=now;$('composerRecorderTime').textContent=formatRecordingTime(recordingSeconds);},150);
  try{recordingAudioContext=new AudioContext();const source=recordingAudioContext.createMediaStreamSource(recordStream);recordAnalyser=recordingAudioContext.createAnalyser();recordAnalyser.fftSize=256;source.connect(recordAnalyser);const samples=new Uint8Array(recordAnalyser.fftSize);const meter=()=>{if(!recordAnalyser)return;recordAnalyser.getByteTimeDomainData(samples);const rms=Math.sqrt(samples.reduce((sum,value)=>sum+((value-128)/128)**2,0)/samples.length);$('composerRecorderLevel').value=Math.min(1,rms*5);recordAnimation=requestAnimationFrame(meter);};meter();}catch{}
  recTimer=setTimeout(()=>{if(recorder&&['recording','paused'].includes(recorder.state))recorder.stop();},45000);
 }catch(e){cleanupRecording();recordingUIVisible(false);reportRecordingError(e,video?'video':'audio');}
}
function setupRecordingControls(){
 ensureCameraStage();
 window.solviStopCameraRecording=()=>{if(recKind==='video'||recKind==='intro')discardRecording();};
 $('composerRecorderStart').onclick=()=>{if(!preparedVideoStream)return;void startRecording(true,false,preparedVideoStream);};
 const stop=()=>{if(recorder&&['recording','paused'].includes(recorder.state))recorder.stop();};
 const pause=()=>{if(!recorder)return;if(recorder.state==='recording'){recorder.pause();$('composerRecorderPause').textContent='Resume';$('webcamPause').setAttribute('aria-label','Resume recording');$('webcamPause').title='Resume recording';$('composerRecorderLive').textContent='Paused';}else if(recorder.state==='paused'){recorder.resume();$('composerRecorderPause').textContent='Pause';$('webcamPause').setAttribute('aria-label','Pause recording');$('webcamPause').title='Pause recording';$('composerRecorderLive').textContent='● Recording';}};
 $('composerRecorderStop').onclick=stop;
 $('composerRecorderPause').onclick=pause;
 $('webcamStop').onclick=stop;$('webcamPause').onclick=pause;
 $('webcamRecord').onclick=()=>{const source=$('facePreview').srcObject;if(!source?.active){toast('Open My camera first');return;}void startRecording(true,false,source);};
 $('webcamXRRecord').onclick=()=>{
  const canvas=window.solviEditor?.world?.renderer?.domElement;
  if(!canvas?.captureStream){toast('Virtual-view recording is unavailable in this browser');return;}
  if(canvas.width<1||canvas.height<1){toast('Virtual view is not rendering');return;}
  // Capture only the browser canvas, not the Quest passthrough cameras.
  void startRecording(true,false,canvas.captureStream(15));
 };
 $('composerRecorderCancel').onclick=discardRecording;
 $('composerRecorderDiscard').onclick=discardRecording;
 $('composerRecorderAttach').onclick=async()=>{if(!recordingFile)return;try{const [m,poster]=await Promise.all([uploadFile(recordingFile),pendingPoster(recordingFile)]);if(poster)m.poster=poster;pending.push(m);pending=pending.slice(-3);updatePending();discardRecording();toast('Recording attached to chat — press Send');}catch(e){toast(e.message);}};
 $('composerRecorderScene').onclick=async()=>{if(!recordingFile)return;try{const m=await uploadFile(recordingFile);const editor=window.solviEditor;if(!editor)throw Error('Scene editor unavailable');editor.addSceneMedia(m,{shape:m.mime?.startsWith('video/')?'screen':'orb',loop:false,autoplayDistance:0});discardRecording();toast('Recording added to scene');}catch(e){toast(e.message);}};
 $('composerRecorderFrame').onclick=async()=>{if(!recordingFile)return;try{
  const editor=window.solviEditor;if(!editor)throw Error('Scene editor unavailable');
  if(!['cube','plane'].includes(editor.selected?.userData.editorKind)||!editor.canEdit(editor.selected))throw Error('Select an editable cube or plane first');
  const m=await uploadFile(recordingFile);editor.surfaceDirectMedia=m;
  discardRecording();editor.startFaceDrawing('media');toast('Drag on the selected surface, then Enter to attach the recording');
 }catch(e){toast(e.message);}};
 window.addEventListener('pagehide',()=>{recordingCancelled=true;if(recorder&&['recording','paused'].includes(recorder.state))recorder.stop();cleanupRecording();});
}
// Profile photo and intro GIF deliberately use the same visible, video-only webcam.
// A user explicitly sees and controls the captured frame; permission failures are surfaced.
let profileCameraStream=null,profileCameraRecorder=null,profileCameraTimer=null,profilePhotoArmed=false;
const profilePreview=()=>document.getElementById('profileCameraPreview');
function closeProfileCamera(){
 clearInterval(profileCameraTimer);profileCameraTimer=null;
 if(profileCameraRecorder?.state==='recording')profileCameraRecorder.stop();
 profileCameraStream?.getTracks().forEach(track=>track.stop());profileCameraStream=null;
 const video=profilePreview();video.pause();video.srcObject=null;video.hidden=true;
 $('profileCameraControls').hidden=true;profilePhotoArmed=false;document.querySelector('#profilePhotoBadge .profile-avatar-live')?.remove();
 $('takeAvatarPhoto').textContent='Camera photo';
 if(profileCameraRecorder?.state!=='recording')$('recordIntro').textContent='Record 15s GIF';
}
async function openProfileCamera(){
 if(profileCameraStream?.active&&profilePreview().readyState>=2)return profilePreview();
 if(!navigator.mediaDevices?.getUserMedia)throw Error('Camera unavailable. Use HTTPS and allow camera access.');
 const preview=profilePreview();
 const stream=await navigator.mediaDevices.getUserMedia({video:{width:{ideal:640},height:{ideal:480},facingMode:'user'},audio:false});
 profileCameraStream=stream;preview.srcObject=stream;preview.muted=true;preview.playsInline=true;
 const badge=$('profilePhotoBadge');const live=document.createElement('video');live.className='profile-avatar-live';live.autoplay=true;live.muted=true;live.playsInline=true;live.srcObject=stream;badge.append(live);live.play().catch(()=>{});
 preview.hidden=false;$('profileCameraControls').hidden=false;
 try{await preview.play();
   if(preview.videoWidth<1||preview.videoHeight<1)await new Promise((resolve,reject)=>{
     const timer=setTimeout(()=>reject(Error('Webcam did not produce a frame')),6000);
     preview.addEventListener('loadeddata',()=>{clearTimeout(timer);resolve();},{once:true});
   });
   if(preview.videoWidth<1||preview.videoHeight<1)throw Error('Webcam frame unavailable');
   $('profileCameraHint').textContent='Live camera · ready';return preview;
 }catch(error){closeProfileCamera();throw error;}
}
async function cameraAvatar(){
 try{
  if(!profilePhotoArmed){await openProfileCamera();profilePhotoArmed=true;$('takeAvatarPhoto').textContent='Take photo';$('profileCameraHint').textContent='Adjust camera, then Take photo';return;}
  const video=await openProfileCamera();const canvas=document.createElement('canvas');canvas.width=320;canvas.height=320;
  const ctx=canvas.getContext('2d');const side=Math.min(video.videoWidth,video.videoHeight);
  ctx.drawImage(video,(video.videoWidth-side)/2,(video.videoHeight-side)/2,side,side,0,0,320,320);
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.88));if(!blob?.size)throw Error('Unable to capture camera image');
  let avatar='';
  if(online&&auth){const media=await uploadFile(new File([blob],'profile-camera.jpg',{type:'image/jpeg'}));avatar=media.id;
   const data=await api.req('/api/profile',{method:'PUT',body:JSON.stringify({...profileFields(),avatar})});
   me=data.user;saveLocal({...stored(),...me});
  }else{
   avatar=canvas.toDataURL('image/jpeg',.75);if(me){me.avatar=avatar;saveLocal(me);}
  }
  const image=$('profilePhotoBadge');image.replaceChildren();const img=document.createElement('img');img.src=online&&auth?URL.createObjectURL(blob):avatar;img.alt='Profile photo';image.append(img);
  if(me)identity();$('profileStatus').textContent='Camera photo saved';closeProfileCamera();
 }catch(error){$('profileStatus').textContent='Photo failed: '+error.message;}
}
async function recordIntroGif(){
 if(profileCameraRecorder?.state==='recording'){profileCameraRecorder.stop();return;}
 if(!online||!auth){$('profileStatus').textContent='Sign in to the backend to save a GIF';return;}
 try{
  const video=await openProfileCamera();
  if(typeof MediaRecorder==='undefined')throw Error('This browser does not support video recording');
  const mime=['video/webm;codecs=vp8','video/webm','video/mp4'].find(t=>MediaRecorder.isTypeSupported(t));
  if(!mime)throw Error('This browser cannot record WebM or MP4');
  const chunks=[],recording=new MediaRecorder(profileCameraStream,{mimeType:mime,videoBitsPerSecond:850000});
  profileCameraRecorder=recording;const began=Date.now();
  recording.addEventListener('dataavailable',e=>{if(e.data.size)chunks.push(e.data);});
  recording.addEventListener('stop',async()=>{
   clearInterval(profileCameraTimer);profileCameraTimer=null;$('recordIntro').disabled=true;
   $('recordIntro').textContent='Saving GIF…';
   try{
    const type=recording.mimeType.split(';')[0];const blob=new Blob(chunks,{type});
    if(!blob.size)throw Error('Camera recorded no frames');
    const media=await uploadFile(new File([blob],`intro-${Date.now()}.${type==='video/mp4'?'mp4':'webm'}`,{type}));
    const result=await api.req('/api/profile/intro',{method:'POST',body:JSON.stringify({id:media.id})});
    const image=$('introPreview');image.src=await api.mediaBlob(result.media.id);image.hidden=false;
    const badge=$('profilePhotoBadge');badge.replaceChildren();const animated=document.createElement('img');animated.src=image.src;animated.alt='Profile GIF';badge.append(animated);
    if(me){me.intro=result.media.id;saveLocal({...stored(),...me});}
    $('profileStatus').textContent=`GIF saved (${Math.min(15,(Date.now()-began)/1000).toFixed(1)} seconds captured)`;
   }catch(error){$('profileStatus').textContent='GIF failed: '+error.message;}
   finally{profileCameraRecorder=null;$('recordIntro').disabled=false;closeProfileCamera();}
  },{once:true});
  recording.start(500);$('profileStatus').textContent='Recording video from your webcam (no microphone).';
  const update=()=>{const remain=Math.max(0,Math.ceil((15000-(Date.now()-began))/1000));$('recordIntro').textContent=`Stop · ${remain}s`;if(remain===0&&recording.state==='recording')recording.stop();};
  update();profileCameraTimer=setInterval(update,200);
 }catch(error){$('profileStatus').textContent='GIF failed: '+error.message;closeProfileCamera();}
}
async function logoutProfile(){
 if(!me){$('profileStatus').textContent='This profile is not signed in. Export profile to preserve its recovery key, then choose Save / Sign in.';return;}
 if(!await confirmAction('Log out and clear this device’s SOLVI session?',{title:'Sign out'}))return;
 const oldAuth=auth;
 try{if(online&&oldAuth)await api.req('/api/logout',{method:'POST',body:'{}'});}
 catch(error){$('profileStatus').textContent='Server logout failed: '+error.message;return;}
 closeProfileCamera();tabChannel?.close();tabChannel=null;
 window.dispatchEvent(new Event('solvi:session-lost'));
 auth=null;me=null;clearAdminSession();clearPortraitCache();releaseChatAttachments();sessionPrompt=false;
 localStorage.removeItem('solvi-profile');sessionStorage.removeItem('solvi-tab');sessionStorage.removeItem('solvi-room');
 sessionStorage.removeItem('solvi-meta-session-key');sessionStorage.removeItem('solvi-elevenlabs-key');sessionStorage.removeItem(ROBOT_DEBUG_ALL_KEY);sessionStorage.removeItem('solvi-brain-debug-robots');
 // Reload clears existing room messages, object lists, media blobs and peer states.
 window.location.reload();
}
async function robotView(world){
 const robot=window.solviEditor?.robot();
 if(!robot)throw Error('Select a robot in Objects first, then choose Robot view.');
 return captureRobotView(world,robot);
}
function exportProfile(){const p=stored()||me;if(!p?.name){$('profileStatus').textContent='No local SOLVI profile to export.';return;}const data={format:'solvi-profile-v1',id:p.id,name:p.name,email:p.email,bio:p.bio,links:p.links,recovery:p.recovery||null};
 const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='solvi-profile-backup.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
 $('profileStatus').textContent='Backup contains your recovery key. Keep it private.';
}
async function importProfile(file){try{const data=JSON.parse(await file.text());if(data.format!=='solvi-profile-v1'||!data.name)throw Error('Invalid SOLVI profile file');
  clearPortraitCache();me=null;auth=null;saveLocal(data);fillProfile(data);$('profileLogout').hidden=true;$('profileStatus').textContent='Profile loaded. Select Save / Sign in to claim this session.';
  show('profileBackdrop',true);
 }catch(e){$('profileStatus').textContent=e.message;}}
async function adminLogin(){try{await unlockAdmin($('adminPassword').value);$('adminPassword').value='';await stats();}
 catch(e){$('adminStats').textContent=e.message;}}
async function stats(){const token=activeAdminToken();if(!token)return;try{const data=await api.req('/api/admin/stats',{headers:{'X-Solvi-Admin':token}});$('adminStats').textContent=JSON.stringify(data,null,2);}catch(e){$('adminStats').textContent=e.message;}}
async function loadMessages(){
 if(!online||!auth)return;
 try{
   const room=activeRoom,epoch=chatEpoch,request=++chatLoadSerial;
   if(chatClearingRoom===room)return;
   const data=await api.req('/api/messages?room='+encodeURIComponent(room));
   if(room!==activeRoom||epoch!==chatEpoch||request!==chatLoadSerial||chatClearingRoom===room)return;
   const cutoff=chatClearCutoffs.get(room);
   const messages=(data.messages||[]).filter(m=>!cutoff||String(m.created||'')>cutoff);
   const nextSignature=room+':'+messages.map(m=>m.id+':'+m.text).join('|')+':'+readPreferences().group;
   if(nextSignature===chatSignature)return;
   const oldIds=new Set(cachedMessages.map(m=>m.id));
   const hasLoaded=initialRoomLoads.has(room);
   const newcomers=hasLoaded?messages.filter(m=>!oldIds.has(m.id)&&m.user_id!==me?.id):[];
   cachedMessages=messages;chatSignature=nextSignature;
   const feed=$('chatFeed'),oldScrollTop=feed.scrollTop,wasFollowing=followChat||atChatBottom(feed);
   clearChatAttachments();feed.replaceChildren();lastBubbleEntry=null;renderingChat=true;
   suppressRobotSpeech=true;try{
    const debugEntries=localBrainTrace.filter(x=>x.room===room&&robotDebugAllowed(x.robotId)).slice(-100);
    // Persistent chat, presence and local debug events belong to ONE timeline.
    // Appending traces after history made older debug events appear at the bottom.
    // Initial room changes render a bounded window; older rows can be requested
    // without overwhelming the main thread or initiating every media download.
    const timeline=chatTimeline([...messages,...debugEntries],roomActivities.get(room)||[]);
    const hiddenCount=Math.max(0,timeline.length-chatVisibleLimit);
    if(hiddenCount){const older=document.createElement('button');older.type='button';older.className='chat-load-older';older.textContent=`Show earlier messages (${hiddenCount} remaining)`;
     older.onclick=()=>{chatVisibleLimit+=180;chatSignature='';void loadMessages();};feed.append(older);}
    let painted=0;
    for(const item of timeline.slice(-chatVisibleLimit)){
     if(room!==activeRoom||epoch!==chatEpoch||request!==chatLoadSerial)break;
     if(item.type==='message')await bubble(item.entry);
     else if(item.type==='presence')chatSystemLine(item.entry.name+(item.entry.action==='left'?' left the room':' joined the room'));
     else chatSystemLine(item.text,item.type);
     // Yield an actual frame, not just a microtask, on large realm histories.
     if(++painted%16===0)await new Promise(resolve=>requestAnimationFrame(resolve));
    }
   }finally{suppressRobotSpeech=false;renderingChat=false;}
   if(room!==activeRoom||epoch!==chatEpoch||request!==chatLoadSerial)return;
   if(wasFollowing)scrollChatToLatest(true);else{feed.scrollTop=oldScrollTop;followChat=false;updateChatPageDown();}
   initialRoomLoads.add(room);
   if(newcomers.length)playCue('incoming');
   for(const entry of newcomers)if(entry.role==='assistant')robotSpeech?.speak(entry);
   for(const entry of newcomers)if(entry.role==='user')window.dispatchEvent(new CustomEvent('solvi:peer-message',{detail:{userId:entry.user_id,text:entry.text}}));
 }catch(e){toast(e.message);}
}
function exportMessages(format='json'){
 if(!me){show('profileBackdrop',true);return;}
 const extension=format==='md'?'md':'json';
 const text=exportRoomTranscript(cachedMessages,activeRoom,format);
 const blob=new Blob([text],{type:format==='md'?'text/markdown':'application/json'});
 const url=URL.createObjectURL(blob);const anchor=document.createElement('a');anchor.href=url;
 anchor.download=`solvi-${activeRoom}-chat-${new Date().toISOString().slice(0,16).replace(':','-')}.${extension}`;
 anchor.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
}
const exportedChatRooms=new Set();
/** Admin-only, full-room export is separate from the 80-message live chat view. */
async function exportAllRoomChat(){
 if(!activeAdminToken())return toast('Unlock Administrator in Profile');
 const room=activeRoom,status=$('adminChatStatus');status.textContent='Exporting full realm transcript…';
 try{
  const data=await api.req('/api/admin/room-chat/export?room='+encodeURIComponent(room));
  const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'});
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`solvi-${room}-full-chat-${new Date().toISOString().slice(0,10)}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
  exportedChatRooms.add(room);status.textContent=`Exported ${data.count} messages from ${data.title}. Media references included; binary media not included.`;
 }catch(e){status.textContent='Export failed: '+e.message;}
}
async function clearAllRoomChat(){
 if(!activeAdminToken())return toast('Unlock Administrator in Profile');
 const room=activeRoom, title=$('roomSelect').selectedOptions[0]?.textContent||room;
 if(!exportedChatRooms.has(room))return toast('Export the full realm chat transcript before clearing it.');
 if(!await exactNameAction(`Permanently remove ALL chat messages from "${title}"? A full transcript export is required. Other realms, scene objects and uploaded media are unaffected.`,title,{title:'Clear realm conversation',confirmLabel:'Delete realm chat'}))return;
 const status=$('adminChatStatus');status.textContent='Deleting messages…';chatClearingRoom=room;chatLoadSerial++;
 // Immediately detach stale rows while the server performs the irreversible clear.
 invalidateChatRoom(room,{dropTraces:true});
 try{const result=await api.req('/api/admin/room-chat/clear',{method:'POST',body:JSON.stringify({room,exact_name:title,confirm:true})});
  status.textContent=`Deleted ${result.deleted} messages in ${title}.`;exportedChatRooms.delete(room);
  chatClearCutoffs.set(room,String(result.cleared_at||new Date().toISOString()));invalidateChatRoom(room,{dropTraces:true});
 }catch(e){status.textContent='Delete failed: '+e.message;invalidateChatRoom(room,{dropTraces:true});}
 finally{if(chatClearingRoom===room)chatClearingRoom=null;}
 if(room===activeRoom)await loadMessages();
}
async function configureRooms(){
 const select=$('roomSelect');if(!select)return;
 let rooms=[{id:'main',title:'Main realm'}];
 if(online&&auth){try{rooms=(await api.req('/api/rooms')).rooms||rooms;}catch(e){toast(e.message);}}
 if(!rooms.some(room=>room.id===activeRoom))activeRoom='main';localStorage.setItem('solvi-last-realm',activeRoom);if(me?.id)localStorage.setItem('solvi-last-realm-'+me.id,activeRoom);window.solviRoom=activeRoom;
 select.replaceChildren(...rooms.map(room=>new Option(room.title,room.id)));select.value=activeRoom;
 const openGallery=$('realmGalleryButton');if(openGallery){const label=openGallery.querySelector('.ui-button-label');if(label)label.textContent=select.selectedOptions[0]?.textContent||'Realms';else openGallery.textContent=select.selectedOptions[0]?.textContent||'Realms';}
 $('roomChatTitle').textContent=select.selectedOptions[0]?.textContent+' · messages';
 window.solviRoomCards=rooms;
 select.onchange=()=>{
   // Switching rooms must never render a thumbnail or interrupt the WebGL context.
   environmentAutosave?.flushAll();policyAutosave?.flushAll();
   const previousRoom=activeRoom;
   activeRoom=select.value;window.solviRoom=activeRoom;sessionStorage.setItem('solvi-room',activeRoom);localStorage.setItem('solvi-last-realm',activeRoom);if(me?.id)localStorage.setItem('solvi-last-realm-'+me.id,activeRoom);
   const realmTitle=select.selectedOptions[0]?.textContent||'Main realm';
   $('roomChatTitle').textContent=realmTitle+' · messages';
   const nav=$('realmGalleryButton'),navLabel=nav?.querySelector('.ui-button-label');
   if(navLabel)navLabel.textContent=realmTitle;else if(nav)nav.textContent=realmTitle;
   invalidateChatRoom(activeRoom);followChat=true;playCue('leave');
   window.dispatchEvent(new CustomEvent('solvi:room-changed',{detail:{room:activeRoom,previousRoom}}));
 };
}
const envFieldIds={fogEnabled:'envFogEnabled',gridEnabled:'envGridEnabled',fogColor:'envFogColor',
 gridColor:'envGridColor',floorSize:'envFloorSize',floorColor:'envFloorColor',floorTexture:'envFloorTexture',fogNear:'envFogNear',fogFar:'envFogFar',
 backgroundColor:'envBackgroundColor',skyType:'envSkyType',skyTop:'envSkyTop',skyHorizon:'envSkyHorizon',
 skySpeed:'envSkySpeed',skyIntensity:'envSkyIntensity',starDensity:'envStarDensity',viewDistance:'envViewDistance'};
let savedRoomEnvironment={...ENVIRONMENT_DEFAULTS};
let environmentAutosave=null,policyAutosave=null;
function fillEnvironmentFields(settings){
 const values=normalizeEnvironment(settings);
 for(const [key,id] of Object.entries(envFieldIds)){
  const element=$(id);if(!element)continue;
  if(element.type==='checkbox')element.checked=values[key];else element.value=String(values[key]);
 }
}
function readEnvironmentFields(){
 const input={};for(const [key,id] of Object.entries(envFieldIds)){
  const element=$(id);if(!element)continue;
  input[key]=element.type==='checkbox'?element.checked:element.type==='number'||element.type==='range'?Number(element.value):element.value;
 }
 return normalizeEnvironment(input);
}
function readWorldPolicyFields(){return {objects:$('worldObjectsPolicy').value,robots:$('worldRobotsPolicy').value,physics:Number($('worldPhysicsEnabled').value)};}
let lastAppliedPhysics=null,lastAppliedPolicyRoom=null,lastAppliedEnvironmentRoom=null;
function applyWorldPolicy(policy){
 const old=window.solviRoomPolicy||{};
 window.solviRoomPolicy={objects:policy.objects||'open',robots:policy.robots||'open',physics:Number(policy.physics)||0,serverManaged:policy.serverManaged===true};
 const badge=$('persistentRealmStatus');if(badge){badge.hidden=!window.solviRoomPolicy.serverManaged;if(!badge.hidden)badge.textContent='Persistent realm · checking server runtime…';}
 if(window.solviRoomPolicy.serverManaged){window.solviEditor?.transform?.detach();}
 for(const id of ['worldObjectsPolicy','worldRobotsPolicy','worldPhysicsEnabled'])$(id).disabled=window.solviRoomPolicy.serverManaged;
 for(const [id,key] of [['worldObjectsPolicy','objects'],['worldRobotsPolicy','robots']])$(id).value=window.solviRoomPolicy[key];
 $('worldPhysicsEnabled').value=String(window.solviRoomPolicy.physics);
 const nextPhysics=Boolean(window.solviRoomPolicy.physics);
 if(lastAppliedPhysics!==nextPhysics){
  lastAppliedPhysics=nextPhysics;
  const editor=window.solviEditor;
  // Defer costly collider construction until a destination realm has finished
  // removing and loading its scene objects.
  if(editor&&!editor.realmTransitioning)Promise.resolve(editor.physics.setEnabled(nextPhysics)).then(()=>editor.updateInspector()).catch(e=>toast('Physics unavailable: '+e.message));
 }
 if(old.objects!==window.solviRoomPolicy.objects||old.robots!==window.solviRoomPolicy.robots||old.physics!==window.solviRoomPolicy.physics||old.serverManaged!==window.solviRoomPolicy.serverManaged)window.solviEditor?.refreshList();
}
function autosaveWorldStatus(){
 const status=$('worldSettingsStatus');if(!status)return;
 const entries=[environmentAutosave?.status(activeRoom),policyAutosave?.status(activeRoom)].filter(Boolean);
 const error=entries.find(e=>e.state==='error');
 if(error){status.textContent='Not saved · '+(error.error?.message||'Request failed')+' · edits kept locally';return;}
 if(entries.some(e=>e.state==='saving')){status.textContent='Saving…';return;}
 if(entries.some(e=>e.pending)){status.textContent='Saving shortly…';return;}
 status.textContent=entries.some(e=>e.state==='saved')?'Saved automatically':'Changes save automatically';
}
function useRoomEnvironment(value){
 savedRoomEnvironment=normalizeEnvironment(value);
 const live=environmentAutosave?.draft(activeRoom)||savedRoomEnvironment;
 fillEnvironmentFields(live);
 const world=window.solviEditor?.world;
 if(world&&JSON.stringify(world.environment)!==JSON.stringify(live))world.applyEnvironment(live);
}
async function loadRoomEnvironment(){
 const requestedRoom=activeRoom;
 // Pending drafts are authoritative until the server confirms them. Never roll
 // an unsaved change back when opening the drawer or loading the room.
 // Avoid flashing the default world and rebuilding GPU textures on every open.
 if(lastAppliedEnvironmentRoom!==requestedRoom){
  lastAppliedEnvironmentRoom=requestedRoom;
  useRoomEnvironment(environmentAutosave?.draft(requestedRoom)||ENVIRONMENT_DEFAULTS);
 }
 if(!online||!auth){
  let local=null;try{local=JSON.parse(localStorage.getItem('solvi-local-environment-'+requestedRoom)||'null');}catch{}
  if(requestedRoom===activeRoom&&local)useRoomEnvironment(local);
  return;
 }
 try{const data=await api.req('/api/room/environment?room='+encodeURIComponent(requestedRoom));
  if(requestedRoom===activeRoom)useRoomEnvironment(data.environment);
 }catch(error){if(requestedRoom===activeRoom&&!environmentAutosave?.pending(requestedRoom))$('worldSettingsStatus').textContent=error.message;}
}
async function loadWorldSettings(){
 const requestedRoom=activeRoom;
 environmentAutosave?.restore(requestedRoom);policyAutosave?.restore(requestedRoom);
 const draft=policyAutosave?.draft(requestedRoom);
 let localPolicy=null;if(!online||!auth){try{localPolicy=JSON.parse(localStorage.getItem('solvi-local-policy-'+requestedRoom)||'null');}catch{}}
 // Opening World Settings in the same realm must never briefly turn physics off.
 // Only apply an initial default when entering a different realm; prefer a draft.
 if(lastAppliedPolicyRoom!==requestedRoom){
  lastAppliedPolicyRoom=requestedRoom;
  applyWorldPolicy(draft||localPolicy||{objects:'open',robots:'open',physics:0});
 }else if(draft)applyWorldPolicy(draft);
 if(online&&auth){try{
   const data=await api.req('/api/room/settings?room='+encodeURIComponent(requestedRoom));
   if(requestedRoom!==activeRoom)return;
   applyWorldPolicy(data.policy.serverManaged?data.policy:(policyAutosave?.draft(requestedRoom)||data.policy));
  }catch(error){if(requestedRoom===activeRoom&&!policyAutosave?.pending(requestedRoom))toast(error.message);}}
 await loadRoomEnvironment();autosaveWorldStatus();
}
function setupWorldSettings(){
 const xrRange=$('xrTeleportMaxDistance');
 if(xrRange){
  const world=window.solviEditor?.world;
  xrRange.value=String(world?.xrTeleportDistance||localStorage.getItem('solvi-xr-teleport-range')||5);
  xrRange.addEventListener('change',()=>{
   const live=window.solviEditor?.world;
   if(!live?.setXRTeleportDistance)return;
   xrRange.value=String(live.setXRTeleportDistance(xrRange.value));
  });
 }
 fillEnvironmentFields(ENVIRONMENT_DEFAULTS);
 environmentAutosave=createRoomAutosave({storage:localStorage,storagePrefix:'solvi-world-env-draft-',delay:500,
  onStatus:(room)=>{if(room===activeRoom)autosaveWorldStatus();},
  async persist(room,environment){
   if(online&&auth)return api.req('/api/room/environment',{method:'PUT',body:JSON.stringify({room,environment})});
   localStorage.setItem('solvi-local-environment-'+room,JSON.stringify(environment));return {environment};
  },
  onSaved(room,_value,result){if(room===activeRoom)useRoomEnvironment(result.environment);}
 });
 policyAutosave=createRoomAutosave({storage:localStorage,storagePrefix:'solvi-world-policy-draft-',delay:200,
  onStatus:(room)=>{if(room===activeRoom)autosaveWorldStatus();},
  async persist(room,policy){
   if(online&&auth)return api.req('/api/room/settings',{method:'PUT',body:JSON.stringify({room,...policy})});
   localStorage.setItem('solvi-local-policy-'+room,JSON.stringify(policy));return {policy};
  },
  onSaved(room,_value,result){if(room===activeRoom)applyWorldPolicy(result.policy);}
 });
 environmentAutosave.restore(activeRoom);policyAutosave.restore(activeRoom);
 const retryPending=()=>{environmentAutosave.retry(activeRoom);policyAutosave.retry(activeRoom);};
 $('worldSettingsButton').onclick=()=>{
  $('worldSettingsDrawer').hidden=false;
  // Always refresh settings asynchronously, retaining the current GPU state.
  // Do not trigger pending writes simply by opening the drawer.
  void loadWorldSettings();
  autosaveWorldStatus();
 };
 $('closeWorldSettings').onclick=()=>{
  $('worldSettingsDrawer').hidden=true;
  // Closing must never revert the live scene or throw away a local edit.
  void environmentAutosave.flush(activeRoom);void policyAutosave.flush(activeRoom);
 };
 $('worldSettingsDrawer').onpointerdown=e=>{if(e.target===$('worldSettingsDrawer'))$('closeWorldSettings').click();};
 $('resetWorldEnvironment').onclick=async()=>{
  if(!await confirmAction('Restore the default room appearance? This change will save automatically.',{title:'Reset room appearance'}))return;
  fillEnvironmentFields(ENVIRONMENT_DEFAULTS);
  window.solviEditor?.world?.applyEnvironment(ENVIRONMENT_DEFAULTS);
  environmentAutosave.update(activeRoom,ENVIRONMENT_DEFAULTS,{immediate:true});
 };
 const envInputIds=new Set(Object.values(envFieldIds));
 const changeEnvironment=e=>{
  if(!envInputIds.has(e.target?.id))return;
  if(e.target.type==='number'&&e.target.value.trim()==='')return;
  const env=readEnvironmentFields();window.solviEditor?.world?.applyEnvironment(env);
  environmentAutosave.update(activeRoom,env,{immediate:e.type==='change'});
 };
 $('worldSettingsDrawer').addEventListener('input',changeEnvironment);
 $('worldSettingsDrawer').addEventListener('change',changeEnvironment);
 for(const id of ['worldObjectsPolicy','worldRobotsPolicy','worldPhysicsEnabled']){
  $(id).addEventListener('change',()=>{
   const policy=readWorldPolicyFields();applyWorldPolicy(policy);
   policyAutosave.update(activeRoom,policy,{immediate:true});
  });
 }
 window.addEventListener('online',()=>{environmentAutosave.retryAll();policyAutosave.retryAll();});
 window.addEventListener('solvi:authenticated',()=>{environmentAutosave.retryAll();policyAutosave.retryAll();});
 window.addEventListener('pagehide',()=>{environmentAutosave.flushAll();policyAutosave.flushAll();});
 window.addEventListener('solvi:world-policy',e=>{
  if(e.detail.room!==activeRoom)return;
  if(!policyAutosave.pending(activeRoom))applyWorldPolicy(e.detail.policy);
 });
 window.addEventListener('solvi:room-environment',e=>{
  if(e.detail.room===activeRoom)useRoomEnvironment(e.detail.environment);
 });
 autosaveWorldStatus();
}

function configureDragging(){
 let windowZ=210;
 const toFront=panel=>{
  if(!panel||panel.hidden)return;
  // Rebase occasionally; z-index never grows without bound during long sessions.
  if(windowZ>6000){windowZ=210;for(const id of ['scenePanel','propertiesPanel','addMenu','chatPanel','editorToolbox','robotBrainsPanel','diagnosticsPanel','robotRoutinePanel','webcamPanel','robotInventoryPanel'])document.getElementById(id)?.style.removeProperty('--solvi-window-z');}
  panel.style.setProperty('--solvi-window-z',String(++windowZ));
 };
 window.solviBringWindowToFront=toFront;
 document.addEventListener('pointerdown',event=>{
  const panel=event.target.closest?.('#scenePanel,#propertiesPanel,#wallPanel,#addMenu,#chatPanel.windowed,#editorToolbox,#robotBrainsPanel,#diagnosticsPanel,#robotRoutinePanel,#webcamPanel,#robotInventoryPanel');
  if(panel)toFront(panel);
 },true);
 const panelIds=['scenePanel','propertiesPanel','wallPanel','addMenu','chatPanel','editorToolbox','robotBrainsPanel','diagnosticsPanel','curveDrawPanel','surfaceDrawPanel','webcamPanel','robotRoutinePanel','robotInventoryPanel'];
 const save=(id,panel)=>{
   const rect=panel.getBoundingClientRect();
   const data={left:rect.left,top:rect.top,minimized:panel.classList.contains('minimized'),windowed:panel.classList.contains('windowed')};
   if(id==='chatPanel'||id==='robotBrainsPanel'){data.width=panel.offsetWidth;data.height=panel.offsetHeight;}
   localStorage.setItem('solvi-window-'+id,JSON.stringify(data));
 };
 window.solviSaveWindow=save;
 for(const id of panelIds){
  const panel=$(id),handle=panel?.querySelector('.drag-handle');if(!panel||!handle)continue;
  try{const stored=JSON.parse(localStorage.getItem('solvi-window-'+id)||'null');if(stored){
    if(stored.minimized!==undefined&&id!=='scenePanel')panel.classList.toggle('minimized',stored.minimized);
    if(id==='robotBrainsPanel'&&Number(stored.width)>=350){panel.style.width=Math.min(innerWidth-24,stored.width)+'px';if(Number(stored.height)>=340)panel.style.height=Math.min(innerHeight-24,stored.height)+'px';}
    if(id==='chatPanel'&&stored.windowed){panel.classList.add('windowed');panel.style.setProperty('--chat-width',stored.width+'px');panel.style.setProperty('--chat-height',stored.height+'px');$('chatModeButton').textContent='Hide chat';$('chatModeButton').setAttribute('aria-label','Chat window · hide chat');}
    if(id!=='chatPanel'||stored.windowed){
      const x=Math.max(4,Math.min(innerWidth-100,Number(stored.left)||0)),y=Math.max(45,Math.min(innerHeight-60,Number(stored.top)||70));
      if(id==='chatPanel'){panel.style.setProperty('--chat-left',x+'px');panel.style.setProperty('--chat-top',y+'px');}
      else{panel.style.left=x+'px';panel.style.top=y+'px';panel.style.right='auto';panel.style.bottom='auto';}
    }
  }}catch{}
  let delta=null;
  handle.addEventListener('pointerdown',event=>{
    if(event.target.closest('button,input,select'))return;
    if(id==='chatPanel'&&!panel.classList.contains('windowed'))return;
    toFront(panel);const rect=panel.getBoundingClientRect();delta={x:event.clientX-rect.left,y:event.clientY-rect.top};
    if(id==='scenePanel'||id==='propertiesPanel'||id==='wallPanel')panel.style.bottom='auto';
    handle.setPointerCapture(event.pointerId);event.preventDefault();
  });
  handle.addEventListener('pointermove',event=>{if(!delta)return;
    const x=Math.max(4,Math.min(innerWidth-95,event.clientX-delta.x));
    const y=Math.max(45,Math.min(innerHeight-55,event.clientY-delta.y));
    if(id==='chatPanel'){panel.style.setProperty('--chat-left',x+'px');panel.style.setProperty('--chat-top',y+'px');}
    else{panel.style.left=x+'px';panel.style.top=y+'px';panel.style.right='auto';panel.style.bottom='auto';}
  });
  const release=()=>{if(delta)save(id,panel);delta=null;};handle.addEventListener('pointerup',release);handle.addEventListener('pointercancel',release);
  if(id==='robotBrainsPanel'&&typeof ResizeObserver!=='undefined'){const ro=new ResizeObserver(()=>{if(!panel.hidden)save(id,panel);});ro.observe(panel);}
  panel.addEventListener('click',event=>{if(event.target.closest('#toolboxMinimize,#minimizeScenePanel,#closeScenePanel,#closeProperties'))requestAnimationFrame(()=>save(id,panel));});
  const opened=new MutationObserver(()=>{if(!panel.hidden&&(id!=='chatPanel'||panel.classList.contains('windowed')))toFront(panel);});
  opened.observe(panel,{attributes:true,attributeFilter:['hidden']});
 }
}
function setupNewRoom(){
 const backdrop=$('realmGalleryBackdrop'),holder=$('realmGalleryCards');
 async function openGallery(){
  // Opening the realm chooser must not synchronously force a WebGL render,
  // GPU readback or canvas encoding; cached thumbnails remain visible.
  try{if(online&&auth)window.solviRoomCards=(await api.req('/api/rooms')).rooms||window.solviRoomCards;}
  catch(error){toast(error.message);}
  holder.replaceChildren(makeRealmCards(window.solviRoomCards||[{id:'main',title:'Main realm'}],activeRoom));
  updateRealmActions();show('realmGalleryBackdrop',true);
 }
 const selectedArchiveRoom=()=>holder.querySelector('.realm-export-check:checked')?.dataset.room||'';
 const selectedCard=()=> (window.solviRoomCards||[]).find(r=>r.id===selectedArchiveRoom());
 const updateRealmActions=()=>{const card=selectedCard(),manage=!!card?.canManage;
  $('realmCloneButton').disabled=!card;
  $('realmRenameButton').disabled=!manage;
  $('realmDeleteButton').disabled=!manage||card?.id==='main';
  $('realmExportButton').disabled=!card;
  $('realmImportAssetsButton').disabled=!manage;
 };
 holder.addEventListener('change',event=>{if(!event.target.matches('.realm-export-check'))return;for(const check of holder.querySelectorAll('.realm-export-check'))if(check!==event.target)check.checked=false;updateRealmActions();});
 const exportRealm=async()=>{
  const id=selectedArchiveRoom();if(!id)return toast('Select a realm checkbox to export');
  const mode=$('realmExportMode').value,button=$('realmExportButton');button.disabled=true;$('realmArchiveStatus').textContent='Preparing '+mode+' archive…';
  try{
   const response=await fetch('/api/realms/'+encodeURIComponent(id)+'/export?mode='+encodeURIComponent(mode),{headers:{Authorization:'Bearer '+auth.token,'X-Solvi-Tab':tab}});
   if(!response.ok){const info=await response.json();throw Error((info.error||'Export unavailable')+(info.missing?.length?' Missing: '+info.missing.join(', '):''));}
   const blob=await response.blob(),url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=id+(mode==='json'?'.realm.json':'-'+mode+'.tar.gz');link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
   $('realmArchiveStatus').textContent='Export complete · '+(blob.size/1048576).toFixed(1)+' MB';
  }catch(e){$('realmArchiveStatus').textContent=e.message;toast(e.message);}finally{button.disabled=false;}
 };
 $('realmExportButton').onclick=exportRealm;
 let archiveImportMode='realm';
 $('realmImportButton').onclick=()=>{archiveImportMode='realm';$('realmArchiveFile').click();};
 $('realmImportAssetsButton').onclick=()=>{if(!selectedArchiveRoom())return toast('Select a realm to receive the assets');archiveImportMode='assets';$('realmArchiveFile').click();};
 $('realmArchiveFile').onchange=async event=>{
  const file=event.target.files?.[0];event.target.value='';if(!file)return;
  const confirmText=archiveImportMode==='realm'?'Create a new realm from this archive?':'Import media/models into the selected realm?';
  if(!await confirmAction(confirmText,{title:'Import realm archive',confirmLabel:'Import'}))return;
  const data=new FormData();data.append('file',file);data.append('mode',archiveImportMode);
  if(archiveImportMode==='assets')data.append('room',selectedArchiveRoom());
  $('realmArchiveStatus').textContent='Importing and validating archive…';
  try{const out=await api.req('/api/realms/import',{method:'POST',body:data});await configureRooms();await openGallery();$('realmArchiveStatus').textContent=`Import complete: ${out.objects||0} scene objects, ${out.media} media, ${out.models} models, ${out.avatars||0} avatars · ${out.room}`;}
  catch(e){$('realmArchiveStatus').textContent='Import failed; no partial realm created. '+e.message;toast(e.message);}
 };
 const refreshRealms=async()=>{await configureRooms();await openGallery();};
 $('realmCloneButton').onclick=async()=>{
  const card=selectedCard();if(!card)return;
  const btn=$('realmCloneButton');btn.disabled=true;$('realmArchiveStatus').textContent='Cloning '+card.title+'…';
  try{const out=await api.req('/api/rooms/'+encodeURIComponent(card.id)+'/clone',{method:'POST'});
   await refreshRealms();$('realmArchiveStatus').textContent='Cloned '+card.title+' → '+out.room.title+' · '+out.objects+' objects; existing media and models kept';
  }catch(e){$('realmArchiveStatus').textContent=e.message;toast(e.message);}finally{updateRealmActions();}
 };
 $('realmRenameButton').onclick=async()=>{
  const card=selectedCard();if(!card?.canManage)return;
  const title=await textEntry('New realm name',card.title);if(!title||title.trim()===card.title)return;
  try{await api.req('/api/rooms/'+encodeURIComponent(card.id),{method:'PATCH',body:JSON.stringify({title:title.trim()})});await refreshRealms();}
  catch(e){$('realmArchiveStatus').textContent=e.message;toast(e.message);}
 };
 $('realmDeleteButton').onclick=async()=>{
  const card=selectedCard();if(!card?.canManage||card.id==='main')return;
  if(!await exactNameAction(`Permanently delete realm "${card.title}" and its objects, messages and settings. This cannot be undone.`,card.title,{title:'Delete realm permanently',confirmLabel:'Delete realm'}))return;
  const exact=card.title;
  try{await api.req('/api/rooms/'+encodeURIComponent(card.id),{method:'DELETE',body:JSON.stringify({confirm_title:exact})});
   try{localStorage.removeItem('solvi-realm-preview-v1-'+card.id);}catch{}
   if(activeRoom===card.id){activeRoom='main';window.solviRoom='main';}
   await refreshRealms();$('realmArchiveStatus').textContent='Deleted realm '+card.title;
  }catch(e){$('realmArchiveStatus').textContent=e.message;toast(e.message);}
 };
 holder.addEventListener('click',event=>{
  const btn=event.target.closest('button.realm-card');if(!btn)return;
  if(![...$('roomSelect').options].some(o=>o.value===btn.dataset.room))return;
  $('roomSelect').value=btn.dataset.room;$('roomSelect').dispatchEvent(new Event('change'));
  show('realmGalleryBackdrop',false);
 });
 $('realmGalleryButton').onclick=openGallery;
 $('closeRealmGallery').onclick=()=>show('realmGalleryBackdrop',false);
 $('newRealmFromGallery').onclick=()=>{show('realmGalleryBackdrop',false);$('createRoom').click();};
 $('createRoom').onclick=()=>{show('roomBackdrop',true);$('roomTitle').focus();};
 $('closeRoom').onclick=()=>show('roomBackdrop',false);
 $('roomTitle').addEventListener('input',()=>{if(!$('roomSlug').dataset.touched)$('roomSlug').value=$('roomTitle').value.toLowerCase().trim().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');});
 $('roomSlug').addEventListener('input',()=>{$('roomSlug').dataset.touched='1';});
 $('saveRoom').onclick=async()=>{
  if(!online||!auth){$('roomError').textContent='Backend required';return;}
  try{const room=(await api.req('/api/rooms',{method:'POST',body:JSON.stringify({id:$('roomSlug').value,title:$('roomTitle').value})})).room;
    show('roomBackdrop',false);await configureRooms();$('roomSelect').value=room.id;$('roomSelect').dispatchEvent(new Event('change'));
  }catch(e){$('roomError').textContent=e.message;}
 };
}
function setupSettings(){
 const current=readPreferences();applyPreferences(current);
 const settings=$('settingsDrawer');
 function paint(p){
  $('accentColor').value=p.accent;$('interfaceTheme').value=p.theme||'midnight';$('bubbleOpacity').value=p.opacity;
  $('uiScale').value=uiScalePercent(p.uiScale);$('uiScaleNumber').value=uiScalePercent(p.uiScale);$('uiScaleOutput').textContent=uiScalePercent(p.uiScale)+'%';
  $('uiFontTheme').value=['system','sans','rounded','serif','mono','installed'].includes(p.fontTheme)?p.fontTheme:'system';
  $('uiCustomFont').value=p.customFont||'';$('uiCustomFontLabel').hidden=p.fontTheme!=='installed';
  const mode=p.labelMode==='auto'?(matchMedia('(max-width:750px)').matches?'icon':'both'):p.labelMode;
  const opt=settings.querySelector(`input[name=buttonLabels][value="${mode}"]`);if(opt)opt.checked=true;
  for(const btn of $('themePresetGallery').querySelectorAll('button')){const active=btn.dataset.theme===p.theme;btn.setAttribute('aria-pressed',String(active));btn.classList.toggle('active',active);}
  for(const btn of $('themeSwatches').querySelectorAll('button'))btn.setAttribute('aria-pressed',String(btn.dataset.color===p.accent));
  for(const [id,key] of [['bubbleBackgrounds','backgrounds'],['bubbleBorders','borders'],['groupMessages','group'],['soundEffects','sounds'],['flipHead','flipHead'],['flatButtons','flatButtons'],['noShadows','noShadows'],['noBlur','noBlur'],['deleteConfirm','deleteConfirm']])$(id).checked=!!p[key];
 }
 paint(current);
 $('settingsButton').onclick=()=>{settings.hidden=false;show('profileBackdrop',false);};
 $('closeSettings').onclick=()=>{settings.hidden=true;};
 settings.addEventListener('pointerdown',e=>{if(e.target===settings)settings.hidden=true;});
 const apply=(patch)=>{const prefs=updatePreferences(patch);paint(prefs);if('group' in patch){chatSignature='';loadMessages();}};
 for(const control of settings.querySelectorAll('input[name=buttonLabels]'))control.onchange=e=>{if(e.target.checked)apply({labelMode:e.target.value});};
 for(const [id,key] of [['flatButtons','flatButtons'],['noShadows','noShadows'],['noBlur','noBlur'],['deleteConfirm','deleteConfirm']])$(id).onchange=e=>apply({[key]:e.target.checked});
 // Stage size edits inside the unscaled settings drawer. Applying is explicit so the slider never moves under the pointer.
 const stageScale=value=>{const number=uiScalePercent(value);$('uiScale').value=number;$('uiScaleNumber').value=number;$('uiScaleOutput').textContent=number+'%';};
 $('uiScale').oninput=e=>stageScale(e.target.value);
 $('uiScaleNumber').oninput=e=>{const n=Number(e.target.value);if(Number.isFinite(n)&&n>=50&&n<=200)stageScale(n);};
 $('applyUiScale').onclick=()=>apply({uiScale:uiScalePercent($('uiScaleNumber').value)});
 $('uiScaleNumber').addEventListener('keydown',e=>{if(e.key==='Enter'){$('applyUiScale').click();e.preventDefault();}});
 $('useSystemFont').onclick=()=>apply({fontTheme:'system',customFont:''});
 $('browseLocalFonts').onclick=async()=>{const status=$('fontBrowseStatus'),list=$('localFontList');if(typeof window.queryLocalFonts!=='function'){status.textContent='Font listing is unsupported here. Select Installed font and enter its family name.';$('uiFontTheme').value='installed';$('uiFontTheme').dispatchEvent(new Event('change'));return;}
 try{const fonts=await window.queryLocalFonts();const unique=[...new Set(fonts.map(f=>safeFontName(f.family)).filter(Boolean))].sort();list.replaceChildren(new Option('Select a font…',''));for(const name of unique)list.add(new Option(name,name));list.hidden=false;status.textContent=unique.length+' installed font families available.';}catch{status.textContent='Font permission unavailable. Enter an installed font name manually.';}};
 $('localFontList').onchange=e=>{if(e.target.value)apply({fontTheme:'installed',customFont:safeFontName(e.target.value)});};
 $('uiFontTheme').onchange=e=>apply({fontTheme:e.target.value});
 $('uiCustomFont').onchange=e=>{const name=safeFontName(e.target.value);if(e.target.value.trim()&&!name){e.target.setCustomValidity('Use a font family name with letters, numbers, spaces, periods, underscores or hyphens.');e.target.reportValidity();return;}e.target.setCustomValidity('');apply({customFont:name});};
 $('resetUiPreferences').onclick=()=>{apply({labelMode:'auto',uiScale:100,fontTheme:'system',customFont:''});};
 const themeNames={midnight:'Midnight',light:'Light',dark:'Dark',ocean:'Ocean',forest:'Forest',dusk:'Dusk',contrastDark:'High contrast · dark',contrastLight:'High contrast · light'};
 for(const [key,theme] of Object.entries(THEME_PRESETS)){const btn=document.createElement('button');btn.type='button';btn.className='theme-preset';btn.dataset.theme=key;btn.setAttribute('aria-label',`Choose ${themeNames[key]} colour theme`);btn.setAttribute('aria-pressed',String(key===current.theme));
  const strip=document.createElement('span');strip.className='theme-preview-strip';strip.setAttribute('aria-hidden','true');for(const color of [theme.background,theme.panel,theme.accent]){const colorSpan=document.createElement('span');colorSpan.style.backgroundColor=color;strip.append(colorSpan);}
  const label=document.createElement('span');label.textContent=themeNames[key];btn.append(strip,label);btn.onclick=()=>apply({theme:key,accent:theme.accent});$('themePresetGallery').append(btn);}
 $('accentColor').oninput=e=>apply({accent:e.target.value});
 $('interfaceTheme').onchange=e=>{const key=e.target.value;const theme=THEME_PRESETS[key];apply({theme:key,accent:theme.accent});};
 $('bubbleOpacity').oninput=e=>apply({opacity:Number(e.target.value)});
 for(const [id,key] of [['bubbleBackgrounds','backgrounds'],['bubbleBorders','borders'],['groupMessages','group'],['soundEffects','sounds'],['flipHead','flipHead'],['flatButtons','flatButtons'],['noShadows','noShadows'],['noBlur','noBlur'],['deleteConfirm','deleteConfirm']])$(id).onchange=e=>apply({[key]:e.target.checked});
 const colors=['#79cde5','#e7b073','#a5db91','#d9a0d7','#a0b5f5','#f3a1a1'];
 function swatches(){const grid=$('themeSwatches');grid.replaceChildren();for(const color of colors){const b=document.createElement('button');b.className='theme-swatch';b.type='button';b.dataset.color=color;b.title='Use accent '+color;b.setAttribute('aria-label','Use accent '+color);b.setAttribute('aria-pressed',String(readPreferences().accent===color));b.style.setProperty('--swatch-color',color);b.onclick=()=>apply({accent:color});grid.append(b);}}
 swatches();$('generateTheme').onclick=()=>{const color=themePalette(Math.floor(Math.random()*10000));colors[colors.length-1]=color;swatches();apply({accent:color});};
 $('metaBudget').value=localStorage.getItem('solvi-ai-budget-usd')||'5';
 $('metaBudget').onchange=event=>{const budget=Math.max(0,Number(event.target.value)||0);localStorage.setItem('solvi-ai-budget-usd',String(budget));$('refreshMetaUsage').click();};
 $('metaKeyStorage').value='session';
 $('metaApiKey').placeholder=sessionStorage.getItem('solvi-meta-session-key')?'Session key configured (hidden)':'Optional session Meta API key';
 $('saveMetaKey').onclick=async()=>{
   const key=$('metaApiKey').value.trim();if(!key){$('metaKeyStatus').textContent='Enter a key to apply it.';return;}
   try{const verified=await api.req('/api/integrations/check',{method:'POST',body:JSON.stringify({provider:'meta',key})});
    $('metaKeyStatus').textContent=`Meta key verified · ${verified.models?.length||0} models accessible. Account balance unavailable.`;
   }catch(error){$('metaKeyStatus').textContent='Key not saved: '+error.message;return;}
   if($('metaKeyStorage').value==='session'){
     sessionStorage.setItem('solvi-meta-session-key',key);window.dispatchEvent(new Event('solvi:meta-key-updated'));$('metaApiKey').value='';$('metaKeyStatus').textContent+=' Session-only key stored in this browser tab.';
   }else{
     try{const response=await api.req('/api/ai/config',{method:'POST',headers:{'X-Solvi-Admin':activeAdminToken()||''},body:JSON.stringify({key})});
       $('metaApiKey').value='';$('metaKeyStatus').textContent=response.notice;window.dispatchEvent(new Event('solvi:meta-key-updated'));
     }catch(e){$('metaKeyStatus').textContent=e.message;return;}
   }
   if(online&&auth){const result=await api.req('/api/models');modelIds=result.models||[];const select=$('modelSelect');select.replaceChildren(new Option('World chat · people',''),...modelIds.map(id=>new Option('Ask AI · '+id,id)));select.hidden=true;}
 };
 $('clearMetaKey').onclick=()=>{sessionStorage.removeItem('solvi-meta-session-key');window.dispatchEvent(new Event('solvi:meta-key-updated'));$('metaApiKey').value='';$('metaKeyStatus').textContent='Browser session key cleared. Server-side key, if present, is unchanged.';};
 $('refreshMetaUsage').onclick=async()=>{
   if(!online||!auth){$('metaUsageStatus').textContent='Sign in to view server-recorded AI usage';return;}
   try{const u=(await api.req('/api/ai/usage')).usage.totals;const budget=Math.max(0,Number($('metaBudget').value)||0);
     $('metaUsageStatus').textContent=`${u.requests} requests · ${u.input_tokens} input / ${u.output_tokens} output tokens · ${u.images} SAM images · estimated US$${Number(u.usd).toFixed(5)}. Budget left ~US$${Math.max(0,budget-Number(u.usd)).toFixed(4)} (not Meta account balance).`;
   }catch(error){$('metaUsageStatus').textContent=error.message;}
 };
 $('diagnosticsButton').onclick=()=>{$('diagnosticsPanel').hidden=false;$('refreshDiagnostics').click();};
 $('closeDiagnostics').onclick=()=>{$('diagnosticsPanel').hidden=true;};
 $('refreshDiagnostics').onclick=async()=>{try{
   const data=await api.req('/api/ai/logs',{headers:{'X-Solvi-Admin':activeAdminToken()||''}});
   $('diagnosticsOutput').textContent=data.scope+'\n'+JSON.stringify(data.logs,null,2);
 }catch(e){$('diagnosticsOutput').textContent=e.message+'\nUnlock Administrator access from Profile, then retry.';}};
 $('analyzeDiagnostics').onclick=async()=>{
   if(!activeAdminToken()){$('diagnosticsOutput').textContent='Unlock Administrator access in Profile first.';return;}
   if(!await confirmAction('Send sanitized backend event metadata to the Meta Model API for analysis? This incurs API charges.',{title:'Paid diagnostic analysis',confirmLabel:'Send to Meta'}))return;
   $('diagnosticsOutput').textContent='Requesting Meta diagnostic analysis…';
   try{const response=await api.req('/api/ai/analyze-logs',{method:'POST',headers:{'X-Solvi-Admin':adminToken},body:JSON.stringify({confirm:true})});
     $('diagnosticsOutput').textContent=(response.analysis||'No analysis text returned')+'\n\nEstimated cost: US$'+Number(response.usage?.estimated_usd||0).toFixed(6);
   }catch(e){$('diagnosticsOutput').textContent=e.message;}
 };
 $('exportChatSettings').onclick=()=>exportMessages('md');$('exportChatSettingsJson').onclick=()=>exportMessages('json');$('openAdminSettings').onclick=()=>{settings.hidden=true;if(!activeAdminToken())window.solviOpenAdminProfile();else{show('adminBackdrop',true);void stats();}};
}
function setupChatPresentation(){
  const feed=$('chatFeed'),panel=$('chatPanel'),composer=panel.querySelector('.chat-composer');
  const pageDown=$('chatPageDown');
  feed.addEventListener('scroll',()=>{followChat=atChatBottom(feed);updateChatPageDown();},{passive:true});
  pageDown.onclick=()=>{feed.scrollTo({top:chatNextPage(feed),behavior:'smooth'});pageDown.focus({preventScroll:true});};
  // In overlay mode the scene stays clickable outside messages. Wheel events
  // beside message bubbles still scroll chat, including gaps between bubbles.
  document.addEventListener('wheel',event=>{
   if(panel.hidden||panel.classList.contains('windowed')||event.ctrlKey||event.metaKey||!event.deltaY)return;
   const rect=feed.getBoundingClientRect();
   if(event.clientY<rect.top||event.clientY>rect.bottom)return;
   const rows=[...feed.querySelectorAll('.chat-row')];
   const nearMessages=rows.some(row=>{const r=row.getBoundingClientRect();return event.clientX>=r.left-28&&event.clientX<=r.right+28&&event.clientY>=r.top-45&&event.clientY<=r.bottom+45;});
   if(!nearMessages)return;
   event.preventDefault();feed.scrollTop+=event.deltaY;updateChatPageDown();
  },{capture:true,passive:false});
  // A single always-visible bottom-left control cycles overlay → floating → hidden.
  // The third click restores overlay, so hiding chat cannot strand the user.
  let mode=panel.classList.contains('windowed')?'window':'overlay';
  function setMode(next){
   mode=next;panel.classList.toggle('windowed',mode==='window');
   panel.hidden=mode==='hidden';document.body.classList.toggle('chat-hidden-by-mode',mode==='hidden');
   const btn=$('chatModeButton');btn.dataset.chatMode=mode;
   btn.setAttribute('aria-label',mode==='overlay'?'Chat overlay · switch to window':mode==='window'?'Chat window · hide chat':'Chat hidden · show overlay');
   btn.title=btn.getAttribute('aria-label');btn.textContent=mode==='hidden'?'Show chat':mode==='window'?'Hide chat':'Float chat';
   if(mode==='overlay'){panel.style.removeProperty('--chat-left');panel.style.removeProperty('--chat-top');}
   if(mode==='window'){
    panel.style.setProperty('--chat-left',Math.max(4,window.innerWidth-Math.min(390,window.innerWidth-10)-14)+'px');
    panel.style.setProperty('--chat-top',window.innerWidth<=750?'100px':'72px');
   }
   if(mode!=='hidden')scrollChatToLatest();
   if(mode!=='hidden')window.solviSaveWindow?.('chatPanel',panel);
  }
  $('chatModeButton').addEventListener('click',()=>setMode(panel.hidden?'overlay':panel.classList.contains('windowed')?'hidden':'window'));
  $('floatChatButton').onclick=()=>setMode('overlay');
  window.solviSetChatMode=setMode;
  const grip=$('chatResizeGrip');let start=null;
  grip.addEventListener('pointerdown',event=>{
    if(!panel.classList.contains('windowed'))return;
    start={x:event.clientX,y:event.clientY,w:panel.offsetWidth,h:panel.offsetHeight};
    grip.setPointerCapture(event.pointerId);event.preventDefault();
  });
  grip.addEventListener('pointermove',event=>{
    if(!start)return;
    const w=Math.min(innerWidth-12,Math.max(290,start.w+event.clientX-start.x));
    const h=Math.min(innerHeight-90,Math.max(200,start.h+event.clientY-start.y));
    panel.style.setProperty('--chat-width',w+'px');panel.style.setProperty('--chat-height',h+'px');
  });
  for(const name of ['pointerup','pointercancel'])grip.addEventListener(name,()=>{if(start)window.solviSaveWindow?.('chatPanel',panel);start=null;});

  // Standalone composer: drag its header when undocked, minimize the body, or dock it.
  const move=$('composerMove'),float=$('composerFloat'),minimize=$('composerMinimize');
  let moving=null;
  float.onclick=()=>{const undocked=composer.classList.toggle('composer-floating');
   composer.classList.remove('composer-minimized');minimize.setAttribute('aria-label','Minimize composer');
   float.setAttribute('aria-label',undocked?'Dock composer':'Undock composer');
   if(undocked){composer.style.left=Math.max(6,Math.round((innerWidth-composer.offsetWidth)/2))+'px';composer.style.top=Math.max(65,innerHeight-composer.offsetHeight-20)+'px';}
   else{composer.style.removeProperty('left');composer.style.removeProperty('top');}scrollChatToLatest();};
  minimize.onclick=()=>{const collapsed=composer.classList.toggle('composer-minimized');minimize.setAttribute('aria-label',collapsed?'Restore composer':'Minimize composer');minimize.dataset.uiIcon=collapsed?'opened':'minified';minimize.style.setProperty('--ui-button-icon',`url("./assets/ui-icons/${collapsed?'opened':'minified'}.svg")`);scrollChatToLatest();};
  move.addEventListener('pointerdown',e=>{
   if(e.button!==0)return;
   const rect=composer.getBoundingClientRect();
   if(!composer.classList.contains('composer-floating')){
     composer.classList.add('composer-floating');composer.style.left=rect.left+'px';composer.style.top=rect.top+'px';
     float.setAttribute('aria-label','Dock composer');
   }
   moving={x:e.clientX,y:e.clientY,left:parseFloat(composer.style.left)||rect.left,top:parseFloat(composer.style.top)||rect.top};
   move.setPointerCapture(e.pointerId);e.preventDefault();
  });
  move.addEventListener('pointermove',e=>{
   if(!moving)return;
   composer.style.left=Math.max(4,Math.min(innerWidth-composer.offsetWidth-4,moving.left+e.clientX-moving.x))+'px';
   composer.style.top=Math.max(52,Math.min(innerHeight-composer.offsetHeight-4,moving.top+e.clientY-moving.y))+'px';
  });
  for(const event of ['pointerup','pointercancel'])move.addEventListener(event,()=>{if(moving){localStorage.setItem('solvi-composer-pos',JSON.stringify({left:composer.style.left,top:composer.style.top}));}moving=null;});
  try{const loc=JSON.parse(localStorage.getItem('solvi-composer-pos')||'null');if(loc&&loc.left&&loc.top){composer.classList.add('composer-floating');composer.style.left=Math.max(4,Math.min(innerWidth-100,parseFloat(loc.left)))+'px';composer.style.top=Math.max(52,Math.min(innerHeight-70,parseFloat(loc.top)))+'px';float.setAttribute('aria-label','Dock composer');}}catch{}
  const attachments=$('attachmentMenu'),toggle=$('attachmentButton');
  const closeAttach=()=>{attachments.hidden=true;toggle.setAttribute('aria-expanded','false');};
  toggle.onclick=()=>{attachments.hidden=!attachments.hidden;toggle.setAttribute('aria-expanded',String(!attachments.hidden));};
  $('attachMediaOption').onclick=()=>{closeAttach();$('chatFile').click();};
  $('attachAudioOption').onclick=()=>{closeAttach();$('recordAudio').click();};
  $('attachVideoOption').onclick=()=>{closeAttach();$('recordVideo').click();};
  $('attachRobotOption').onclick=()=>{closeAttach();$('robotVision').click();};
  document.addEventListener('pointerdown',event=>{if(!attachments.hidden&&!attachments.contains(event.target)&&!toggle.contains(event.target))closeAttach();});
  const mobileTools=$('composerToolsButton');mobileTools.onclick=()=>toggle.click();
  const watchSize=new ResizeObserver(()=>{if(followChat)scrollChatToLatest();updateChatPageDown();});watchSize.observe(composer);watchSize.observe(feed);
  // Compact navigation remains horizontally scrollable on small screens; no redundant More button.
  // Multiline by default: Enter sends, Shift+Enter inserts a newline.
  const input=$('chatInput');
  const resize=()=>{input.style.height='auto';input.style.height=Math.min(input.scrollHeight,118)+'px';};
  input.addEventListener('input',resize);resize();
}
function setupChatMentions(){
 const input=$('chatInput'),box=$('chatMentions');let entries=[],active=0,mode='person';
 const allNames=()=>[
  ...(me?.name?[{name:me.name,kind:'user',avatar:me.avatar}]:[]),
  ...[...(window.solviRoomSocket?.peers?.values?.()||[])].map(p=>({name:p.name,kind:'user',avatar:p.avatar||p.avatar_id})),
  ...cachedMessages.filter(m=>m.role!=='assistant'&&m.speaker).map(m=>({name:m.speaker,kind:'user',avatar:m.avatar})),
  ...(window.solviEditor?.items||[]).filter(o=>o.userData.editorKind==='robot').map(o=>({id:o.userData.editorId,name:o.name,kind:'robot',avatar:o.userData.robotBrain?.portrait}))
 ];
 const allObjects=()=> (window.solviEditor?.items||[]).filter(o=>o.userData?.editorKind!=='robot')
  .map(o=>({id:o.userData?.editorId,name:o.name,kind:o.userData?.editorKind,display:(collectionOf(o)?.name?collectionOf(o).name+' · ':'')+(window.solviEditor?.sceneObjectLabel?.(o)||o.name)}));
 const hide=()=>{box.hidden=true;entries=[];};
 const select=index=>{if(!entries[index])return;const person=activeReferenceQuery(input.value,input.selectionStart)?.type==='person';
  const query=activeReferenceQuery(input.value,input.selectionStart);if(!query)return hide();
  const result=person?insertMention(input.value,query,entries[index].name):insertSceneReference(input.value,query,entries[index]);
  if(!result)return hide();input.value=result.text;input.setSelectionRange(result.cursor,result.cursor);
  hide();input.focus();input.dispatchEvent(new Event('input',{bubbles:true}));};
 const render=()=>{
  const query=activeReferenceQuery(input.value,input.selectionStart);const person=query?.type==='person';
  if(!query){hide();return;}
  mode=person?'person':'object';entries=person?mentionCandidates(allNames(),query.query):sceneReferenceCandidates(allObjects(),query.query);
  active=0;box.replaceChildren();box.setAttribute('aria-label',person?'Mention a participant or robot':'Reference a current-realm scene object');
  if(!entries.length){hide();return;}
  entries.slice(0,8).forEach((item,index)=>{
   const b=document.createElement('button');b.type='button';b.className='chat-mention-option';b.setAttribute('role','option');b.dataset.kind=mode==='object'?'object':item.kind;
   const avatar=document.createElement('span');avatar.className='chat-mention-avatar';avatar.textContent=item.name.slice(0,2).toUpperCase();
   const label=document.createElement('span');label.className='chat-mention-label';label.textContent=mode==='object'?(item.display||item.name):item.name;
   const kind=document.createElement('small');kind.className='chat-mention-kind';kind.textContent=mode==='object'?item.kind:item.kind==='robot'?'Robot':item.kind==='broadcast'?'Group':'Person';
   b.append(avatar,label,kind);
   if(mode==='person'&&item.avatar&&online&&auth)api.mediaBlob(item.avatar).then(url=>{
    if(!b.isConnected)return;const img=document.createElement('img');img.alt='';img.src=url;avatar.replaceChildren(img);
   }).catch(()=>{});
   b.addEventListener('pointerdown',e=>e.preventDefault());b.onclick=()=>select(index);box.append(b);
  });
  box.hidden=false;box.querySelector('button')?.classList.add('active');
 };
 const highlight=()=>{[...box.children].forEach((button,i)=>button.classList.toggle('active',i===active));};
 input.addEventListener('input',render);input.addEventListener('click',render);
 input.addEventListener('keydown',e=>{
  if(box.hidden)return;
  if(e.key==='Escape'){e.preventDefault();hide();return;}
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();active=(active+(e.key==='ArrowDown'?1:-1)+Math.min(entries.length,8))%Math.min(entries.length,8);highlight();return;}
  if(e.key==='Enter'||e.key==='Tab'){e.preventDefault();e.stopImmediatePropagation();select(active);}
 },true);
 document.addEventListener('pointerdown',e=>{if(!e.target.closest?.('#chatMentions,#chatInput'))hide();});
 window.addEventListener('solvi:room-changed',hide);
}

function setupRobotVoiceSettings(){
 const enabled=$('robotSpeechEnabled'),volume=$('robotVoiceVolume'),input=$('elevenLabsKey'),status=$('voiceKeyStatus');
 enabled.checked=localStorage.getItem('solvi-robot-speech')!=='0';
 volume.value=localStorage.getItem('solvi-robot-speech-volume')||'75';
 enabled.onchange=()=>{localStorage.setItem('solvi-robot-speech',enabled.checked?'1':'0');robotSpeech?.stop();};
 volume.oninput=()=>localStorage.setItem('solvi-robot-speech-volume',volume.value);
 status.textContent=sessionStorage.getItem('solvi-elevenlabs-key')?'Voice session key loaded.':'Local voice available without a key.';
 $('saveElevenLabsKey').onclick=async()=>{
  const key=input.value.trim();if(key&&(!/^[\x21-\x7e]{16,256}$/.test(key))){status.textContent='Invalid voice key.';return;}
  if(!key){sessionStorage.removeItem('solvi-elevenlabs-key');status.textContent='Browser voice key cleared.';return;}
  status.textContent='Checking ElevenLabs account (read-only)…';
  try{const data=await api.req('/api/integrations/check',{method:'POST',body:JSON.stringify({provider:'elevenlabs',key})});
   sessionStorage.setItem('solvi-elevenlabs-key',key);input.value='';status.textContent=`Key verified · ${data.tier||'unknown'} tier · ${data.voices?.length||0} voice(s) returned`;const voices=$('brainsElevenVoiceList');if(voices&&data.voices?.length)voices.replaceChildren(...data.voices.map(v=>new Option(v.name,v.id)));
  }catch(error){status.textContent='Key not saved: '+error.message;}
 };
 window.addEventListener('solvi:test-robot-voice',e=>robotSpeech?.test(e.detail));
 window.addEventListener('solvi:session-lost',()=>robotSpeech?.stop());
}
function bindUI(world){
 $('adminChatExport').onclick=exportAllRoomChat;$('adminChatClear').onclick=clearAllRoomChat;
 $('stopDiscussionButton').onclick=()=>{if(discussionRun)discussionRun.cancelled=true;};
 window.addEventListener('solvi:room-changed',()=>{if(discussionRun)discussionRun.cancelled=true;});
 const commandsButton=$('robotCommandsButton'),commandsCard=$('robotCommandsCard');
 commandsButton.onclick=()=>{commandsCard.hidden=!commandsCard.hidden;commandsButton.setAttribute('aria-expanded',String(!commandsCard.hidden));};
 // A lightweight DOM waveform projected from the talking robot's head.
 let speechWave=null,speechFrame=0;
 window.addEventListener('solvi:robot-speaking',event=>{
  currentlySpeakingRobot=event.detail?.active?String(event.detail.name||''):'';
  cancelAnimationFrame(speechFrame);speechWave?.remove();speechWave=null;
  if(!event.detail?.active||!event.detail?.name)return;
  speechWave=document.createElement('span');speechWave.className='robot-speech-wave';speechWave.setAttribute('aria-hidden','true');document.body.append(speechWave);
  const name=event.detail.name;
  const follow=()=>{
   const bot=window.solviEditor?.items?.find(o=>o.userData.editorKind==='robot'&&o.name===name);
   if(!bot||!bot.visible){speechWave.style.display='none';speechFrame=requestAnimationFrame(follow);return;}
   const p=bot.getWorldPosition(bot.position.clone());p.y+=1.8;p.project(world.camera);
   speechWave.style.display=p.z>=-1&&p.z<=1?'':'none';
   speechWave.style.left=((p.x+1)/2*innerWidth)+'px';speechWave.style.top=((1-p.y)/2*innerHeight)+'px';
   speechFrame=requestAnimationFrame(follow);
  };follow();
 });
 installRobotComicBubbles(world);
 const editor=new SceneEditor(world,toast);setupChatMentions();robotSpeech=new RobotSpeech(world,api,()=>activeRoom,toast);window.addEventListener('solvi:scene-ready',()=>editor.load().then(()=>window.dispatchEvent(new CustomEvent('solvi:autonomy-ready'))));
 initCameraBookmarks({world,api,room:()=>activeRoom,getRooms:()=>[...$('roomSelect').options].filter(o=>o.value).map(o=>({id:o.value,title:o.textContent})),uploadFile,toast,post:async body=>{const out=await api.req('/api/message',{method:'POST',body:JSON.stringify(body)});await bubble(out.message);return out;},switchRoom:async target=>{const select=$('roomSelect');if(![...select.options].some(o=>o.value===target))throw Error('Realm is not accessible');select.value=target;select.dispatchEvent(new Event('change'));}});
 initRobotRoutines({editor,room:()=>activeRoom,toast,
  captureObservation:async(robot,target)=>{const frame=await captureRobotView(world,robot);if(frame?.size)rememberRobotObservationFrame(robot.userData.editorId,frame,`Routine observation of ${target.name} · local frame, no model analysis`);},
  postDiscussion:async(robot,target,subject)=>{if(target.userData.editorKind!=='robot')return;const message=`@${robot.name} @${target.name} discuss ${subject}; compare evidence, pros and cons and respond to each other.`;const response=await api.req('/api/message',{method:'POST',body:JSON.stringify({room:activeRoom,text:message,media:[]})});await bubble(response.message);await reactToRobotMessage(response.message);}});
 const activeAutonomy=initRobotAutonomy({editor,api,room:()=>activeRoom,toast,
  postHumanQuestion:async message=>{if(message)await bubble(message);},
  postDiscussion:async(robot,target,subject)=>{
   if(target.userData.editorKind!=='robot')throw Error('Colleague is not a robot');
   const response=await api.req('/api/robots/autonomy/speak',{method:'POST',body:JSON.stringify({room:activeRoom,robot_id:robot.userData.editorId,target_id:target.userData.editorId,text:subject.slice(0,240)})});
   await bubble(response.message);await reactToRobotMessage(response.message);
  }});

 window.solviStartChatProjects=message=>activeAutonomy?.startChatProjects(message);
 // Fast, unbilled exploratory activity is separately opt-in per robot.
 // Human tasks, saved work orders and direct control always take priority.
 initRobotLife({editor,api,room:()=>activeRoom,workOrderActive:id=>activeAutonomy?.isActive(id)===true,
  canRun:()=>!window.solviRoomPolicy?.serverManaged&&document.visibilityState==='visible'&&online&&auth&&me&&window.solviRoom===activeRoom,
  postDiscussion:async(robot,target,text)=>{
   const response=await api.req('/api/robots/autonomy/speak',{method:'POST',body:JSON.stringify({
    room:activeRoom,robot_id:robot.userData.editorId,target_id:target.userData.editorId,text:text.slice(0,240)})});
   await bubble(response.message);await reactToRobotMessage(response.message);
  }});

 let realmSwitchVersion=0;
 window.addEventListener('solvi:room-changed',async event=>{
  const current=++realmSwitchVersion,room=event.detail.room;
  editor.beginRealmTransition(room,event.detail.previousRoom);
  editor.revision=0;
  try{
   // Policy/environment and scene fetch may run in parallel, but physics
   // restoration waits for the new scene to finish loading.
   await Promise.all([loadWorldSettings(),editor.load()]);
   if(current!==realmSwitchVersion||room!==activeRoom)return;
   editor.endRealmTransition(room);
   window.dispatchEvent(new CustomEvent('solvi:autonomy-ready'));
   await loadMessages();
  }catch(error){
   if(current===realmSwitchVersion&&room===activeRoom){
    editor.endRealmTransition(room);toast('Realm load failed: '+error.message);
   }
  }
 });
 window.addEventListener('solvi:scene-changed',e=>editor.acceptRemoteRevision(e.detail));
 window.addEventListener('solvi:scene-resync',e=>{if(e.detail?.room===(window.solviRoom||'main')&&!editor.realmTransitioning)void editor.load({quiet:true,reason:e.detail.reason||'resync'});});
 window.addEventListener('solvi:robot-route',event=>{const d=event.detail||{};if(robotDebugAllowed(d.robotId))emitBrainTrace(d.robotId,d.name||'Robot',d.status==='planned'?'ROUTE ACCEPTED':'ROUTE BLOCKED',`${d.waypoints||0} computed A* waypoints · ${d.obstacles||0} obstacle footprints · planned length ${Number(d.plannedMeters||0).toFixed(2)} m · start ${JSON.stringify(d.start)} · destination ${d.target||'unknown'} ${JSON.stringify(d.destination)} · task ${d.taskId||'?'}. ${d.reason||''} Green is the planner route; cyan is observed movement.`);if(robotDebugAllowed(d.robotId)&&d.plan)emitBrainTrace(d.robotId,d.name||'Robot','PLANNER ACTUAL GEOMETRY',d.plan);if(robotDebugAllowed(d.robotId)&&d.nearby_obstacles?.length)emitBrainTrace(d.robotId,d.name||'Robot','NEARBY OBSTACLE FOOTPRINTS (NOT PROVEN BLOCKERS)',d.nearby_obstacles);});
 window.addEventListener('solvi:robot-recovery',event=>{
   const d=event.detail||{};const bot=editor.items.find(o=>o.userData.editorId===d.robotId);
   const localYield=d.kind==='moving-colleague';
   emitBrainTrace(d.robotId,d.name,localYield?'LOCAL AVATAR DETOUR':'AUTONOMOUS REPLAN',
     localYield?`Yielded, then walking around moving colleague (${d.attempt}/3).`:
     `Attempt ${d.attempt}/3: ${d.reason}. Refreshing physical scene footprints and routing around obstacles.`);
   // A nearby colleague is not a cause for a billable camera scan or a new
   // chat speech bubble. Only genuine route recovery may request vision.
   if(localYield||!bot?.userData.robotBrain?.initiativeVision||world.renderer.xr.isPresenting)return;
   captureRobotView(world,bot).then(blob=>{if(blob?.size)rememberRobotObservationFrame(d.robotId,blob,`Recovery visual reckoning ${d.attempt}/3 · local`);}).catch(()=>{});
 });
 window.addEventListener('solvi:robot-task-update',e=>{
   const d=e.detail||{};
   $('chatStatus').textContent=`${d.robot} · ${d.status} · ${d.target}`;
   emitBrainTrace(d.robotId,d.robot,d.status==='partial'?'PARTIAL APPROACH — NOT ARRIVED':'MOVEMENT RESULT',d.routeTelemetry||`${d.status} at ${d.target}`);
   if(d.taskId){const run=runningRobotTasks.get(d.robotId);if(run&&!run.cancelled&&run.command.id===d.taskId){runningRobotTasks.delete(d.robotId);reportRobotTask(run.command,d.status);}}
 });
 window.addEventListener('solvi:brain-trace',e=>{
   const d=e.detail||{};if(!robotDebugAllowed(d.robotId))return;
   const verbose=/MODEL I\/O|PLANNER ACTUAL GEOMETRY/.test(d.step||'');
   const display=verbose?`[Saved ${String(d.detail||'').length} characters to Brains → Inference & decision log. Use Copy full log / Download JSON.]`:d.detail;
   const entry={id:random(),room:activeRoom,robotId:d.robotId,role:'assistant',speaker:(d.robotName||'Robot')+' · brain trace',model:'local-debug',
     text:`[${d.at}] ${d.step}\n${display}`,created:new Date().toISOString(),isBrainTrace:true};
   localBrainTrace.push(entry);if(localBrainTrace.length>100)localBrainTrace.shift();bubble(entry);
 });
 window.addEventListener('solvi:show-brain-chat',()=>{
   const id=debugRobotSelected();if(id){setRobotDebug(id,true,sessionStorage);syncRobotDebugUI();}
   window.solviSetChatMode?.('window');chatSignature='';loadMessages();
   const panel=$('chatPanel');if(innerWidth<=1100){$('robotBrainsPanel').hidden=true;document.body.classList.remove('solvi-brain-chat-side-by-side');}
   if(innerWidth>1100){
     document.body.classList.add('solvi-brain-chat-side-by-side');
     panel.classList.add('windowed');panel.style.setProperty('--chat-width','420px');panel.style.setProperty('--chat-height','min(79vh,780px)');
     panel.style.setProperty('--chat-left',Math.max(6,innerWidth-432)+'px');panel.style.setProperty('--chat-top','92px');
   }
 });
 window.addEventListener('solvi:chat-updated',loadMessages);
 window.addEventListener('solvi:room-chat-cleared',event=>{const room=event.detail?.room||activeRoom;chatClearCutoffs.set(room,String(event.detail?.cleared_at||new Date().toISOString()));invalidateChatRoom(room,{dropTraces:true});if(room===activeRoom&&chatClearingRoom!==room)void loadMessages();});
 $('chatButton').onclick=()=>window.solviSetChatMode?.('overlay');
 $('profileButton').onclick=()=>{fillProfile(me||stored());$('profileBackdrop').classList.toggle('profile-drawer-mode',!!me);$('profilePanelTitle').textContent=me?.name||'Sign in';$('profilePanelNote').textContent=me?'Profile & media':'Create profile';refreshProfileAdminUI();show('profileBackdrop',true);$('settingsDrawer').hidden=true;};
 $('closeProfile').onclick=()=>{closeProfileCamera();if(me&&auth)show('profileBackdrop',false);else{$('profileStatus').textContent='Sign in to continue.';$('profileName').focus();}};
 $('profileAdminUnlock').onclick=async()=>{
  try{$('profileAdminStatus').dataset.error='';await unlockAdmin($('profileAdminPassword').value);$('profileAdminPassword').value='';toast('Administrator unlocked for this session.');}
  catch(e){$('profileAdminStatus').dataset.error='1';$('profileAdminStatus').textContent='Admin login failed: '+e.message;}
 };
 $('profileAdminPassword').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();$('profileAdminUnlock').click();}});
 $('profileAdminLock').onclick=lockAdmin;
 $('profileAdminDashboard').onclick=()=>{show('profileBackdrop',false);show('adminBackdrop',true);void stats();};
 $('saveProfile').onclick=submitProfile;$('exportProfile').onclick=exportProfile;
 $('importProfile').onchange=e=>importProfile(e.target.files[0]);
 window.addEventListener('pagehide',closeProfileCamera);
 $('profilePhotoBadge').onclick=()=>$('avatarUpload').click();
 $('avatarUpload').onchange=async e=>{try{const m=await uploadFile(e.target.files[0]);$('profileStatus').textContent='Uploaded '+m.name;
 if(me){const data=await api.req('/api/profile',{method:'PUT',body:JSON.stringify({...profileFields(),avatar:m.id})});me=data.user;saveLocal({...stored(),...me});identity();}}catch(e){toast(e.message);}};
 $('captureAvatarHeadshot').onclick=async()=>{
   const robot=window.solviEditor?.robot();if(!robot){$('profileStatus').textContent='Select your 3D robot avatar in Objects, then try headshot.';return;}
   const button=$('captureAvatarHeadshot');button.disabled=true;
   try{const blob=await captureRobotPortrait(world,robot);const media=await uploadFile(new File([blob],`avatar-head-${Date.now()}.jpg`,{type:'image/jpeg'}));
     const fields=profileFields();const data=await api.req('/api/profile',{method:'PUT',body:JSON.stringify({...fields,avatar:media.id})});
     me=data.user;saveLocal({...stored(),...me});identity();$('profileStatus').textContent='Front-facing 3D avatar headshot saved for chat.';
   }catch(error){$('profileStatus').textContent='Headshot failed: '+error.message;}finally{button.disabled=false;}
 };
 $('takeAvatarPhoto').onclick=cameraAvatar;$('recordIntro').onclick=recordIntroGif;$('profileCameraCancel').onclick=closeProfileCamera;$('profileLogout').onclick=logoutProfile;
 window.solviPublishCaption=async text=>{
   if(!text?.trim())return;
   if(!me)throw Error('Sign in to publish CC captions to the room.');
   const caption='CC: '+text.trim().slice(0,500);
   if(!online||!auth){if(online&&!auth)needSignIn('Sign in to send captions.');throw Error(!online?'Backend is offline; CC cannot publish to the shared room.':'Sign in before sending voice captions.');}
   try{const response=await api.req('/api/message',{method:'POST',body:JSON.stringify({room:activeRoom,text:caption,media:[]})});await bubble(response.message);try{await reactToRobotMessage(response.message);}catch(error){$('chatStatus').textContent='Caption published; robot reaction failed: '+error.message;}}
   catch(error){toast('Captions not sent: '+error.message);throw error;}
 };
 const chatDraftHistory=[];let draftIndex=-1,draftBeforeHistory='';
 $('sendChat').onclick=send;$('chatInput').addEventListener('keydown',e=>{
  if(e.shiftKey&&(e.key==='ArrowUp'||e.key==='ArrowDown')&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&$('chatMentions').hidden){
   e.preventDefault();const input=$('chatInput');
   if(e.key==='ArrowUp'){
    if(draftIndex<0){draftBeforeHistory=input.value;draftIndex=chatDraftHistory.length;}
    draftIndex=Math.max(0,draftIndex-1);
   }else{if(draftIndex<0)return;draftIndex=Math.min(chatDraftHistory.length,draftIndex+1);}
   input.value=draftIndex>=chatDraftHistory.length?draftBeforeHistory:(chatDraftHistory[draftIndex]||'');
   input.dispatchEvent(new Event('input'));input.setSelectionRange(input.value.length,input.value.length);
   if(draftIndex>=chatDraftHistory.length)draftIndex=-1;
   return;
  }
  if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();const value=$('chatInput').value.trim();if(value&&chatDraftHistory.at(-1)!==value){chatDraftHistory.push(value);if(chatDraftHistory.length>70)chatDraftHistory.shift();}draftIndex=-1;send();}
 });
 $('chatFile').onchange=e=>attach(e.target.files[0]);$('recordAudio').onclick=()=>startRecording(false);$('composerMic').onclick=()=>startRecording(false);$('composerPhoto').onclick=()=>document.getElementById('cameraBookmarkQuick').click();$('bookmarkGalleryTop').onclick=()=>document.getElementById('bookmarksToolButton').click();setupRecordingControls();
 const composer=$('chatComposer')||document.querySelector('.chat-composer');
 const dragAttachOn=()=>composer?.classList.add('drag-attach'),dragAttachOff=()=>composer?.classList.remove('drag-attach');
 composer?.addEventListener('dragenter',e=>{if([...e.dataTransfer?.items||[]].some(i=>i.kind==='file')){e.preventDefault();dragAttachOn();}});
 composer?.addEventListener('dragover',e=>{if([...e.dataTransfer?.items||[]].some(i=>i.kind==='file')){e.preventDefault();e.dataTransfer.dropEffect='copy';dragAttachOn();}});
 composer?.addEventListener('dragleave',e=>{if(!composer.contains(e.relatedTarget))dragAttachOff();});
 composer?.addEventListener('drop',async e=>{dragAttachOff();const file=e.dataTransfer?.files?.[0];if(!file)return;e.preventDefault();e.stopPropagation();await attach(file);});
 window.solviHandleWorldFileDrop=async(file,detail={})=>{
  try{const choice=await chooseDroppedMediaAction(file);if(!choice)return false;
   if(choice.mode==='chat')return await postDroppedMediaToChat(file);
   if(!file.type.startsWith('image/')&&!file.type.startsWith('video/')&&!file.type.startsWith('audio/'))return await attach(file);
   const media=await uploadFile(file);
   const dims=await inspectMediaDimensions(file,file.type);
   const editor=window.solviEditor;if(!editor)throw Error('The scene editor is not ready');
   editor.lastPointer={x:Number.isFinite(detail.x)?detail.x:innerWidth/2,y:Number.isFinite(detail.y)?detail.y:innerHeight/2};
   editor.addSceneMedia({...media,width:dims.width,height:dims.height},{backing:choice.backing||'white',width:dims.width,height:dims.height,loop:choice.loop!==false,refDistance:choice.refDistance||4,maxDistance:choice.maxDistance||18,autoplayDistance:choice.autoplayDistance||0,constantVolume:choice.constantVolume===true,group:choice.group||''});
   toast((file.type.startsWith('video/')?'Video screen':'Picture frame')+' added to the realm');
   return true;
  }catch(error){toast(error.message);return false;}
 };
 $('recordVideo').onclick=async()=>{const source=await window.solviEnsureMyCamera?.();if(!source?.active){toast('Open My camera to record video');return;}$('webcamPanel').hidden=false;void startRecording(true,false,source);};
 const publishRobotEyes=async(degrees=180,specified=null)=>{try{
   const robot=specified||window.solviEditor?.selected;
   if(robot?.userData.editorKind!=='robot')throw Error('Select a robot before capturing its eyes.');
   if(!window.solviEditor?.canEdit(robot))throw Error('Robot capture permission required');
   const directions=observationPlan(degrees===180?'180 degrees':'look around');
   const frames=[];
   for(const direction of directions){
    const blob=await captureRobotView(world,robot,{yawOffset:direction.yaw*Math.PI/180,pitchDegrees:direction.pitch});
    if(!blob?.size)throw Error('Camera returned an empty frame');
    rememberRobotObservationFrame(robot.userData.editorId,blob,`Panorama sweep · ${direction.label} · raw head camera`);
    frames.push({blob,yaw:direction.yaw,pitch:direction.pitch,label:direction.label});
   }
   if(panoramaMode(frames)!==degrees)throw Error('Camera sweep did not cover '+degrees+'°');
   const pano=await stitchRobotPanorama(frames);
   const media=await uploadFile(new File([pano],`robot-${robot.name}-${degrees}-eyes-${Date.now()}.jpg`,{type:'image/jpeg'}));
   const reply=await api.req('/api/robots/eyes',{method:'POST',body:JSON.stringify({room:activeRoom,robot_id:robot.userData.editorId,media_id:media.id})});
   show('chatPanel',true);await bubble(reply.answer);scrollChatToLatest();
   emitBrainTrace(robot.userData.editorId,robot.name,'PANORAMA SHARED',`${degrees}° · ${frames.length} true robot-camera JPEG frames stitched for room`);
  }catch(e){toast('Robot Eyes: '+e.message);}
 };
 $('robotVision').onclick=()=>publishRobotEyes(180);
 $('robotVision360').onclick=()=>publishRobotEyes(360);
 window.solviPublishRobotEyes=publishRobotEyes;
 $('closeAdmin').onclick=()=>show('adminBackdrop',false);
 $('adminLogin').onclick=adminLogin;$('adminRefresh').onclick=stats;
 document.addEventListener('keydown',e=>{if(e.key==='Escape'){show('addMenu',false);show('adminBackdrop',false);if(me)show('profileBackdrop',false);}});
 window.addEventListener('solvi:admin-changed',()=>{window.solviEditor?.updateInspector?.();window.solviEditor?.refreshList?.();if(!$('realmGalleryBackdrop').hidden)void refreshRealms();});
 window.addEventListener('solvi:auth-required',event=>needSignIn(event.detail?.reason||'Session expired.'));
 window.addEventListener('solvi:presence-change',event=>{if(event.detail.id!==me?.id){playCue(event.detail.action==='left'?'leave':'join');notePresence(event.detail);}});
 document.addEventListener('pointerdown',primeAudio,{once:true});
 $('debugAllRobots').checked=sessionStorage.getItem(ROBOT_DEBUG_ALL_KEY)==='1';
 $('debugAllRobots').onchange=()=>{sessionStorage.setItem(ROBOT_DEBUG_ALL_KEY,$('debugAllRobots').checked?'1':'0');chatSignature='';loadMessages();};
 $('pathAllRobots').checked=sessionStorage.getItem(ROBOT_PATH_ALL_KEY)==='1';
 $('pathAllRobots').onchange=()=>{sessionStorage.setItem(ROBOT_PATH_ALL_KEY,$('pathAllRobots').checked?'1':'0');window.solviEditor?.syncRobotPathDebug();};
 $('pathSelectedRobot').onchange=()=>{const id=debugRobotSelected();setRobotPath(id,$('pathSelectedRobot').checked,sessionStorage);window.solviEditor?.syncRobotPathDebug();};
 $('debugSelectedRobot').onchange=()=>{const id=debugRobotSelected();setRobotDebug(id,$('debugSelectedRobot').checked,sessionStorage);chatSignature='';loadMessages();};
 window.addEventListener('solvi:properties-robot-selected',syncRobotDebugUI);
 syncRobotDebugUI();
 setupChatPresentation();setupSettings();setupRobotVoiceSettings();initExtendedSettings({api,toast});setupWorldSettings();setupNewRoom();configureRooms();configureDragging();initRobotBrains(world,api,()=>activeRoom,toast);begin();
 // Autonomic, private head-camera perception. A room-scoped server reservation
 // avoids duplicate billable work across tabs; frames are sent transiently and
 // stored only as short evidence-labelled memories, not published as chat images.
 let perceptionBusy=false,perceptionCursor=0;
 // Wide previews are intentionally local and non-billable. They do not
 // replace the exact central JPEG submitted to Muse for an observation.
 const wideSurveyLastAt=new Map();
 const wideSurveyBusy=new Set();
 // Any genuine head-camera frame (including a barrier checkpoint) can refresh
 // the selected robot's wide preview. Previously ONLY periodic reconnaissance
 // triggered a wide capture, so the user mostly saw square JPEGs.
 const publishSelectedWideEye=async(robotId,room,force=false)=>{
  const editor=window.solviEditor,robot=editor?.items?.find(o=>o.userData.editorId===robotId&&o.userData.editorKind==='robot');
  const key=room+':'+robotId;
  if(!robot||!editor.canEdit(robot)||!document.getElementById('showRobotEyes')?.checked||
     document.visibilityState!=='visible'||editor.controlledRobotId!==robotId||
     activeRoom!==room||window.solviRoom!==room||editor.world?.renderer?.xr?.isPresenting||
     wideSurveyBusy.has(key)||Date.now()-(wideSurveyLastAt.get(key)||0)<(force?8000:120000))return;
  const notify=(state,reason='')=>window.dispatchEvent(new CustomEvent('solvi:robot-eyes-wide-status',
   {detail:{robotId,room,state,reason}}));
  wideSurveyBusy.add(key);notify('capturing');
  // Limit repeated attempts even if a browser capture fails; do not put camera
  // work in the critical path of a real movement or a billable Muse request.
  wideSurveyLastAt.set(key,Date.now());
  const stillCurrent=()=>activeRoom===room&&window.solviRoom===room&&editor.items.includes(robot)&&
    editor.controlledRobotId===robotId&&document.visibilityState==='visible';
  try{
   const survey=await captureRobotWideSurvey(view=>captureRobotView(editor.world,robot,{
    yawOffset:view.yaw*Math.PI/180,pitchDegrees:view.pitch,fovDegrees:WIDE_EYE_FOV,wideCapture:true
   }),{stillCurrent,width:1152,height:744});
   if(stillCurrent()){
    rememberRobotObservationFrame(robotId,survey.blob,'Stitched wide eyes · 210° horizontal × 135° vertical · six real head-camera views');
    notify('complete');
    emitBrainTrace(robotId,robot.name,'WIDE EYES PREVIEW','Selected robot wide view refreshed locally from six actual camera frames; the central raw JPEG remains independent Muse evidence.');
   }
  }catch(error){wideSurveyLastAt.set(key,Date.now()-95000);notify('unavailable',String(error.message||error));emitBrainTrace(robotId,robot.name,'WIDE EYES UNAVAILABLE',String(error.message||error));}
  finally{wideSurveyBusy.delete(key);}
 };
 window.addEventListener('solvi:robot-eyes-wide-request',event=>{
  const {robotId,room,force=false}=event.detail||{};
  if(typeof robotId!=='string'||room!==activeRoom)return;
  // Yield to the original camera/event pipeline before using the renderer.
  setTimeout(()=>{void publishSelectedWideEye(robotId,room,force);},100);
 });
 window.addEventListener('solvi:robot-eye-frame',event=>{
  const frame=event.detail;
  if(!frame?.robotId||!frame?.blob?.size||frame.room!==activeRoom||
     /^Stitched wide eyes/.test(String(frame.label||'')))return;
  if(window.solviEditor?.controlledRobotId===frame.robotId)
   setTimeout(()=>{void publishSelectedWideEye(frame.robotId,frame.room);},100);
 });

 window.dispatchEvent(new CustomEvent('solvi:robot-eyes-wide-ready'));
 const observeAutonomously=async()=>{
   if(perceptionBusy||document.visibilityState!=='visible'||!online||!auth||!me||!window.solviEditor)return;
   if(!window.solviRoom||window.solviRoom!==activeRoom)return;
   if(window.solviEditor.world?.renderer?.xr?.isPresenting)return;
   const editor=window.solviEditor;
   const robots=editor.items.filter(o=>o.userData.editorKind==='robot'&&o.userData.robotBrain?.initiativeVision!==false&&editor.canEdit(o));
   if(!robots.length)return;
   const robot=robots[perceptionCursor++%robots.length];
   const currentRoom=activeRoom;
   perceptionBusy=true;
   try{
     const plan=await api.req('/api/robots/perception/start',{method:'POST',body:JSON.stringify({room:currentRoom,robot_id:robot.userData.editorId})});
     if(!plan.ready)return;
     if(activeRoom!==currentRoom||!editor.items.includes(robot))return;
     const yaw=[0,90,-90,180][Math.floor(perceptionCursor/Math.max(robots.length,1))%4];
     const photo=await captureRobotView(editor.world,robot,{yawOffset:yaw});
     if(!photo?.size||activeRoom!==currentRoom)return;
     rememberRobotObservationFrame(robot.userData.editorId,photo,`Autonomous head-camera reconnaissance · yaw ${yaw}° · raw JPEG`);
     const form=new FormData();form.append('room',currentRoom);form.append('robot_id',robot.userData.editorId);form.append('token',plan.token);
     form.append('frame',photo,`perception-${robot.userData.editorId}.jpg`);
     const observed=await api.req('/api/robots/perception/complete',{method:'POST',body:form});
     if(observed.observed){
       emitBrainTrace(robot.userData.editorId,robot.name,'PRIVATE CAMERA OBSERVATION',`${observed.observation} · yaw ${yaw}° · model usage ~US$${Number(observed.usage?.estimated_usd||0).toFixed(6)}`);
       if(observed.inference)emitBrainTrace(robot.userData.editorId,robot.name,'PERCEPTION MODEL I/O (text + frame reference)',observed.inference);
       robot.userData.lastCameraObservation={text:observed.observation,at:observed.observed_at};
     }
     // The shared wide-preview path also handles barrier checkpoint frames.
     // This is a preview operation only; never replace the JPEG Muse received.
     if(editor.controlledRobotId===robot.userData.editorId)
       void publishSelectedWideEye(robot.userData.editorId,currentRoom);

   }catch(error){
     emitBrainTrace(robot.userData.editorId,robot.name,'PERCEPTION UNAVAILABLE',error.message);
   }finally{perceptionBusy=false;}
 };
 setTimeout(observeAutonomously,12000);setInterval(observeAutonomously,30000);

 // Opt-in robot social initiatives: the server enforces a six-minute per-robot
 // cooldown even with multiple connected clients. They are never executable moves.
 let initiativeBusy=false,initiativeCursor=0;
 const tryInitiative=async()=>{
   if(initiativeBusy||document.visibilityState!=='visible'||!online||!auth||!me)return;
   const editor=window.solviEditor;
   const robots=editor?.items?.filter(o=>o.userData.editorKind==='robot'&&o.userData.robotBrain?.initiative&&editor.canEdit(o))||[];
   const robot=robots.length?robots[initiativeCursor++%robots.length]:null;
   if(!robot)return;
   initiativeBusy=true;
   try{const outcome=await api.req('/api/robots/initiative',{method:'POST',body:JSON.stringify({room:activeRoom,robot_id:robot.userData.editorId})});
     if(outcome.needs_vision){
       const scan=await captureRobotObservation(robot,'look around', {proactive:true});
       const report=await api.req('/api/robots/vision-reply',{method:'POST',body:JSON.stringify({room:activeRoom,robot_id:robot.userData.editorId,proactive:true,vision_token:outcome.vision_token,media_ids:scan.media_ids,views:scan.views})});
       if(report.answer){await bubble(report.answer);if(report.answer.model==='muse-spark-1.3'&&/@[\w-]+/.test(report.answer.text||''))await reactToRobotMessage(report.answer);}
       emitBrainTrace(robot.userData.editorId,robot.name,'AUTONOMOUS OBSERVATION',`${scan.media_ids.length} camera views · ${report.answer?.text||'No observation'} · ~US$${Number(report.usage?.estimated_usd||0).toFixed(6)}`);
     }else if(outcome.answer){await bubble(outcome.answer);if(outcome.answer.model==='muse-spark-1.3'&&/@[\w-]+/.test(outcome.answer.text||''))await reactToRobotMessage(outcome.answer);emitBrainTrace(robot.userData.editorId,robot.name,'INITIATIVE',`Muse Spark question · ~US$${Number(outcome.usage?.estimated_usd||0).toFixed(6)} · no movement executed`);}
   }catch(e){console.info('Robot initiative unavailable:',e.message);}
   finally{initiativeBusy=false;}
 };
 setTimeout(tryInitiative,45000);setInterval(tryInitiative,180000);
 setInterval(async()=>{if(online&&auth){try{await api.req('/api/me');}catch{ /* expiry handler opens sign-in */ }}},45000);
}
export function initStudio(world){bindUI(world);}

// Local model cap: a personal import preference, bounded by the server's 20 MiB hard limit.
const modelLimitPicker=document.getElementById('sceneModelMaxSize');
if(modelLimitPicker){const storedLimit=localStorage.getItem('solvi-model-upload-limit')||'5';modelLimitPicker.value=[...modelLimitPicker.options].some(o=>o.value===storedLimit)?storedLimit:'5';modelLimitPicker.onchange=()=>localStorage.setItem('solvi-model-upload-limit',modelLimitPicker.value);}

// Persistent realm receipt. The backend keeps ticking even with this UI closed.
let persistentStatusBusy=false;
setInterval(async()=>{
 const label=document.getElementById('persistentRealmStatus');
 if(!label||!window.solviRoomPolicy?.serverManaged||!online||!auth||persistentStatusBusy)return;
 const realm=activeRoom;persistentStatusBusy=true;
 try{
  const out=await api.req('/api/persistent/status?room='+encodeURIComponent(realm));
  if(realm!==activeRoom||!window.solviRoomPolicy?.serverManaged)return;
  const task=out.jobs.find(j=>j.source!=='idle');
  const activity=out.robots.map(r=>r.name+': '+(r.activity?.activity||'idle')).join(' · ');
  label.textContent=(out.healthy?'Server active':'Server heartbeat stale')+' · '+out.connected_clients+' connected · '+out.object_count+' objects · revision '+out.revision+' · '+activity+(task?' · '+task.detail:'');
  if(out.revision>(window.solviEditor?.revision||0))void window.solviEditor?.load({quiet:true,reason:'persistent-status-reconcile'});
 }catch{if(realm===activeRoom)label.textContent='Persistent realm · runtime status unavailable';}
 finally{persistentStatusBusy=false;}
},3000);
