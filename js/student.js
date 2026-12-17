let exams=[], users=[], analysisData={version:1,analyses:[]}, currentUser=null, currentExam=null, accessibleExams=[], lastResult=null, currentStudentName='', lastFormSendState=null, publicAnalysisScope='class';
const $=id=>document.getElementById(id);
let qrScanner=null;
const APP_VERSION='1.28.1';
let submissionBusy=false, pendingDirectSubmission=null;
const SEND_SPREAD_MS=15000, SEND_GRACE_MS=5000;
let dataVersionMeta={exams:'',users:'',analysis:'',analysisSource:'',examError:false,userError:false,analysisError:false};
function formatDataVersionTime(value){
  if(!value)return '日時情報なし';
  const t=Date.parse(value);if(!Number.isFinite(t))return '日時情報なし';
  return new Intl.DateTimeFormat('ja-JP',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(t));
}
function updateVersionStatus(){
  const e=$('tdxExamsVersion'),u=$('tdxUsersVersion'),a=$('tdxAnalysisVersion');
  if(e){e.textContent=dataVersionMeta.examError?'exams：読込失敗':`exams：${formatDataVersionTime(dataVersionMeta.exams)}`;e.classList.toggle('is-error',dataVersionMeta.examError)}
  if(u){u.textContent=dataVersionMeta.userError?'users：読込失敗':`users：${formatDataVersionTime(dataVersionMeta.users)}`;u.classList.toggle('is-error',dataVersionMeta.userError)}
  if(a){
    const suffix=dataVersionMeta.analysisSource?` / ${dataVersionMeta.analysisSource}`:'';
    a.textContent=dataVersionMeta.analysisError?'analysis：読込失敗':`analysis：${formatDataVersionTime(dataVersionMeta.analysis)}${suffix}`;
    a.classList.toggle('is-error',dataVersionMeta.analysisError);
  }
}
function bindVersionStatus(){
  const btn=$('tdxReloadBtn');if(!btn)return;
  btn.onclick=()=>{if(submissionBusy)return;const url=new URL(location.href);url.searchParams.set('_reload',Date.now());location.replace(url.toString())};
  updateVersionStatus();
}
async function fetchJsonWithMeta(path,timeout=12000){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);
  try{const r=await fetch(`${path}?v=${Date.now()}`,{cache:'no-store',signal:controller.signal});
  if(!r.ok)throw new Error(`${path}: ${r.status}`);
  const data=await r.json();return {data,lastModified:r.headers.get('last-modified')||''};}finally{clearTimeout(timer)}
}
const ANALYSIS_RAW_URL='https://raw.githubusercontent.com/toyoda-yk/T-DX-Lab_saiten/main/data/analysis.json';
function analysisTimestamp(candidate){
  const value=candidate?.data?.updatedAt||candidate?.lastModified||'';
  const t=Date.parse(value);
  return Number.isFinite(t)?t:0;
}
async function fetchAnalysisCandidate(url,label){
  const r=await fetch(`${url}${url.includes('?')?'&':'?'}v=${Date.now()}`,{cache:'no-store',mode:'cors'});
  if(!r.ok)throw new Error(`${label}: ${r.status}`);
  const data=await r.json();
  if(!data||typeof data!=='object'||!Array.isArray(data.analyses))throw new Error(`${label}: invalid analysis.json`);
  return {data,lastModified:r.headers.get('last-modified')||'',label};
}
async function loadAnalysisIndex(){
  const results=await Promise.allSettled([
    fetchAnalysisCandidate('data/analysis.json','Pages'),
    fetchAnalysisCandidate(ANALYSIS_RAW_URL,'GitHub')
  ]);
  const ok=results.filter(x=>x.status==='fulfilled').map(x=>x.value);
  if(!ok.length){
    results.forEach(x=>{if(x.status==='rejected')console.warn('analysis.json load failed',x.reason)});
    return {version:3,updatedAt:'',analyses:[],source:'',loaded:false};
  }
  ok.sort((a,b)=>analysisTimestamp(b)-analysisTimestamp(a));
  const picked=ok[0],data=picked.data||{version:3,analyses:[]};
  return {version:Number(data.version||3),updatedAt:data.updatedAt||picked.lastModified||'',analyses:Array.isArray(data.analyses)?data.analyses:[],source:picked.label,loaded:true};
}
function applyAnnualResetEpoch(epoch){
  const value=String(epoch||'').trim();
  if(!value)return;
  try{
    const key='tdx:resetEpoch';
    const prev=localStorage.getItem(key);
    if(prev&&prev!==value){
      for(let i=localStorage.length-1;i>=0;i--){
        const k=localStorage.key(i);
        if(k&&k.startsWith('tdx:answer:'))localStorage.removeItem(k);
      }
    }
    localStorage.setItem(key,value);
  }catch(e){console.warn('annual reset cleanup failed',e)}
}
async function loadData(){
  const [er,ur,ar]=await Promise.allSettled([fetchJsonWithMeta('data/exams.json'),fetchJsonWithMeta('data/users.json'),loadAnalysisIndex()]);
  dataVersionMeta.examError=er.status==='rejected';dataVersionMeta.userError=ur.status==='rejected';
  if(er.status==='rejected'||ur.status==='rejected'){updateVersionStatus();throw (er.status==='rejected'?er.reason:ur.reason)}
  const e=er.value.data,u=ur.value.data;applyAnnualResetEpoch(u.resetEpoch||e.resetEpoch||'');analysisData=ar.status==='fulfilled'?ar.value:{version:3,updatedAt:'',analyses:[],source:'',loaded:false};analysisData.analyses=Array.isArray(analysisData.analyses)?analysisData.analyses:[];
  dataVersionMeta.exams=e.updatedAt||er.value.lastModified||'';
  dataVersionMeta.users=u.updatedAt||ur.value.lastModified||'';
  dataVersionMeta.analysis=analysisData.updatedAt||'';
  dataVersionMeta.analysisSource=analysisData.source||'';
  dataVersionMeta.analysisError=!analysisData.loaded;
  updateVersionStatus();
  exams=e.exams||[];
  // v1.5以前の配布用デモ3101だけを除外。本番で再発行済みの3101は残ります。
  users=(u.users||[]).filter(x=>x?.credential?.codeId!=='demo-annual-3101');users.forEach(x=>{x.classKey=x.classKey||String(x.studentCode||'').slice(0,2)});
}

