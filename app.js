(() => {
  const $ = id => document.getElementById(id);
  const views = ["homeView","identityView","examView"];
  let role = null, user = null, exam = null, selectedTask = null, supabase = null, channel = null, localMode = true, editSaveTimer = null, approveCooldownTimer = null, lastEditAt = 0, saveQueue = Promise.resolve();
  const config = window.TSN_CONFIG || {};
  if (config.SUPABASE_URL && config.SUPABASE_ANON_KEY && window.supabase) {
    supabase = window.supabase.createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY);
    localMode = false;
  }
  const show = id => { views.forEach(v => $(v).classList.toggle("hidden", v !== id)); };
  const esc = s => String(s ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const toast = msg => { $("toast").textContent=msg; $("toast").classList.remove("hidden"); setTimeout(()=>$("toast").classList.add("hidden"),2800); };
  const code = () => Math.random().toString(36).slice(2,7).toUpperCase();
  const now = () => new Date().toISOString();
  const fmt = d => new Date(d).toLocaleString("uk-UA",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"});
  const statusLabel = t => t.decision ? (t.decision==="approve"?"Схвалено":"Відхилено") : "Очікує модерації";
  const isExaminer = () => role==="examiner";
  function setTop(){ $("topUser").textContent=user?`${user.first} ${user.last} • #${user.id}`:"Не авторизовано"; $("connectionState").textContent=localMode?"● Локальний режим":"● Синхронізація"; }
  function newExam(){
    return {code:code(),status:"active",createdAt:now(),examiner:user,candidate:null,settings:{target:10,passing:8},tasks:[]};
  }
  async function saveExam(){
    if(localMode){localStorage.setItem("tsn_exam_"+exam.code,JSON.stringify(exam));return true;}
    saveQueue=saveQueue.catch(()=>{}).then(async()=>{
      // Знімок формується безпосередньо перед записом, а не до очікування черги.
      const snapshot=JSON.parse(JSON.stringify(exam));
      const {error}=await supabase.from("exams").upsert({code:snapshot.code,state:snapshot,updated_at:now()},{onConflict:"code"});
      if(error)throw error;
    });
    try{await saveQueue;return true;}
    catch(error){console.error(error);toast("Не вдалося зберегти дані. Перевірте з'єднання.");return false;}
  }
  async function loadExam(c){
    if(localMode){const raw=localStorage.getItem("tsn_exam_"+c);return raw?JSON.parse(raw):null;}
    const {data,error}=await supabase.from("exams").select("state").eq("code",c).maybeSingle();
    if(error) throw error; return data?.state || null;
  }
  function mergeIncomingExam(incoming,preserveTaskId=null,preservedText=""){
    if(!incoming||!exam)return;
    const currentTasks=exam.tasks||[];
    const currentById=new Map(currentTasks.map(task=>[task.id,task]));
    const mergedTasks=(incoming.tasks||[]).map(remoteTask=>{
      const current=currentById.get(remoteTask.id);
      if(!current)return remoteTask;
      const draft=preserveTaskId===remoteTask.id?preservedText:null;
      Object.assign(current,remoteTask);
      if(draft!==null){current.text=draft;}
      return current;
    });
    Object.assign(exam,incoming);
    exam.tasks=mergedTasks;
  }
  function subscribe(){
    if(localMode||!supabase)return;
    if(channel)supabase.removeChannel(channel);
    channel=supabase.channel("exam-"+exam.code).on("postgres_changes",{event:"UPDATE",schema:"public",table:"exams",filter:"code=eq."+exam.code},payload=>{
      if(!payload.new?.state)return;
      const incoming=payload.new.state;
      if(JSON.stringify(incoming)===JSON.stringify(exam))return;
      const previousPassing=Number(exam.settings?.passing??0);
      const incomingPassing=Number(incoming.settings?.passing??0);
      const passingChanged=role==="candidate"&&previousPassing!==incomingPassing;
      const editor=$("candidateEditText");
      const editorActive=!!(editor&&!editor.disabled&&role==="candidate");
      const draft=editorActive?editor.value:"";
      const preserveId=editorActive?selectedTask:null;
      mergeIncomingExam(incoming,preserveId,draft);
      // Отримання оголошень і статусів працює незалежно від редактора.
      // Перемальовуємо списки, але не чіпаємо активне поле та його локальний текст.
      renderExam({preserveEditor:editorActive});
      if(passingChanged)toast(`Екзаменатор змінив прохідний бал: було ${previousPassing}, тепер ${incomingPassing}.`);
    }).subscribe();
  }
  async function refresh(){try{const latest=await loadExam(exam.code);if(latest){exam=latest;renderExam();}}catch(e){console.error(e);}}
  $("chooseExaminer").onclick=()=>startIdentity("examiner");
  $("chooseCandidate").onclick=()=>startIdentity("candidate");
  $("backHome").onclick=()=>show("homeView");
  function startIdentity(r){role=r;$("identityTitle").textContent=r==="examiner"?"Дані екзаменатора":"Дані екзаменованого(-ої)";$("identityHint").textContent=r==="examiner"?"Вкажіть свої дані, щоб створити новий іспит.":"Вкажіть свої дані та код іспиту, отриманий від екзаменатора.";$("joinCodeWrap").classList.toggle("hidden",r!=="candidate");show("identityView");}
  $("identityForm").onsubmit=async e=>{
    e.preventDefault();user={first:$("firstName").value.trim(),last:$("lastName").value.trim(),id:$("staticId").value.trim()};
    if(!user.first||!user.last||!user.id)return;
    if(isExaminer()){
      exam=newExam();await saveExam();enterExam();
    }else{
      const c=$("joinCode").value.trim().toUpperCase();
      if(!c){toast("Введіть код іспиту.");return;}
      try{exam=await loadExam(c);}catch(err){toast("Помилка підключення до бази даних.");return;}
      if(!exam||exam.status!=="active"){toast("Активний іспит із таким кодом не знайдено.");return;}
      if(exam.candidate && exam.candidate.id!==user.id){toast("До цього іспиту вже приєднаний інший учасник.");return;}
      exam.candidate=user;await saveExam();enterExam();
    }
  };
  function enterExam(){setTop();$("examTitle").textContent=isExaminer()?"Керування іспитом":"Практичний іспит";$("examSub").textContent=isExaminer()?(exam.candidate?`${exam.candidate.first} ${exam.candidate.last} • #${exam.candidate.id}`:"Очікування підключення екзаменованого"):`Екзаменатор: ${exam.examiner.first} ${exam.examiner.last} • #${exam.examiner.id}`;$("examCode").textContent="КОД "+exam.code;$("examRoleLabel").textContent=isExaminer()?"ПАНЕЛЬ ЕКЗАМЕНАТОРА":"ПАНЕЛЬ ЕКЗАМЕНОВАНОГО";$("examinerLayout").classList.toggle("hidden",!isExaminer());$("candidateLayout").classList.toggle("hidden",isExaminer());$("candidateFinishBar").classList.toggle("hidden",isExaminer());$("resultView").classList.add("hidden");show("examView");subscribe();renderExam();}
  $("copyExamCode").onclick=async()=>{
    if(!exam?.code)return;
    try{
      if(navigator.clipboard && window.isSecureContext){await navigator.clipboard.writeText(exam.code);}
      else{const temp=document.createElement("textarea");temp.value=exam.code;temp.style.position="fixed";temp.style.opacity="0";document.body.appendChild(temp);temp.select();const copied=document.execCommand("copy");temp.remove();if(!copied)throw new Error("copy failed");}
      toast("Код іспиту скопійовано: "+exam.code);
    }catch(error){toast("Не вдалося скопіювати. Код: "+exam.code);}
  };
  function returnToMainMenu(){
    if(!confirm("Повернутися до головного меню? Поточний іспит залишиться активним, і до нього можна буде приєднатися за кодом."))return;
    if(channel&&supabase){supabase.removeChannel(channel);channel=null;}
    exam=null;user=null;selectedTask=null;setTop();show("homeView");
  }
  $("leaveExam").onclick=returnToMainMenu;
  $("examinerBackHome").onclick=returnToMainMenu;
  $("candidateBackHome").onclick=returnToMainMenu;
  $("announcementText").oninput=()=>{$("textCounter").textContent=$("announcementText").value.length+" / 200";};
  $("announcementForm").onsubmit=async e=>{
    e.preventDefault();if(exam.status!=="active"){toast("Іспит уже завершено.");return;}
    if(exam.tasks.length >= Number(exam.settings.target)){toast("Досягнуто встановлену кількість завдань.");return;}
    const task={id:crypto.randomUUID?crypto.randomUUID():String(Date.now()),author:$("authorName").value.trim(),authorId:$("authorId").value.trim(),text:$("announcementText").value.trim(),originalText:$("announcementText").value.trim(),type:$("announcementType").value,urgent:$("urgent").value==="Так",phone:$("phone").value.trim()||"—",location:$("location").value.trim()||"—",reward:$("reward").value.trim()||"—",points:Number($("taskPoints").value),createdAt:now(),decision:null,reason:"",graded:null,gradedAt:null};
    if(!task.text){toast("Введіть текст оголошення.");return;}
    exam.tasks.push(task);await saveExam();$("announcementText").value="";$("textCounter").textContent="0 / 200";renderExam();toast("Оголошення надіслано екзаменованому.");
  };
  $("saveSettings").onclick=async()=>{const target=Math.max(1,Math.min(100,Number($("targetTasks").value)||1));const passing=Math.max(0,Number($("passingScore").value)||0);if(target<exam.tasks.length){toast("Кількість завдань не може бути меншою за вже надіслані.");return;}exam.settings={target,passing};await saveExam();renderExam();toast("Параметри іспиту збережено.");};
  function renderExam(options={}){
    if(!exam)return;
    $("examSub").textContent=isExaminer()?(exam.candidate?`${exam.candidate.first} ${exam.candidate.last} • #${exam.candidate.id}`:"Очікування підключення екзаменованого"):`Екзаменатор: ${exam.examiner.first} ${exam.examiner.last} • #${exam.examiner.id}`;
    $("examinerTasks").innerHTML=exam.tasks.map(t=>`<div class="task-card"><div class="task-top"><span>${esc(t.author)} <span style="color:#788">#${esc(t.authorId)}</span></span><span>${fmt(t.createdAt)}</span></div><div class="task-body">${esc(t.text)}</div><div class="tag-row"><span class="tag">${esc(t.type)}</span>${t.urgent?'<span class="tag urgent">Терміново</span>':''}<span class="tag ${t.graded!==null?'good':t.decision?'wait':''}">${t.graded===null?(t.decision?"Очікує оцінки":"Очікує модерації"):(t.graded?"Оцінено правильно":"Оцінено неправильно")}</span></div></div>`).join("")||'<p class="muted">Поки що немає надісланих оголошень.</p>';
    $("taskCount").textContent=`${exam.tasks.length} / ${exam.settings.target} завдань`;
    $("targetTasks").value=exam.settings.target;$("passingScore").value=exam.settings.passing;
    const graded=exam.tasks.filter(t=>t.graded!==null),score=exam.tasks.filter(t=>t.graded===true).reduce((s,t)=>s+t.points,0);
    $("examinerStats").innerHTML=[[exam.tasks.length,"Надіслано"],[exam.tasks.filter(t=>t.decision).length,"Опрацьовано"],[score,"Бали"]].map(x=>`<div class="stat"><b>${x[0]}</b><span>${x[1]}</span></div>`).join("");
    $("gradingList").innerHTML=exam.tasks.filter(t=>t.decision).map(t=>`<div class="grading-item"><p><b>Початкове повідомлення:</b><br>${esc(t.originalText??t.text)}</p>${t.text!==(t.originalText??t.text)?`<p><b>Відредаговане повідомлення:</b><br>${esc(t.text)}</p>`:"<p class=\"muted\">Повідомлення не редагувалося.</p>"}<p><b>Рішення:</b> ${statusLabel(t)} ${t.reason?`<br><b>Причина:</b> ${esc(t.reason)}`:""}</p>${t.graded===null?`<div class="grade-actions"><button data-grade="${t.id}" data-value="true">✓ Правильно (+${t.points})</button><button data-grade="${t.id}" data-value="false">✕ Неправильно</button></div>`:`<span class="tag ${t.graded?'good':'urgent'}">${t.graded?"Правильно":"Неправильно"} • ${t.graded?t.points:0} балів</span>`}</div>`).join("")||'<p class="muted">Результати модерації з’являться тут.</p>';
    document.querySelectorAll("[data-grade]").forEach(b=>b.onclick=async()=>{const t=exam.tasks.find(x=>x.id===b.dataset.grade);if(!t||t.graded!==null)return;t.graded=b.dataset.value==="true";t.gradedAt=now();await saveExam();renderExam();toast("Оцінку зафіксовано.");});
    const pending=exam.tasks.filter(t=>!t.decision).length;
    $("candidatePending").textContent=pending+" очікують";
    $("candidateTasks").innerHTML=exam.tasks.map(t=>`<div class="task-card ${selectedTask===t.id?'selected':''}" data-open="${t.id}"><div class="task-top"><span>${esc(t.author)} <span style="color:#788">#${esc(t.authorId)}</span></span><span>${fmt(t.createdAt)}</span></div><div class="task-body">${esc(t.text)}</div><div class="tag-row"><span class="tag">${esc(t.type)}</span>${t.urgent?'<span class="tag urgent">Терміново</span>':''}<span class="tag ${t.decision?'good':'wait'}">${statusLabel(t)}</span></div></div>`).join("")||'<p class="muted">Очікуйте на оголошення від екзаменатора.</p>';
    document.querySelectorAll("[data-open]").forEach(el=>el.onclick=()=>{selectedTask=el.dataset.open;renderDetail();document.querySelectorAll("[data-open]").forEach(x=>x.classList.toggle("selected",x.dataset.open===selectedTask));});
    const progress=exam.tasks.filter(t=>t.decision).length;
    $("candidateProgress").textContent=`Опрацьовано ${progress} із ${exam.tasks.length} • Набрано ${score} балів`;
    if(selectedTask&&!options.preserveEditor)renderDetail();
    if(exam.status==="finished")renderResults();
  }
  function renderDetail(){
    const t=exam.tasks.find(x=>x.id===selectedTask);if(!t)return;
    $("emptyDetail").classList.add("hidden");$("candidateDetail").classList.remove("hidden");
    $("candidateDetail").innerHTML=`<div class="eyebrow">МОДЕРАЦІЯ ОГОЛОШЕННЯ</div><h3>${esc(t.author)} <span style="color:#899">#${esc(t.authorId)}</span></h3><div class="detail-meta">${fmt(t.createdAt)} · ${esc(t.type)} ${t.urgent?'· <span style="color:#ff686d">Терміново</span>':''}</div><div class="candidate-edit-box"><label>Текст оголошення<textarea id="candidateEditText" rows="7" maxlength="200" ${t.decision?"disabled":""}>${esc(t.text)}</textarea></label>${!t.decision?'<div class="candidate-edit-actions"><button class="reset-text-btn" id="resetEditedText" type="button">↶ Скинути до початкового</button></div>':""}</div><div class="detail-fields"><div class="detail-field"><span>Номер телефону</span><b>${esc(t.phone)}</b></div><div class="detail-field"><span>Місцезнаходження</span><b>${esc(t.location)}</b></div><div class="detail-field"><span>Винагорода</span><b>${esc(t.reward)}</b></div></div>${t.decision?`<div class="tag ${t.decision==='approve'?'good':'urgent'}">${statusLabel(t)}</div><p class="muted">${t.reason?'Причина: '+esc(t.reason):'Результат передано екзаменатору.'}</p>`:`<div class="moderation-actions"><button class="reject-btn" id="rejectTask">Відхилити</button><button class="approve-btn" id="approveTask">Схвалити</button></div><div id="reasonBox" class="reason-box hidden"><label class="muted">Причина відхилення<textarea id="rejectReason" rows="3" placeholder="Вкажіть причину..."></textarea></label><button class="danger-btn" id="confirmReject">Підтвердити відхилення</button></div>`}`;
    if(!t.decision){
      const approveButton=$("approveTask");
      const updateApproveCooldown=()=>{
        const remaining=Math.max(0,2000-(Date.now()-lastEditAt));
        approveButton.disabled=remaining>0;
        approveButton.textContent=remaining>0?"Зачекайте "+Math.ceil(remaining/1000)+" с…":"Схвалити";
        if(approveCooldownTimer){clearInterval(approveCooldownTimer);approveCooldownTimer=null;}
        if(remaining>0)approveCooldownTimer=setInterval(updateApproveCooldown,150);
      };
      $("candidateEditText").oninput=()=>{
        t.text=$("candidateEditText").value;t.editedAt=now();lastEditAt=Date.now();updateApproveCooldown();
        if(editSaveTimer)clearTimeout(editSaveTimer);
        editSaveTimer=setTimeout(async()=>{
          editSaveTimer=null;
          if(await saveExam())toast("Зміни автоматично збережено.");
        },1000);
      };
      $("candidateEditText").onblur=async()=>{
        if(editSaveTimer){clearTimeout(editSaveTimer);editSaveTimer=null;}
        if(await saveExam())toast("Зміни автоматично збережено.");
      };
      updateApproveCooldown();
      $("resetEditedText").onclick=async()=>{
        if(editSaveTimer){clearTimeout(editSaveTimer);editSaveTimer=null;}
        const original=t.originalText??t.text;
        if(t.text===original){$("candidateEditText").value=original;toast("Текст уже початковий.");return;}
        t.text=original;t.editedAt=now();$("candidateEditText").value=original;
        if(await saveExam()){renderExam();toast("Початковий текст відновлено.");}
      };
      $("approveTask").onclick=()=>decide(t,"approve","");
      $("rejectTask").onclick=()=>{$("reasonBox").classList.remove("hidden");};
      $("confirmReject").onclick=()=>{
        const reason=$("rejectReason").value.trim();
        if(!reason){toast("Вкажіть причину відхилення.");return;}
        decide(t,"reject",reason);
      };
    }
  }
  async function decide(t,decision,reason){
    if(editSaveTimer){clearTimeout(editSaveTimer);editSaveTimer=null;}
    // Спочатку обов'язково фіксуємо останній текст. Рішення не надсилається, якщо цей запис не вдався.
    if(!await saveExam())return;
    const previous={decision:t.decision,reason:t.reason,decidedAt:t.decidedAt};
    t.decision=decision;t.reason=reason;t.decidedAt=now();
    if(!await saveExam()){
      t.decision=previous.decision;t.reason=previous.reason;t.decidedAt=previous.decidedAt;
      return;
    }
    if(approveCooldownTimer){clearInterval(approveCooldownTimer);approveCooldownTimer=null;}
    renderExam();toast("Результат модерації передано екзаменатору.");
  }
  $("finishExam").onclick=async()=>{
    const undecided=exam.tasks.filter(t=>!t.decision);
    if(undecided.length&&!confirm(`Залишилося ${undecided.length} непромодерованих оголошень. Завершити іспит?`))return;
    if(exam.tasks.some(t=>t.decision&&t.graded===null)&&!confirm("Є відповіді, які екзаменатор ще не оцінив. Завершити іспит без цих оцінок?"))return;
    exam.status="finished";exam.finishedAt=now();await saveExam();renderResults();toast("Іспит завершено.");
  };
  function renderResults(){
    const score=exam.tasks.filter(t=>t.graded===true).reduce((s,t)=>s+t.points,0),max=exam.tasks.reduce((s,t)=>s+t.points,0),correct=exam.tasks.filter(t=>t.graded===true).length,wrong=exam.tasks.filter(t=>t.graded===false).length,pass=score>=exam.settings.passing;
    $("resultView").classList.remove("hidden");$("candidateFinishBar").classList.add("hidden");$("candidateLayout").classList.add("hidden");
    $("resultView").innerHTML=`<div class="result-heading"><div><div class="eyebrow">ПІДСУМКОВИЙ ПРОТОКОЛ</div><h3>Іспит ${exam.status==="finished"?"завершено":"триває"}</h3><p class="muted">Екзаменатор: ${esc(exam.examiner.first)} ${esc(exam.examiner.last)} • #${esc(exam.examiner.id)}<br>Екзаменований: ${exam.candidate?esc(exam.candidate.first)+" "+esc(exam.candidate.last)+" • #"+esc(exam.candidate.id):"Не приєднався"}</p></div><div class="result-total"><b>${score} / ${max}</b><span>балів</span></div></div><div class="result-summary"><div class="stat"><b>${correct}</b><span>Правильно</span></div><div class="stat"><b>${wrong}</b><span>Неправильно</span></div><div class="stat"><b>${exam.tasks.length}</b><span>Завдань</span></div><div class="stat"><b>${exam.settings.passing}</b><span>Мінімум балів</span></div></div><div class="result-verdict tag ${pass?'good':'urgent'}">${pass?"УМОВУ ЗА БАЛАМИ ВИКОНАНО":"МІНІМУМ БАЛІВ НЕ НАБРАНО"}</div><div class="result-list">${exam.tasks.map((t,i)=>{const original=t.originalText??t.text;const edited=t.text??original;return `<article class="result-row"><div class="result-row-head"><strong>#${i+1} ${esc(t.author)} • ${esc(t.authorId)}</strong><span class="tag ${t.graded===true?'good':t.graded===false?'urgent':'wait'}">${t.graded===null?"Не оцінено":t.graded?"ПРАВИЛЬНО":"НЕПРАВИЛЬНО"}</span></div><div class="result-message"><span>Початкове повідомлення</span><p>${esc(original)}</p></div>${t.decision==="reject"?`<div class="result-decision rejected">✕ ДІЮ ВІДХИЛЕНО${t.reason?`<span>Причина: ${esc(t.reason)}</span>`:""}</div>`:`<div class="result-message ${edited!==original?'edited':''}"><span>${edited!==original?"Відредаговане повідомлення":t.decision==="approve"?"Після модерації (без змін)":"Поточний текст (ще не промодеровано)"}</span><p>${esc(edited)}</p></div>`}<div class="result-row-foot"><span>${t.decision==="reject"?"":`Дія: <b>${t.decision==="approve"?"Схвалено":"Не виконано"}</b>`}</span><b>${t.graded===true?t.points:0} / ${t.points} балів</b></div></article>`;}).join("")||'<p class="muted">Завдань не було.</p>'}</div>`;
  }
  setTop();
  if(!localMode){$("connectionState").textContent="● Підключення до Supabase";} 
})();