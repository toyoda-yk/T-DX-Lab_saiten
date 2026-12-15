/* T-DX Lab — teacher receiver registration, additive extension for v1.27.9. */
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
      const onMessage=e=>{const m=e.data;if(!originAllowed(e.origin)||m?.type!=='TDX_FORM_ADMIN_V1'||m.nonce!==nonce)return;const r=m.result;r?.ok===true?finish(null,r):finish(new Error(String(r?.message||'登録を確認できませんでした。')))};
      window.addEventListener('message',onMessage);
      timer=setTimeout(()=>finish(new Error('登録の確認が時間内に完了しませんでした。OENログイン・GASのデプロイを確認し、再度登録してください。')),timeout);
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
  function configPayload(f){
    if(!f||f.provider!=='google_forms'||!f.actionUrl||!f.studentCodeEntry||!f.questionEntries?.length)throw new Error('先に事前入力URLからGoogleフォーム連携を設定してください。');
    const entries=[f.studentCodeEntry,f.nameEntry,f.rawAnswerEntry,...f.questionEntries.map(m=>m.entry)].filter(Boolean);
    if(entries.some(v=>!/^entry\.\d+$/.test(v))||f.questionEntries.some(m=>!m.entry))throw new Error('Googleフォームの解答対応を確認してください。');
    return {actionUrl:f.actionUrl,entries:[...new Set(entries)]};
  }
  function mount(){
    const panel=byId('publishGoogleFormPanel');
    if(!panel||byId('receiverRegistrationPanel'))return;
    const section=document.createElement('section');section.id='receiverRegistrationPanel';section.className='google-form-test-zone';
    section.style.cssText='display:block;margin-top:14px;padding:14px;border:1px solid #60768a;border-radius:12px';
    section.innerHTML=`<div><strong>回答受信システムへのフォーム登録</strong><p class="small muted">新しいフォームを使うとき・項目を変更したときに実行します。GASを開く必要はありません。すでに登録した他のフォームや回答は変更されません。</p></div>
      <label>Googleフォームの編集用URL（末尾 /edit）<input id="receiverEditUrl" type="url" placeholder="https://docs.google.com/forms/d/…/edit" autocomplete="off" spellcheck="false"/></label>
      <div class="actions compact-actions"><button type="button" class="teacher-action" id="receiverRegisterBtn">受信システムに登録</button></div><p class="small muted" role="status" aria-live="polite" id="receiverRegisterMsg">試験を選び、編集用URLを貼り付けてください。</p>`;
    panel.appendChild(section);
    const input=byId('receiverEditUrl'),button=byId('receiverRegisterBtn'),msg=byId('receiverRegisterMsg');
    const state={busy:false,key:''};
    const selected=()=>exams.find(e=>String(e.id)===String(byId('publishExamSelect')?.value));
    const currentKey=()=>{const e=selected(),f=e?.formSubmission;return JSON.stringify([e?.id||'',f?.actionUrl||'',f?.studentCodeEntry||'',f?.nameEntry||'',f?.rawAnswerEntry||'',(f?.questionEntries||[]).map(m=>[m.questionId,m.entry])])};
    function say(text,tone='muted'){msg.className='small '+tone;msg.textContent=text}
    function sync(){
      const key=currentKey();if(key!==state.key){state.key=key;input.value='';say('試験の編集用URLを貼り付けてください。');}
      const exam=selected();button.disabled=state.busy||!exam||!storedGoogleFormConfigValid(exam);input.disabled=state.busy;
    }
    // Existing teacher code handles selecting, replacing and editing exams. Observe
    // its rendered form area rather than overriding its handlers or publication flow.
    const observer=new MutationObserver(()=>sync());
    const summary=byId('publishFormMappingSummary');if(summary)observer.observe(summary,{childList:true,subtree:true,characterData:true});
    const select=byId('publishExamSelect');if(select){select.addEventListener('change',sync);observer.observe(select,{childList:true,subtree:true});}
    button.addEventListener('click',async()=>{
      if(state.busy)return;
      let data,key,editUrl;
      try{
        const exam=selected();if(!exam||!storedGoogleFormConfigValid(exam))throw new Error('試験のGoogleフォーム連携を先に設定してください。');
        data=configPayload(exam.formSubmission);key=currentKey();editUrl=input.value.trim();
        if(!/^https:\/\/docs\.google\.com\/forms\/(?:u\/\d+\/)?d\/[A-Za-z0-9_-]+\/edit(?:[/?#]|$)/.test(editUrl))throw new Error('回答用URLではなく、フォームの編集用URL（/edit）を入力してください。');
      }catch(e){say(e.message,'error');return}
      state.busy=true;sync();say('登録認証・フォームの項目確認中…','notice');
      try{
        const auth=await adminRequest('getReceiverRegistrationToken');
        if(!/^[a-f0-9]{64}$/i.test(auth.token||''))throw new Error('登録認証を確認できません。GASの新バージョンを確認してください。');
        if(currentKey()!==key)throw new Error('試験が切り替わりました。もう一度登録してください。');
        const r=await adminRequest('registerReceiverForm',{...data,editUrl,token:auth.token});
        if(r.registered!==true||!Number.isInteger(r.count)||r.count<1)throw new Error('登録結果を確認できませんでした。');
        if(currentKey()===key){input.value='';say(`✓ 受信システムへの登録完了（${r.count}項目）。同じフォームを使い続ける場合は再登録不要です。`,'success');}
      }catch(e){if(currentKey()===key)say(e.message,'error')}
      finally{state.busy=false;sync()}
    });
    sync();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
})();