function show(id){['loginPanel','examListPanel','examPanel','resultPanel','analysisPanel'].forEach(x=>$(x).classList.toggle('hidden',x!==id))}
function examStoredStatus(exam){
  const s=String(exam?.status||'').toLowerCase();
  if(['published','unpublished','ended'].includes(s))return s;
  return exam?.published?'published':'unpublished';
}
function parseExamDate(value){if(!value)return null;const t=Date.parse(value);return Number.isFinite(t)?t:null}
function examEffectiveStatus(exam,now=Date.now()){
  const stored=examStoredStatus(exam);
  if(stored!=='published')return stored;
  const start=parseExamDate(exam?.publishWindow?.startAt),end=parseExamDate(exam?.publishWindow?.endAt);
  if(start!==null&&now<start)return 'scheduled';
  if(end!==null&&now>=end)return 'ended';
  return 'published';
}
function formatExamDeadline(exam){
  const t=parseExamDate(exam?.publishWindow?.endAt);if(t===null)return '';
  const d=new Date(t);return new Intl.DateTimeFormat('ja-JP',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(d);
}
function audienceAllowed(exam,user){
  const a=exam.access;if(!a||a.mode==='all')return true;
  const classes=a.classes||[],students=a.students||[];return classes.includes(user.classKey)||students.includes(user.studentCode);
}
function eligible(exam,user){return examEffectiveStatus(exam)==='published'&&audienceAllowed(exam,user)}
function analysisEntryFor(examId){return (analysisData.analyses||[]).find(x=>x.examId===examId)||null}
async function ensureAnalysisEntry(examId){
  return analysisEntryFor(examId);
}
async function login(){
  const code=$('studentCode').value.trim(),pass=$('accessCode').value.trim();
  $('loginMsg').className='small muted';$('loginMsg').textContent='最新の公開情報を確認しています…';
  try{await loadData()}catch(e){console.error(e);$('loginMsg').className='error small';$('loginMsg').textContent='最新データの読み込みに失敗しました。通信状態を確認して、もう一度お試しください。';return}

  if(!/^\d{4}$/.test(code)){ $('loginMsg').className='error small';$('loginMsg').textContent='4桁の数字を入力してください。';return;}
  const rec=users.find(u=>u.studentCode===code);
  if(!rec){$('loginMsg').className='error small';$('loginMsg').textContent='この番号は登録されていません。';return;}
  let verified=false, legacyMatched=[];
  if(rec.credential){
    verified=await TDX.verify(pass,rec.credential);
  }else if(rec.salt&&rec.hash){
    verified=await TDX.verify(pass,rec); // 旧版互換
  }else if(rec.examCredentials){
    for(const e of exams.filter(e=>eligible(e,rec))){
      const v=rec.examCredentials?.[e.id];if(v&&await TDX.verify(pass,v))legacyMatched.push(e);
    }
    verified=legacyMatched.length>0;
  }
  if(!verified){$('loginMsg').className='error small';$('loginMsg').textContent='4桁番号または年間アクセスキーが違います。';return;}
  currentUser=rec;
  const loginMatched=rec.credential||rec.salt?exams.filter(e=>audienceAllowed(e,rec)):legacyMatched;
  accessibleExams=loginMatched.filter(e=>eligible(e,rec));
  $('who').textContent=`ログイン中：${code}`;renderExamList();show('examListPanel');
}
function normalizeAnalysisClassKey(value){
  const raw=String(value??'').trim();
  if(!raw)return '';
  const digits=raw.replace(/\D/g,'');
  if(digits.length>=2)return digits.slice(0,2);
  return raw;
}
function currentAnalysisClassKey(){
  // 4桁番号の先頭2桁を分析クラスの基準にする。users.json側のclassKey表記差（33 / 33組 / 3-3等）の影響を受けない。
  const code=String(currentUser?.studentCode||'').trim();
  if(/^\d{4}$/.test(code))return code.slice(0,2);
  return normalizeAnalysisClassKey(currentUser?.classKey);
}
function analysisClassEntry(entry){
  const wanted=currentAnalysisClassKey();
  if(!wanted)return {key:'',snapshot:null};
  const classes=entry?.classes||{};
  if(classes[wanted])return {key:wanted,snapshot:classes[wanted]};
  const hit=Object.keys(classes).find(k=>normalizeAnalysisClassKey(k)===wanted);
  return hit?{key:hit,snapshot:classes[hit]}:{key:wanted,snapshot:null};
}
function analysisVisibleToCurrentUser(entry){
  if(!entry||!currentUser)return false;
  const classKeys=Object.keys(entry.classes||{});
  if(!classKeys.length)return true;
  return !!analysisClassEntry(entry).snapshot;
}
function analysisExamShell(entry){
  const real=exams.find(e=>e.id===entry.examId);
  if(real)return real;
  return {id:entry.examId,title:entry.title||'分析結果',subject:entry.subject||'',totalPoints:Number(entry.totalPoints||100),questions:[],sections:[],analysisOnly:true};
}
function renderExamList(){
  const root=$('examList'),analysisRoot=$('analysisList');root.innerHTML='';if(analysisRoot)analysisRoot.innerHTML='';
  accessibleExams=accessibleExams.filter(e=>audienceAllowed(e,currentUser)&&eligible(e,currentUser));
  accessibleExams.forEach(e=>{
    const deadline=formatExamDeadline(e),d=document.createElement('div');d.className='exam-card';
    d.innerHTML=`<div class="exam-card-topline"><span class="exam-subject-chip"><small>教科</small><strong>${e.subject||'未設定'}</strong></span><span class="exam-public-chip">公開中</span></div><h3>${e.title}</h3><div class="muted small">${e.totalPoints}点満点 / ${(e.questions||[]).length}解答欄${deadline?` / <strong>受験期限 ${deadline}</strong>`:''}</div><div class="actions"></div>`;
    const b=document.createElement('button');b.textContent='この試験を開く';b.onclick=()=>openExam(e.id);d.querySelector('.actions').appendChild(b);root.appendChild(d);
  });
  if(!accessibleExams.length)root.innerHTML='<div class="notice">現在、受験できる試験はありません。</div>';

  for(const e of exams.filter(e=>audienceAllowed(e,currentUser))){const old=loadStudentAnswerSnapshot(e.id);if(!(old?.directState==='pending'||old?.receipt?.state==='pending'))continue;const d=document.createElement('div');d.className='exam-card';const h=document.createElement('h3'),p=document.createElement('p'),b=document.createElement('button');h.textContent=e.title;p.textContent='送信状況が未確認の回答が端末に残っています。';b.textContent='保存済み回答を確認';b.onclick=()=>recoverDirectAnswer(e.id);d.append(h,p,b);root.prepend(d);}
  const published=(analysisData.analyses||[]).filter(analysisVisibleToCurrentUser).sort((a,b)=>String(b.generatedAt||'').localeCompare(String(a.generatedAt||'')));
  published.forEach(entry=>{
    const exam=analysisExamShell(entry),classInfo=analysisClassEntry(entry),classSnap=classInfo.snapshot,d=document.createElement('div');d.className='exam-card analysis-card';
    const updated=entry.generatedAt?new Intl.DateTimeFormat('ja-JP',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(entry.generatedAt)):'';
    d.innerHTML=`<div class="exam-card-topline"><span class="exam-subject-chip"><small>教科</small><strong>${escapeHtmlStudent(exam.subject||'未設定')}</strong></span><span class="exam-public-chip analysis-ready">分析公開</span></div><h3>${escapeHtmlStudent(exam.title)}</h3><div class="muted small">全体 ${Number(entry.overall?.participants||0)}人${classSnap?` / ${escapeHtmlStudent(currentAnalysisClassKey())}組 ${Number(classSnap.participants||0)}人`:''}${updated?` / 更新 ${escapeHtmlStudent(updated)}`:''}</div><div class="actions"></div>`;
    const b=document.createElement('button');b.className='secondary glass-btn';b.textContent='クラス・全体分析を見る';b.onclick=()=>openStudentAnalysis(entry.examId);d.querySelector('.actions').appendChild(b);analysisRoot?.appendChild(d);
  });
  if(analysisRoot&&!published.length)analysisRoot.innerHTML='<div class="notice">現在、公開中の分析結果はありません。</div>';
}
function openExam(id){
  if(submissionBusy)return;
  currentExam=accessibleExams.find(e=>e.id===id);if(!currentExam)return;
  if(!eligible(currentExam,currentUser)){renderExamList();show('examListPanel');alert('この試験の公開期間は終了しました。');return}
  const linked=!!currentExam.formSubmission;
  $('examTitle').textContent=currentExam.title;$('examSubject').textContent=currentExam.subject;$('questionCount').textContent=currentExam.questions.length;
  const sendsName=!!currentExam.formSubmission?.nameEntry;
  $('submitNote').textContent=linked?(sendsName?'提出時に氏名・4桁番号・解答をGoogleフォームへ自動送信します。全解答欄を回答してから提出してください。':'提出時に4桁番号・解答をGoogleフォームへ自動送信します。氏名はGoogleフォームへ送りません（速報PDF用にだけ使用します）。全解答欄を回答してから提出してください。'):'この試験はT-DX Lab内で即時採点します。';
  $('studentIdentityCard').classList.toggle('hidden',!linked);
  $('studentCodeReadonly').value=currentUser?.studentCode||'';
  $('studentName').value=currentStudentName||'';
  lastFormSendState=null;
  const f=$('answerForm');f.innerHTML='';let last='';
  currentExam.questions.forEach(q=>{if(q.section!==last){const s=currentExam.sections.find(x=>x.id===q.section);const h=document.createElement('h3');h.textContent=`${s.name}（${s.points}点）`;h.style.marginTop='28px';f.appendChild(h);last=q.section}
    const div=document.createElement('div');div.className='question';div.innerHTML=`<strong>${q.label}</strong><div class="choices">${q.options.map(o=>`<label class="choice"><input type="radio" name="q${q.id}" value="${o}"><span>${o}</span></label>`).join('')}</div>`;f.appendChild(div);
  });
  f.querySelectorAll('input').forEach(i=>i.addEventListener('change',updateProgress));updateProgress();show('examPanel');window.scrollTo(0,0);
}
function collectAnswers(){const a={};currentExam.questions.forEach(q=>{const x=document.querySelector(`input[name=q${q.id}]:checked`);if(x)a[q.id]=x.value});return a}
function updateProgress(){const n=Object.keys(collectAnswers()).length;$('answeredCount').textContent=n;$('answerProgress').style.width=`${100*n/currentExam.questions.length}%`}
function validFormSubmissionConfig(){
  const f=currentExam?.formSubmission;if(!f)return false;
  return f.provider==='google_forms'&&!!f.actionUrl&&!!f.studentCodeEntry&&Array.isArray(f.questionEntries)&&f.questionEntries.length===currentExam.questions.length&&f.questionEntries.every(x=>x?.entry);
}
function normalizeGoogleFormChoiceValueStudent(v){
  const circled={'⓪':'0','①':'1','②':'2','③':'3','④':'4','⑤':'5','⑥':'6','⑦':'7','⑧':'8','⑨':'9'};
  let s=String(v??'').trim().replace(/[⓪①②③④⑤⑥⑦⑧⑨]/g,ch=>circled[ch]||ch).replace(/[０-９Ａ-Ｆａ-ｆ]/g,ch=>String.fromCharCode(ch.charCodeAt(0)-0xFEE0));
  if(/^[A-Za-z]$/.test(s))s=s.toLowerCase();
  return s;
}
function toGoogleFormChoiceValue(v,format='plain'){
  const s=normalizeGoogleFormChoiceValueStudent(v);
  if(format==='circled_digit'){
    const m={'0':'⓪','1':'①','2':'②','3':'③','4':'④','5':'⑤','6':'⑥','7':'⑦','8':'⑧','9':'⑨'};
    return m[s]||s;
  }
  if(format==='fullwidth_digit'||format==='fullwidth_letter')return String(s).replace(/[0-9A-Za-z]/g,ch=>String.fromCharCode(ch.charCodeAt(0)+0xFEE0));
  return s;
}
function googleFormValueFormatFromSampleStudent(v){
  const raw=String(v??'').trim();
  if(/[⓪①②③④⑤⑥⑦⑧⑨]/.test(raw))return 'circled_digit';
  if(/[０-９]/.test(raw))return 'fullwidth_digit';
  if(/[Ａ-Ｆａ-ｆ]/.test(raw))return 'fullwidth_letter';
  return 'plain';
}
function googleFormMappedValueStudent(v,mapping={}){
  const canonical=normalizeGoogleFormChoiceValueStudent(v);
  const raw=String(mapping?.sampleValue??'').trim();
  // 先生側のテスト送信と同じ規則で値を作る。
  // 旧設定などで valueFormat が未保存でも、事前入力URL由来の sampleValue から
  // 丸数字・全角数字・全角英字を推定して、生徒回答をGoogleフォームの実値へ変換する。
  if(raw&&normalizeGoogleFormChoiceValueStudent(raw)===canonical)return raw;
  const format=mapping?.valueFormat||googleFormValueFormatFromSampleStudent(raw);
  return toGoogleFormChoiceValue(canonical,format);
}
function addGoogleField(fields,key,value){
  if(!key)return;
  const v=String(value??'');
  if(!(key in fields)){fields[key]=v;return}
  const arr=Array.isArray(fields[key])?fields[key]:[fields[key]];
  // Googleフォームのチェックボックスでは同じ選択肢を2回選べない。
  // T-DXの完答グループに同じ数字が複数回現れても、同一entryには1回だけ送る。
  if(!arr.some(x=>String(x)===v))arr.push(v);
  fields[key]=arr.length===1?arr[0]:arr;
}
function buildGoogleFormAutoSubmitUrlStudent(actionUrl,fields,pageHistory=''){
  const u=new URL(actionUrl);
  Object.entries(fields).forEach(([k,v])=>{
    (Array.isArray(v)?v:[v]).forEach(item=>u.searchParams.append(k,String(item??'')));
  });
  if(String(pageHistory||'').trim())u.searchParams.set('pageHistory',String(pageHistory).trim());
  u.searchParams.set('submit','Submit');
  return u.toString();
}
function appendGoogleFormHiddenStudent(form,name,value){
  const input=document.createElement('input');
  input.type='hidden';input.name=name;input.value=String(value??'');form.appendChild(input);
}
function postGoogleForm(actionUrl,fields,pageHistory=''){
  return new Promise((resolve,reject)=>{
    let form=null,frame=null;
    try{
      if(!navigator.onLine)throw new Error('ネットワークに接続されていません。');
      const url=new URL(actionUrl);if(url.origin!=='https://docs.google.com'||!/^\/forms\/(?:u\/\d+\/)?d\/(?:e\/)?[A-Za-z0-9_-]+\/formResponse\/?$/.test(url.pathname)||url.search||url.hash)throw new Error('Googleフォーム送信先が不正です。');const action=url.toString();
      const targetName=`tdx_student_form_${Date.now()}_${Math.random().toString(36).slice(2)}`;
      frame=document.createElement('iframe');
      frame.name=targetName;frame.style.display='none';frame.setAttribute('aria-hidden','true');document.body.appendChild(frame);

      // GETのURL遷移ではなく、Googleフォーム本体と同じPOSTで送る。
      form=document.createElement('form');
      form.method='POST';form.action=action;form.target=targetName;form.acceptCharset='UTF-8';form.style.display='none';
      Object.entries(fields||{}).forEach(([key,value])=>{
        (Array.isArray(value)?value:[value]).forEach(v=>appendGoogleFormHiddenStudent(form,key,v));
      });
      if(String(pageHistory||'').trim())appendGoogleFormHiddenStudent(form,'pageHistory',String(pageHistory).trim());
      appendGoogleFormHiddenStudent(form,'submit','Submit');
      document.body.appendChild(form);
      // hidden input name="submit" creates a named form property and can mask
      // HTMLFormElement.submit(). Invoke the native method explicitly.
      HTMLFormElement.prototype.submit.call(form);

      setTimeout(()=>{try{form?.remove()}catch(_){}},5000);
      setTimeout(()=>{try{frame?.remove()}catch(_){}},60000);
      resolve({method:'POST_FORM_RESPONSE'});
    }catch(e){
      try{form?.remove()}catch(_){}
      try{frame?.remove()}catch(_){}
      reject(e);
    }
  });
}
async function refreshCurrentExamSubmissionConfig(){
  if(!currentExam?.id)throw new Error('試験情報を確認できません。');
  const latest=await fetchJsonWithMeta('data/exams.json');
  const fresh=(latest.data?.exams||[]).find(e=>String(e.id)===String(currentExam.id));
  if(!fresh)throw new Error('最新の試験データが見つかりません。先生に確認してください。');
  const oldQs=currentExam.questions||[],newQs=fresh.questions||[];
  const sameShape=oldQs.length===newQs.length&&oldQs.every((q,i)=>String(q.id)===String(newQs[i]?.id)&&String(q.label||'')===String(newQs[i]?.label||'')&&JSON.stringify((q.options||[]).map(String))===JSON.stringify((newQs[i]?.options||[]).map(String)));
  if(!sameShape)throw new Error('試験内容が更新されています。いったん試験一覧へ戻り、もう一度開いてください。');
  // 回答画面を開いた後に先生がGoogleフォーム連携を更新しても、提出直前に最新版だけ取り直す。
  currentExam.formSubmission=fresh.formSubmission||null;
  currentExam.googleFormUrl=fresh.googleFormUrl||'';
  currentExam.status=fresh.status;
  currentExam.published=fresh.published;
  currentExam.publishWindow=fresh.publishWindow||null;
  currentExam.access=fresh.access||currentExam.access;
  currentExam.updatedAt=fresh.updatedAt||currentExam.updatedAt;
  const idx=exams.findIndex(e=>String(e.id)===String(currentExam.id));
  if(idx>=0)exams[idx]={...exams[idx],formSubmission:currentExam.formSubmission,googleFormUrl:currentExam.googleFormUrl,status:currentExam.status,published:currentExam.published,publishWindow:currentExam.publishWindow,access:currentExam.access,updatedAt:currentExam.updatedAt};
  dataVersionMeta.exams=latest.data?.updatedAt||latest.lastModified||dataVersionMeta.exams;
  updateVersionStatus();
  return currentExam.formSubmission;
}
async function sendCurrentExamToGoogle(answers,name){
  if(!currentExam.formSubmission)return {sent:false,reason:'not_configured'};
  if(!validFormSubmissionConfig())throw new Error('Googleフォーム連携設定が不完全です。担当の先生に知らせてください。');
  const f=currentExam.formSubmission,fields={};
  if(f.nameEntry&&name)fields[f.nameEntry]=name;
  fields[f.studentCodeEntry]=currentUser.studentCode;
  for(const m of f.questionEntries){
    const v=answers[m.questionId]??answers[String(m.questionId)]??'';
    if(String(v).trim()==='')throw new Error(`解答データが空です（設問ID ${m.questionId}）。いったん試験を開き直してください。`);
    addGoogleField(fields,m.entry,googleFormMappedValueStudent(v,m));
  }
  // 1つのGoogleフォーム項目に複数のT-DX解答欄をまとめた場合でも、
  // 元の並び順・同じ値の重複回数を失わないよう、専用の記述式entryへ原本を保存する。
  if(f.rawAnswerEntry)fields[f.rawAnswerEntry]=TDX.buildAnswerPayload(currentExam,answers);
  await postGoogleForm(f.actionUrl,fields,f.pageHistory);
  return {sent:true,attemptedAt:new Date().toISOString(),entryCount:Object.keys(fields).length};
}
function directQuestionShape(exam){return JSON.stringify((exam?.questions||[]).map(q=>[String(q.id),String(q.label||''),(q.options||[]).map(String)]))}
function saveDirectSnapshot(snapshot,state){
  snapshot.directState=state;
  try{localStorage.setItem(answerSnapshotKey(snapshot.examId,currentUser.studentCode),JSON.stringify(snapshot));return true}catch(_){return false}
}
function setSubmissionBusy(value){
  submissionBusy=value;
  for(const id of ['submitBtn','pdfBtn','resultBackBtn','resultAnalysisBtn','logoutBtn','tdxReloadBtn','backBtn']){const b=$(id);if(b)b.disabled=value;}
  if($('pdfBtn'))$('pdfBtn').textContent=value?'成績表をPDF保存（送信処理待ち）':'成績表をPDF保存';
}
const waitDirect=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function waitDirectCountdown(ms){
  const deadline=Date.now()+ms;
  do{const remaining=Math.max(0,deadline-Date.now());lastFormSendState={phase:'wait',seconds:Math.ceil(remaining/1000)};renderDirectSendStatus();if(!remaining)break;await waitDirect(Math.min(250,remaining));}while(true);
}
function renderDirectSendStatus(){
  const box=$('formSendResult');if(!box)return;box.replaceChildren();
  const st=lastFormSendState||{};
  if(st.reason==='not_configured'||(!currentExam?.formSubmission&&!st.phase&&!st.error)){box.classList.add('hidden');return;}
  const title=document.createElement('strong'),msg=document.createElement('span');
  const busy=['wait','send','grace'].includes(st.phase);
  box.className='form-send-result '+(busy?'direct-wait':st.sent?'success':'error');box.setAttribute('aria-live','polite');box.setAttribute('aria-busy',String(busy));
  if(st.phase==='wait'){title.textContent=`回答送信を準備しています（あと ${st.seconds} 秒）`;msg.textContent='通信集中を防ぐため送信時間を調整しています。画面を閉じないでください。';}
  else if(st.phase==='send'){title.textContent='Googleフォームへの送信処理中';msg.textContent='試験設定を確認し、回答を送信しています。画面を閉じないでください。';}
  else if(st.phase==='grace'){title.textContent='回答の送信処理を実行しました';msg.textContent='通信のための待機時間です。PDF保存ボタンが有効になるまで画面を閉じないでください。';}
  else if(st.sent){title.textContent='✓ Googleフォームへの送信処理終了';msg.textContent='成績表をPDF保存できます。Googleフォーム側での受信は確認できません。';}
  else{title.textContent='⚠ Googleフォームへの送信処理が完了しませんでした';msg.textContent=(st.error||'送信状態を確認できませんでした。')+' 成績表はPDF保存できます。担当の先生に知らせてください。';}
  box.append(title,msg);
  if(!submissionBusy&&!st.sent&&st.retryable&&pendingDirectSubmission){const b=document.createElement('button');b.type='button';b.className='orange';b.textContent='回答を再送信する';b.onclick=()=>{if(st.recovered&&!confirm('前回の回答が届いている場合は重複する可能性があります。再送信しますか？'))return;runDirectSubmission(pendingDirectSubmission);};box.append(b);}
}
async function runDirectSubmission(snapshot){
  if(submissionBusy||!currentUser||!currentExam||snapshot.examId!==String(currentExam.id))return;
  setSubmissionBusy(true);let dispatched=false;
  try{
    await waitDirectCountdown(Math.floor(Math.random()*(SEND_SPREAD_MS+1)));
    lastFormSendState={phase:'send'};renderDirectSendStatus();
    if(navigator.onLine===false)throw new Error('ネットワークに接続されていません。');
    if(snapshot.shape!==directQuestionShape(currentExam))throw new Error('試験内容が更新されています。先生に連絡してください。');
    await refreshCurrentExamSubmissionConfig();
    if(!eligible(currentExam,currentUser))throw new Error('試験の公開期間が終了したか、受験対象が変更されています。先生に連絡してください。');
    if(!currentExam.formSubmission)throw new Error('Googleフォームの連携設定が変更されています。先生に連絡してください。');
    if(currentExam.formSubmission.nameRequired&&!currentStudentName)throw new Error('氏名が必要です。先生に連絡してください。');
    const state=await sendCurrentExamToGoogle(snapshot.answers,currentStudentName);
    if(!state.sent)throw new Error('送信処理を開始できませんでした。');
    dispatched=true;saveDirectSnapshot(snapshot,'dispatched');
    lastFormSendState={phase:'grace'};renderDirectSendStatus();await waitDirect(SEND_GRACE_MS);
    lastFormSendState=state;
  }catch(e){console.error(e);if(!dispatched)saveDirectSnapshot(snapshot,'pending');lastFormSendState={sent:false,error:e.name==='AbortError'?'試験設定の確認が時間内に完了しませんでした。':String(e.message||'送信エラー'),retryable:!dispatched};}
  finally{setSubmissionBusy(false);renderDirectSendStatus();}
}
async function submitExam(){
  if(submissionBusy||!currentExam||!currentUser)return;
  if(!eligible(currentExam,currentUser)){alert('この試験の公開期間は終了しました。回答は送信できません。');renderExamList();show('examListPanel');return}
  if(!currentExam.formSubmission){
    setSubmissionBusy(true);
    try{await refreshCurrentExamSubmissionConfig();if(!eligible(currentExam,currentUser))throw new Error('この試験の公開期間は終了しました。');}
    catch(e){alert(e.message||'最新の試験設定を確認できませんでした。');return;}
    finally{setSubmissionBusy(false);}
  }
  const answers=collectAnswers(),missing=currentExam.questions.length-Object.keys(answers).length,linked=!!currentExam.formSubmission;
  if(linked&&missing){alert(`未回答が${missing}個あります。すべての解答欄を回答してから提出してください。`);return}
  if(!linked&&missing&&!confirm(`未回答が${missing}個あります。このまま提出しますか？`))return;
  const name=$('studentName')?.value.trim()||'';
  if(linked&&currentExam.formSubmission?.nameRequired&&!name){alert('氏名を入力してください。');$('studentName').focus();return}
  currentStudentName=name;pendingDirectSubmission=null;
  lastResult=TDX.scoreExam(currentExam,answers);
  if(linked){
    pendingDirectSubmission={examId:String(currentExam.id),answers:{...answers},shape:directQuestionShape(currentExam),savedAt:new Date().toISOString(),hadName:!!name};
    saveDirectSnapshot(pendingDirectSubmission,'pending');lastFormSendState={phase:'wait',seconds:15};
  }else{saveStudentAnswerSnapshot(answers);lastFormSendState={sent:false,reason:'not_configured'};}
  renderResult(lastResult,answers);show('resultPanel');window.scrollTo(0,0);
  if(linked)await runDirectSubmission(pendingDirectSubmission);
}
function recoverDirectAnswer(examId){
  if(submissionBusy||!currentUser)return;
  const exam=exams.find(e=>String(e.id)===String(examId)),old=loadStudentAnswerSnapshot(examId);
  if(!exam||!audienceAllowed(exam,currentUser)||!old||!(old.directState==='pending'||old.receipt?.state==='pending'))return;
  const shape=directQuestionShape(exam),oldShape=old.shape||old.receipt?.shape;
  if(oldShape!==shape||!exam.questions.every(q=>q.options.map(String).includes(String(old.answers[q.id]??'')))){alert('試験内容が変わっています。保存済みの回答は消さず、先生に連絡してください。');return}
  let name='';if(old.hadName||old.receipt?.hadName||exam.formSubmission?.nameRequired){const v=prompt('成績表に使用する氏名を入力してください。');if(v===null)return;name=v.trim();}
  currentExam=exam;currentStudentName=name;pendingDirectSubmission={examId:String(exam.id),shape,answers:{...old.answers},savedAt:old.savedAt,hadName:!!name};
  lastResult=TDX.scoreExam(exam,old.answers);lastFormSendState={sent:false,error:'端末内に保存された回答です。前回のフォーム受信状況は不明です。再送信は重複する場合があります。',retryable:!!exam.formSubmission&&eligible(exam,currentUser),recovered:true};
  renderResult(lastResult,old.answers);show('resultPanel');window.scrollTo(0,0);
}
function sectionStat(section,r){
  const rows=r.detail.filter(d=>d.q.section===section.id),correct=rows.filter(d=>d.correct).length,total=rows.length;
  return {score:r.sectionScores[section.id]||0,points:section.points||0,correct,total,rate:total?Math.round(correct/total*100):0};
}
function renderResult(r,answers){
  const totalPoints=currentExam.totalPoints||currentExam.sections.reduce((sum,s)=>sum+(Number(s.points)||0),0)||100;
  $('resultTitle').textContent=currentExam.title;$('scoreValue').textContent=r.total;$('scoreDen').textContent=` / ${totalPoints}`;$('resultCode').textContent=currentStudentName?`氏名：${currentStudentName}　｜　4桁番号：${currentUser.studentCode}`:`4桁番号：${currentUser.studentCode}`;
  const scorePct=totalPoints>0?Math.max(0,Math.min(100,(Number(r.total||0)/Number(totalPoints))*100)):0;
  const scoreOrbit=document.querySelector('#resultSheet .score-orbit');
  if(scoreOrbit){
    scoreOrbit.style.background=scorePct>=99.999
      ? 'conic-gradient(#3de5ff 0%, #4a72ff 100%)'
      : `conic-gradient(#3de5ff 0%, #4a72ff ${scorePct.toFixed(3)}%, rgba(255,255,255,.1) ${scorePct.toFixed(3)}% 100%)`;
    scoreOrbit.setAttribute('aria-label',`得点率 ${Math.round(scorePct)}%`);
  }
  const analysisBtn=$('resultAnalysisBtn');if(analysisBtn){analysisBtn.classList.toggle('hidden',!analysisEntryFor(currentExam.id));analysisBtn.onclick=()=>{if(!submissionBusy)openStudentAnalysis(currentExam.id)}}
  renderDirectSendStatus();
  const bars=$('sectionBars');bars.innerHTML='';currentExam.sections.forEach(s=>{const st=sectionStat(s,r);bars.insertAdjacentHTML('beforeend',`<div class="bar-row"><strong>${s.name}</strong><div class="bar"><div style="width:${st.rate}%"></div></div><div>${st.score}/${st.points}点<br><span class="small muted">正答率 ${st.rate}%</span></div></div>`) });
  const body=$('detailBody');body.innerHTML='';r.detail.forEach(d=>{const answer=d.answer||'未回答';let correctText=d.q.answer;if(d.q.type.includes('unordered')&&d.q.groupAnswers)correctText=d.q.groupAnswers.join('・');const earned=d.groupAward??d.earned;body.insertAdjacentHTML('beforeend',`<tr><td>${d.q.label}</td><td>${answer}</td><td>${correctText}</td><td class="${d.correct?'ok':'ng'}">${d.correct?'○':'×'}</td><td>${earned}</td></tr>`) });
}
function answerSnapshotKey(examId,studentCode){return `tdx:answer:${examId}:${studentCode}`}
function saveStudentAnswerSnapshot(answers){
  try{if(!currentExam||!currentUser)return;localStorage.setItem(answerSnapshotKey(currentExam.id,currentUser.studentCode),JSON.stringify({savedAt:new Date().toISOString(),answers}))}catch(e){console.warn('answer snapshot save failed',e)}
}
function loadStudentAnswerSnapshot(examId){
  try{const raw=localStorage.getItem(answerSnapshotKey(examId,currentUser?.studentCode||''));if(!raw)return null;const x=JSON.parse(raw);return x&&x.answers?x:null}catch(e){return null}
}
function publicAnalysisUnits(exam){
  const questions=exam?.questions||[],seen=new Set(),units=[];
  questions.forEach((q,index)=>{const grouped=!!q.group&&['unordered_item','complete_item','unordered_complete_item'].includes(q.type),key=grouped?`g:${q.group}`:`q:${q.id}`;if(seen.has(key))return;seen.add(key);const members=grouped?questions.filter(x=>x.group===q.group):[q];units.push({key,type:q.type,members,index})});return units;
}
function ownUnitMark(answers,unit){
  if(!answers||!unit?.members?.length)return {mark:'—',cls:'none'};const score=TDX.scoreExam(currentExam,answers),detail=q=>q?score.detail.find(d=>String(d.q.id)===String(q.id)):null;
  if(unit.type==='normal'){return detail(unit.members[0])?.correct?{mark:'○',cls:'ok'}:{mark:'×',cls:'ng'}}
  if(unit.type==='unordered_item'){const hits=unit.members.map(detail).filter(d=>d?.correct).length;return hits===unit.members.length?{mark:'○',cls:'ok'}:hits?{mark:'△',cls:'partial'}:{mark:'×',cls:'ng'}}
  const full=!!detail(unit.members[0])?.correct;return full?{mark:'○',cls:'ok'}:{mark:'×',cls:'ng'};
}
function analysisScopeSnapshot(entry){
  if(publicAnalysisScope==='class'){const info=analysisClassEntry(entry);if(info.snapshot)return {snapshot:info.snapshot,label:`${currentAnalysisClassKey()}組`}}
  return {snapshot:entry.overall,label:'全体'};
}
async function openStudentAnalysis(examId){
  const entry=await ensureAnalysisEntry(examId);if(!entry?.overall?.questions){alert('この試験の分析結果はまだ公開されていないか、公開データの更新がまだ反映されていません。少し待ってから最新状態を再読込してください。');return}
  if(!analysisVisibleToCurrentUser(entry)){alert('この分析結果はあなたのクラスには公開されていません。');return}
  currentExam=analysisExamShell(entry);publicAnalysisScope=analysisClassEntry(entry).snapshot?'class':'all';$('publicAnalysisSort').value='rate-desc';renderPublicAnalysis();show('analysisPanel');window.scrollTo(0,0);
}
function renderPublicAnalysis(){
  const entry=analysisEntryFor(currentExam?.id);if(!entry)return;const scoped=analysisScopeSnapshot(entry),snap=scoped.snapshot,sort=$('publicAnalysisSort')?.value||'rate-desc';
  $('analysisClassBtn').classList.toggle('active',publicAnalysisScope==='class');$('analysisAllBtn').classList.toggle('active',publicAnalysisScope==='all');$('analysisClassBtn').disabled=!analysisClassEntry(entry).snapshot;
  $('publicAnalysisTitle').textContent=`${currentExam.title}　${scoped.label}分析`;
  const dt=entry.generatedAt?new Intl.DateTimeFormat('ja-JP',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(entry.generatedAt)):'';
  $('publicAnalysisMeta').textContent=`集計 ${snap.participants||0}人${dt?` ／ 更新 ${dt}`:''} ／ 平均点 ${Number(snap.averageScore||0).toFixed(1)}点`;
  let stats=[...(snap.questions||[])];if(sort==='rate-desc')stats.sort((a,b)=>b.pct-a.pct||a.order-b.order);else if(sort==='rate-asc')stats.sort((a,b)=>a.pct-b.pct||a.order-b.order);else stats.sort((a,b)=>a.order-b.order);
  const units=new Map(publicAnalysisUnits(currentExam).map(u=>[u.key,u])),saved=loadStudentAnswerSnapshot(currentExam.id),answers=saved?.answers||null,chart=$('publicAnalysisChart');
  chart.innerHTML=`<div class="public-chart-scale"><div></div><div class="public-scale-track"><span>0%</span><span>50%</span><span>100%</span></div><div></div><div></div></div>`+stats.map(x=>{const own=ownUnitMark(answers,units.get(x.key)||{type:'normal',members:[]});return `<div class="public-rate-row"><div class="public-rate-label"><strong>${escapeHtmlStudent(x.label)}</strong><small>${escapeHtmlStudent(x.section||'')} ${x.metricLabel&&x.metricLabel!=='正答率'?`・${escapeHtmlStudent(x.metricLabel)}`:''}</small></div><div class="public-rate-track"><span style="width:${Math.max(0,Math.min(100,Number(x.pct||0)))}%"></span></div><div class="public-own-cell"><i class="own-marker ${own.cls}" title="自分：${own.mark}">${own.mark}</i></div><div class="public-rate-value">${Number(x.pct||0).toFixed(1)}%</div></div>`}).join('');
  renderPublicAnalysisFacts(stats,answers,units,snap);
}
function escapeHtmlStudent(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function renderPublicAnalysisFacts(stats,answers,units,snap){
  const root=$('publicAnalysisFacts');if(!root)return;if(!stats.length){root.innerHTML='<div class="notice">集計データがありません。</div>';return}
  const high=[...stats].sort((a,b)=>b.pct-a.pct||a.order-b.order)[0],low=[...stats].sort((a,b)=>a.pct-b.pct||a.order-b.order)[0],over80=stats.filter(x=>x.pct>=80).length,under50=stats.filter(x=>x.pct<50).length;
  let ownMiss=null;if(answers){ownMiss=stats.filter(x=>x.pct>=80).filter(x=>{const m=ownUnitMark(answers,units.get(x.key)||{type:'normal',members:[]});return m.cls==='ng'||m.cls==='partial'}).length}
  const cards=[['最も高い',`${high.label}　${Number(high.pct).toFixed(1)}%`],['最も低い',`${low.label}　${Number(low.pct).toFixed(1)}%`],['80%以上',`${over80}問`],['50%未満',`${under50}問`],['平均点',`${Number(snap.averageScore||0).toFixed(1)} / ${Number(currentExam.totalPoints||100)}点`]];
  if(ownMiss!==null)cards.push(['80%以上で自分が未達',`${ownMiss}問`]);else cards.push(['自分との比較','この端末に回答履歴なし']);
  root.innerHTML=cards.map(([k,v])=>`<div class="fact-card"><span>${escapeHtmlStudent(k)}</span><strong>${escapeHtmlStudent(v)}</strong></div>`).join('');
}
function buildQuickPdfSheet(r){
  const totalPoints=currentExam.totalPoints||currentExam.sections.reduce((sum,s)=>sum+(Number(s.points)||0),0)||100;
  const overallRate=totalPoints?Math.round(r.total/totalPoints*100):0;
  const sheet=document.createElement('div');sheet.className='pdf-quick-sheet';
  const header=document.createElement('div');header.className='pdf-quick-header';
  header.innerHTML='<div><div class="pdf-brand">T-DX Lab☆問題演習システム</div><div class="pdf-kicker">QUICK RESULT / 速報版</div></div><div class="pdf-a4-badge">1 / 2</div>';
  sheet.appendChild(header);
  const title=document.createElement('h1');title.className='pdf-quick-title';title.textContent=currentExam.title;sheet.appendChild(title);
  const meta=document.createElement('div');meta.className='pdf-quick-meta';
  const metaItems=[['氏名',currentStudentName||'-'],['教科',currentExam.subject||'-'],['4桁番号',currentUser.studentCode],['実施日',new Intl.DateTimeFormat('ja-JP',{year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())]];
  metaItems.forEach(([k,v])=>{const box=document.createElement('div');const key=document.createElement('span');key.textContent=k;const val=document.createElement('strong');val.textContent=v;box.append(key,val);meta.appendChild(box)});sheet.appendChild(meta);
  const score=document.createElement('div');score.className='pdf-quick-score';
  const scoreMain=document.createElement('div');scoreMain.className='pdf-score-main';scoreMain.innerHTML=`<span>${r.total}</span><small> / ${totalPoints} 点</small>`;
  const scoreRate=document.createElement('div');scoreRate.className='pdf-score-rate';scoreRate.innerHTML=`<strong>${overallRate}%</strong><span>得点率</span>`;
  score.append(scoreMain,scoreRate);sheet.appendChild(score);
  const sectionTitle=document.createElement('div');sectionTitle.className='pdf-section-title';sectionTitle.innerHTML='<span>SECTION PERFORMANCE</span><h2>大問別の得点・正答率</h2>';sheet.appendChild(sectionTitle);
  const grid=document.createElement('div');grid.className='pdf-section-grid';
  currentExam.sections.forEach(s=>{const st=sectionStat(s,r);const card=document.createElement('div');card.className='pdf-section-card';card.innerHTML=`<div class="pdf-section-card-top"><strong></strong><span>${st.score} / ${st.points}点</span></div><div class="pdf-rate-line"><div><i style="width:${st.rate}%"></i></div><b>${st.rate}%</b></div><div class="pdf-correct-count">正答 ${st.correct} / ${st.total}</div>`;card.querySelector('strong').textContent=s.name;grid.appendChild(card)});sheet.appendChild(grid);
  const note=document.createElement('div');note.className='pdf-quick-note';note.innerHTML='<strong>速報版</strong><span>このPDFは提出直後の採点結果です。クラス平均・全体分布などの集計結果は含みません。</span>';sheet.appendChild(note);
  const footer=document.createElement('div');footer.className='pdf-quick-footer';footer.textContent='T-DX Lab - 学びを、データで次の一問へ。';sheet.appendChild(footer);
  return sheet;
}
function buildQuestionPdfSheet(r){
  const sheet=document.createElement('div');sheet.className='pdf-question-sheet';
  const header=document.createElement('div');header.className='pdf-quick-header';
  header.innerHTML='<div><div class="pdf-brand">T-DX Lab☆問題演習システム</div><div class="pdf-kicker">QUESTION CHECK / 設問別結果</div></div><div class="pdf-a4-badge">2 / 2</div>';
  sheet.appendChild(header);
  const title=document.createElement('h1');title.className='pdf-question-title';title.textContent=currentExam.title;sheet.appendChild(title);
  const correctCount=r.detail.filter(d=>d.correct).length;
  const wrongCount=r.detail.length-correctCount;
  const summary=document.createElement('div');summary.className='pdf-question-summary';
  summary.innerHTML=`<div class="name"><span>氏名</span><strong>${currentStudentName||'-'}</strong></div><div><span>4桁番号</span><strong>${currentUser.studentCode}</strong></div><div class="good"><span>○ 正解</span><strong>${correctCount}</strong></div><div class="bad"><span>× 不正解</span><strong>${wrongCount}</strong></div><div><span>解答欄</span><strong>${r.detail.length}</strong></div>`;
  sheet.appendChild(summary);
  const note=document.createElement('div');note.className='pdf-question-note';note.textContent='各解答欄の判定を一覧で確認できます。完答問題は、グループ全体が正解した場合に○となります。';sheet.appendChild(note);
  const columnCount=r.detail.length>72?3:2;
  const grid=document.createElement('div');grid.className=`pdf-question-grid ${columnCount===3?'three-cols':'two-cols'}`;
  const perCol=Math.ceil(r.detail.length/columnCount);
  for(let c=0;c<columnCount;c++){
    const rows=r.detail.slice(c*perCol,(c+1)*perCol);
    if(!rows.length)continue;
    const table=document.createElement('table');table.className='pdf-question-table';
    table.innerHTML='<thead><tr><th>設問</th><th>判定</th></tr></thead><tbody></tbody>';
    const body=table.querySelector('tbody');
    rows.forEach(d=>{
      const tr=document.createElement('tr');
      const label=document.createElement('td');label.className='pdf-question-label';label.textContent=d.q.label;
      const mark=document.createElement('td');mark.className=`pdf-question-mark ${d.correct?'ok':'ng'}`;mark.textContent=d.correct?'○':'×';
      tr.append(label,mark);body.appendChild(tr);
    });
    grid.appendChild(table);
  }
  sheet.appendChild(grid);
  const footer=document.createElement('div');footer.className='pdf-quick-footer';footer.textContent='T-DX Lab - 学びを、データで次の一問へ。';sheet.appendChild(footer);
  return sheet;
}
async function capturePdfSheet(sheet){
  document.body.appendChild(sheet);
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  const canvas=await html2canvas(sheet,{scale:2,backgroundColor:'#ffffff',useCORS:true,logging:false,scrollX:0,scrollY:0});
  sheet.remove();
  return canvas;
}
function addCanvasToPdfPage(doc,canvas){
  const pageW=210,pageH=297,margin=8,maxW=pageW-margin*2,maxH=pageH-margin*2,ratio=canvas.width/canvas.height;
  let w=maxW,h=w/ratio;if(h>maxH){h=maxH;w=h*ratio}
  const x=(pageW-w)/2,y=(pageH-h)/2;
  doc.addImage(canvas.toDataURL('image/jpeg',0.94),'JPEG',x,y,w,h,undefined,'FAST');
}
async function pdf(){
  if(submissionBusy)return;
  if(!lastResult||!currentExam||!currentUser)return;
  const btn=$('pdfBtn'),old=btn.textContent;btn.disabled=true;btn.textContent='PDF作成中…';
  const name=`${currentExam.subject}_${currentExam.title}_${currentUser.studentCode}_速報版.pdf`.replace(/[\\/:*?"<>|]/g,'_');
  try{
    if(!window.html2canvas||!window.jspdf?.jsPDF)throw new Error('PDFライブラリを読み込めませんでした。');
    const first=await capturePdfSheet(buildQuickPdfSheet(lastResult));
    const second=await capturePdfSheet(buildQuestionPdfSheet(lastResult));
    const {jsPDF}=window.jspdf,doc=new jsPDF({orientation:'portrait',unit:'mm',format:'a4',compress:true});
    addCanvasToPdfPage(doc,first);
    doc.addPage('a4','portrait');
    addCanvasToPdfPage(doc,second);
    doc.save(name);
  }catch(e){console.error(e);document.querySelectorAll('.pdf-quick-sheet,.pdf-question-sheet').forEach(x=>x.remove());alert(`PDFを作成できませんでした。${e.message||''}`)}finally{btn.disabled=false;btn.textContent=old}
}
function parseQrPayload(text){
  const m=String(text||'').trim().match(/^TDX\|(\d{4})\|([A-Z0-9-]{10,})$/i);if(!m)return null;return {studentCode:m[1],accessCode:m[2].toUpperCase()};
}
async function openQrScanner(){
  const modal=$('qrModal');modal.classList.remove('hidden');$('qrScanMsg').textContent='カメラへのアクセスを許可してください。';
  if(!window.Html5Qrcode){$('qrScanMsg').textContent='QR読取ライブラリを読み込めませんでした。アクセスキーを手入力してください。';return}
  try{
    qrScanner=new Html5Qrcode('qrReader');
    await qrScanner.start({facingMode:'environment'},{fps:10,qrbox:{width:240,height:240}},async decoded=>{
      const p=parseQrPayload(decoded);if(!p){$('qrScanMsg').textContent='T-DX LabのQRコードではありません。';return}
      $('studentCode').value=p.studentCode;$('accessCode').value=p.accessCode;$('qrScanMsg').textContent='QRコードを読み取りました。';
      await closeQrScanner();setTimeout(login,120);
    },()=>{});
  }catch(e){console.error(e);$('qrScanMsg').textContent='カメラを起動できませんでした。ブラウザのカメラ権限を確認するか、アクセスキーを手入力してください。'}
}
async function closeQrScanner(){
  if(qrScanner){try{await qrScanner.stop()}catch(e){} try{await qrScanner.clear()}catch(e){} qrScanner=null}
  $('qrModal').classList.add('hidden');
}
$('loginBtn').onclick=login;$('logoutBtn').onclick=()=>{if(submissionBusy)return;currentUser=null;currentExam=null;currentStudentName='';lastFormSendState=null;accessibleExams=[];$('studentName').value='';show('loginPanel')};$('backBtn').onclick=()=>show('examListPanel');$('resultBackBtn').onclick=()=>{if(submissionBusy)return;renderExamList();show('examListPanel')};$('analysisBackBtn').onclick=()=>show('examListPanel');$('submitBtn').onclick=submitExam;$('pdfBtn').onclick=pdf;
$('analysisClassBtn').onclick=()=>{publicAnalysisScope='class';renderPublicAnalysis()};$('analysisAllBtn').onclick=()=>{publicAnalysisScope='all';renderPublicAnalysis()};$('publicAnalysisSort').onchange=renderPublicAnalysis;
$('qrLoginBtn').onclick=openQrScanner;$('qrCloseBtn').onclick=closeQrScanner;
document.querySelector('.tdx-version-pill')?.replaceChildren('v'+APP_VERSION);
window.addEventListener('beforeunload',e=>{if(submissionBusy){e.preventDefault();e.returnValue='';}});
bindVersionStatus();
loadData().catch(e=>{$('loginMsg').className='error small';$('loginMsg').textContent='データ読み込みに失敗しました。GitHub PagesまたはローカルWebサーバーで開いてください。'});
