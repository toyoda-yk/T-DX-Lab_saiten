/* T-DX Lab — OEN backup export/merge, additive extension for v1.27.9. */
(()=>{
  'use strict';
  const RECEIVER_URL='https://script.google.com/a/macros/oen.ed.jp/s/AKfycbznPlVe6lHcpXqGUygqDFI2c2nSPuySmUzOEojk8H-CiHcNe8uRnIhIaw6V8vkLpk6E/exec';
  const byId=id=>document.getElementById(id);
  const originAllowed=origin=>{try{const u=new URL(origin);return u.protocol==='https:'&&(u.hostname==='script.google.com'||u.hostname==='script.googleusercontent.com'||u.hostname.endsWith('-script.googleusercontent.com')||u.hostname.endsWith('.script.googleusercontent.com'))}catch(_){return false}};
  function adminRequest(action,payload={},timeout=90000){
    return new Promise((resolve,reject)=>{
      if(!navigator.onLine){reject(new Error('ネットワークに接続してください。'));return}
      const nonce=[...crypto.getRandomValues(new Uint8Array(16))].map(v=>v.toString(16).padStart(2,'0')).join('');
      const frame=document.createElement('iframe'),form=document.createElement('form');
      let timer,done=false;
      const finish=(err,result)=>{if(done)return;done=true;clearTimeout(timer);window.removeEventListener('message',onMessage);form.remove();frame.remove();err?reject(err):resolve(result)};
      const onMessage=e=>{const m=e.data;if(!originAllowed(e.origin)||m?.type!=='TDX_FORM_ADMIN_V1'||m.nonce!==nonce)return;const r=m.result;r?.ok===true?finish(null,r):finish(new Error(String(r?.message||'バックアップを取得できませんでした。')))};
      window.addEventListener('message',onMessage);
      timer=setTimeout(()=>finish(new Error('回答保存システムからの取得が時間内に完了しませんでした。OENログイン・GASのデプロイを確認してください。')),timeout);
      try{
        frame.name='tdx_admin_'+nonce;frame.hidden=true;frame.setAttribute('aria-hidden','true');document.body.appendChild(frame);
        form.hidden=true;form.method='POST';form.action=RECEIVER_URL;form.target=frame.name;form.acceptCharset='UTF-8';
        for(const [name,value] of Object.entries({action,nonce,payload:JSON.stringify(payload)})){
          const input=document.createElement('input');input.type='hidden';input.name=name;input.value=value;form.appendChild(input);
        }
        document.body.appendChild(form);HTMLFormElement.prototype.submit.call(form);
      }catch(e){finish(e)}
    });
  }
  function jstTime(iso){const n=Date.parse(iso);if(!Number.isFinite(n))throw new Error('保存時刻が不正です。');return new Date(n+9*3600000).toISOString().slice(0,19).replace('T',' ').replace(/-/g,'/');}
  function validatedBackups(exam,rows){
    if(!Array.isArray(rows))throw new Error('バックアップ一覧を確認できません。');
    const result=new Map();
    for(const r of rows){
      if(!/^\d{4}$/.test(r.code)||result.has(r.code))throw new Error('バックアップの番号が不正です。');
      const parsed=TDX.parseAnswerPayload(r.payload,exam);
      if(!parsed?.ok||exam.questions.some(q=>!q.options.map(String).includes(String(parsed.answers?.[q.id]??''))))throw new Error('バックアップと試験設定が一致しません。');
      result.set(r.code,{...r,time:jstTime(r.receivedAt),answers:parsed.answers});
    }
    return result;
  }
  function backupWorkbook(exam,rows,original=null){
    const data=validatedBackups(exam,rows),rawHeader='T-DXバックアップ原本';
    if(!original){return {rows:[['タイムスタンプ','4桁番号',rawHeader,...exam.questions.map(q=>String(q.label))],...[...data.values()].map(r=>[r.time,r.code,r.payload,...exam.questions.map(q=>String(r.answers[q.id]))])],added:data.size,matched:0,different:0,unknown:0};}
    if(!Array.isArray(original)||!Array.isArray(original[0])||original.length<1)throw new Error('回答ファイルの見出しが見つかりません。');
    const headers=original[0].map(x=>String(x??'')),ti=findHeaderIndex(headers,['タイムスタンプ','timestamp'],-1),ci=findHeaderIndex(headers,['クラス・出席番号','出席番号','4桁番号','４桁番号'],-1),ni=findHeaderIndex(headers,['名前','氏名','name'],-1);
    if(ti<0||ci<0||ti===ci)throw new Error('タイムスタンプ・4桁番号の列を確認してください。列の推測による補完は行いません。');
    const width=headers.length;if(original.some(r=>r.slice(width).some(v=>String(v??'').trim())))throw new Error('見出しのない回答列があります。元のExcelを確認してください。');
    if(exam.formSubmission?.questionEntries?.length!==exam.questions.length)throw new Error('既存のフォーム連携設定を確認してください。');
    const existing=new Map();
    for(let i=1;i<original.length;i++){
      const row=original[i],code=normalizeStudentCode(row[ci]),name=ni>=0?String(row[ni]??''):'';
      if(!code||code==='9999'||isSystemTestResponse(name))continue;
      const raw=rawAnswersFromGoogleResponseRow(exam,row);
      if(raw.status==='exam_mismatch')throw new Error('別試験の回答原本が含まれています。選択した試験とExcelを確認してください。');
      const ans=raw.status==='ok'?raw.answers:answersFromGoogleResponseRow(exam,row,headers,[ti,ci,ni]);
      if(!ans)throw new Error('既存の回答列を安全に照合できません。元のExcelは変更していません。');
      const item={answers:ans,raw:raw.status==='ok',timestampMs:parseResponseTimestamp(row[ti],i),rowIndex:i};
      if(!existing.has(code)||isLaterResponse(item,existing.get(code)))existing.set(code,item);
    }
    // Keep existing cells and order. Mark the added raw column as metadata so legacy
    // fallback scoring does not accidentally treat it as an answer column.
    const copy=original.map(r=>Array.from({length:width},(_,i)=>r[i]??''));copy[0].push(rawHeader);for(let i=1;i<copy.length;i++)copy[i].push('');
    let added=0,matched=0,different=0,unknown=0;
    for(const r of data.values()){
      if(r.code==='9999')continue;
      if(existing.has(r.code)){
        const old=existing.get(r.code);if(!old.answers)unknown++;
        else if(exam.questions.every(q=>String(old.answers[q.id]??'')===String(r.answers[q.id]??'')))matched++;
        else different++;
        continue; // Never replace existing responses, including different or newer attempts.
      }
      const row=Array(width+1).fill('');row[ti]=r.time;row[ci]=r.code;row[width]=r.payload;copy.push(row);added++;
    }
    return {rows:copy,added,matched,different,unknown};
  }
  function downloadWorkbook(exam,result,merged){
    if(typeof XLSX==='undefined'||typeof XLSX.writeFile!=='function')throw new Error('Excel出力ライブラリを読み込んでから実行してください。');
    const wb=XLSX.utils.book_new(),ws=XLSX.utils.aoa_to_sheet(result.rows);XLSX.utils.book_append_sheet(wb,ws,'回答');
    const name=String(exam.title||'試験').replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').slice(0,80);XLSX.writeFile(wb,`${name}_${merged?'欠落補完':'OENバックアップ'}.xlsx`);
  }
  function mount(){
    const file=byId('responseFile'),select=byId('analysisExam');if(!file||!select||byId('backupExportPanel'))return;
    const panel=document.createElement('section');panel.id='backupExportPanel';panel.className='google-form-test-zone';panel.style.cssText='display:block;margin:14px 0;padding:14px;border:1px solid #60768a;border-radius:12px';
    panel.innerHTML=`<strong>OEN回答バックアップ（テスト）</strong><p class="small muted">フォーム編集用URLの登録は不要です。選択した試験の保存済み回答を取得できます。補完は選択した回答Excel/CSVに存在しない4桁番号だけを追加し、既存の回答を上書きしません。異なる解答がある場合は件数を表示します。</p><div class="actions compact-actions"><button class="teacher-action" id="backupDownloadBtn" type="button">バックアップExcel</button><button class="secondary glass-btn" id="backupMergeBtn" type="button">回答Excelの欠落を補完</button></div><p class="small muted" id="backupExportMsg" role="status" aria-live="polite">試験を選択してください。取得はGAS所有者のみ。</p>`;
    file.parentElement.appendChild(panel);
    const download=byId('backupDownloadBtn'),merge=byId('backupMergeBtn'),msg=byId('backupExportMsg');let busy=false;
    const say=(t,tone='muted')=>{msg.className='small '+tone;msg.textContent=t;};
    const sync=()=>{download.disabled=busy||!select.value;merge.disabled=busy||!select.value||!file.files?.[0];};
    select.addEventListener('change',()=>{if(!busy)say('試験を選択しました。');sync()});file.addEventListener('change',sync);new MutationObserver(sync).observe(select,{childList:true,subtree:true});
    async function run(merged){
      if(busy)return;
      const id=String(select.value||''),exam=exams.find(e=>String(e.id)===id),originalFile=merged?file.files?.[0]:null;
      if(!exam||merged&&!originalFile)return;
      busy=true;sync();say('OENの回答保存システムから取得中…','notice');
      try{
        const auth=await adminRequest('getBackupExportToken');if(!/^[a-f0-9]{64}$/i.test(auth.token||''))throw new Error('取得認証を確認できません。GASのバージョンを確認してください。');
        const r=await adminRequest('listBackupAnswers',{examId:id,token:auth.token});
        if(r.examId!==id||select.value!==id||merged&&file.files?.[0]!==originalFile)throw new Error('試験またはファイルが切り替わりました。再度実行してください。');
        const original=merged?await readRows(originalFile):null;if(select.value!==id||merged&&file.files?.[0]!==originalFile)throw new Error('試験またはファイルが切り替わりました。再度実行してください。');
        const out=backupWorkbook(exam,r.rows,original);
        if(!r.rows.length||!merged&&out.added===0){say('この試験のバックアップはまだありません。','notice');return;}
        downloadWorkbook(exam,out,merged);
        say(`保存済み ${r.rows.filter(x=>x.code!=='9999').length}人（テスト番号 ${r.rows.filter(x=>x.code==='9999').length}件）／${merged?'欠落補完':'出力'} ${out.added}人`+(merged?`・一致 ${out.matched}人・回答差異 ${out.different}人・比較不能 ${out.unknown}人（既存回答は維持）`:'')+(r.skipped?`・旧設定/破損等で除外 ${r.skipped}件`:'')+'。ダウンロードしたExcelは通常の回答分析から読み込めます。',r.skipped||out.different||out.unknown?'notice':'success');
      }catch(e){say(e.message||'取得できませんでした。','error');}finally{busy=false;sync();}
    }
    download.addEventListener('click',()=>run(false));merge.addEventListener('click',()=>run(true));sync();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
})();
