(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const cfg = window.APP_CONFIG || {};
  const studentId = 'yulia';
  const expectedChat = '-1005836003253', expectedThread = '3';
  const table = 'yulia_homework_progress';
  const names = [table, 'yulia_vocabulary_progress', 'yulia_vocabulary_topic_progress', 'yulia_grammar_progress'];
  let client, session, busy=false;
  function log(s) { $('log').textContent += '\n'+String(s); }
  function check(name, status, detail) {
    const row=document.createElement('div');row.className='check '+status;
    const ico=document.createElement('div');ico.className='ico';ico.textContent=status==='ok'?'✓':'!';
    const content=document.createElement('div');const title=document.createElement('div');title.className='name';title.textContent=name;
    const desc=document.createElement('div');desc.className='detail';desc.textContent=detail;
    content.append(title,desc);row.append(ico,content);$('checks').append(row);log(`${status.toUpperCase()} ${name}: ${detail}`);
  }
  function summary(status,text){$('main-summary').className='summary '+status;$('main-summary').textContent=text;}
  function kv(el,k,v){const row=document.createElement('div');row.className='kv';const a=document.createElement('span'),b=document.createElement('strong');a.textContent=k;b.textContent=String(v);row.append(a,b);el.append(row);}
  kv($('config-info'),'Student ID',cfg.student?.id||'нет');kv($('config-info'),'Supabase URL',cfg.supabase?.url||'не задан');kv($('config-info'),'Публичный ключ',cfg.supabase?.anonKey?'есть':'нет');kv($('config-info'),'Ожидаемый чат',expectedChat);kv($('config-info'),'Ожидаемая тема',expectedThread);
  async function connect(){
    if(cfg.student?.id!==studentId || cfg.supabase?.tables?.homework!==table)throw Error('Некорректная конфигурация Юлии');
    if(!cfg.supabase?.url||!cfg.supabase?.anonKey)throw Error('Настройте URL и публичный ключ в config.js');
    if(!window.supabase?.createClient)throw Error('Не загрузился Supabase SDK');
    client ||= window.supabase.createClient(cfg.supabase.url,cfg.supabase.anonKey,{auth:{storageKey:'english_space_yulia_auth',persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});
    const {data,error}=await client.auth.getSession();if(error)throw error;
    session=data.session;if(session?.user?.app_metadata?.student_id!==studentId)throw Error('Войдите в облачную учётную запись Юлии на главной странице');
    const user=await client.auth.getUser();if(user.error||user.data.user?.app_metadata?.student_id!==studentId)throw Error('Сервер не подтвердил права учётной записи Юлии');
  }
  async function invoke(kind,extra={}){
    const r=await fetch(cfg.supabase.url.replace(/\/+$/,'')+'/functions/v1/notify-yulia',{method:'POST',headers:{'content-type':'application/json',apikey:cfg.supabase.anonKey,authorization:`Bearer ${session.access_token}`},body:JSON.stringify({kind,studentId,...extra})});
    const data=await r.json().catch(()=>null);if(!r.ok||!data?.ok)throw Error(data?.error||`Edge Function HTTP ${r.status}`);return data;
  }
  async function health(){
    await connect();check('Авторизация','ok','Учётная запись Юлии подтверждена сервером');
    for(const name of names){const {error}=await client.from(name).select('student_id').eq('student_id',studentId).limit(1);if(error)throw Error(`${name}: ${error.message}`);check(name,'ok','Запрос чтения выполнен');}
    const h=await invoke('diagnostic_health');check('Edge Function','ok','notify-yulia отвечает');
    $('telegram-info').replaceChildren();kv($('telegram-info'),'Чат',h.recipient?.chat_id??'не задан');kv($('telegram-info'),'Тема',h.recipient?.message_thread_id??'не задана');kv($('telegram-info'),'Активен',h.recipient?.enabled?'да':'нет');
    const match=h.recipient?.enabled && String(h.recipient.chat_id)===expectedChat && String(h.recipient.message_thread_id)===expectedThread;
    check('Получатель',match?'ok':'warn',match?'Совпадает с заданной ссылкой (ID темы ещё требует подтверждения)':'Не совпадает с ожидаемым адресом или отключён');
    check('Telegram bot / chat',h.botOk&&h.chatOk?'ok':'warn',h.detail);
    return !!(match&&h.botOk&&h.chatOk);
  }
  async function dbTest(send){
    await connect();
    if(send){const h=await invoke('diagnostic_health');if(!h.botOk||!h.chatOk||!h.recipient?.enabled||String(h.recipient.chat_id)!==expectedChat||String(h.recipient.message_thread_id)!==expectedThread)throw Error('Проверьте получателя и доступ бота перед отправкой');}
    const id='telegram-report-test-'+crypto.randomUUID();const now=new Date().toISOString();let created=false;
    try{
      const row={student_id:studentId,lesson_id:id,student_name:'Yulia',lesson_title:'TEST: Telegram homework report',status:'checked',answers:{diagnostic:true},score_correct:4,score_total:5,score_percent:80,checked_at:now};
      const insert=await client.from(table).insert(row);if(insert.error)throw insert.error;created=true;check('Запись checked','ok',id);
      const read=await client.from(table).select('status,score_percent').eq('student_id',studentId).eq('lesson_id',id).single();if(read.error||read.data?.status!=='checked'||read.data?.score_percent!==80)throw Error('Тестовая запись не подтверждена');check('Чтение результата','ok','4/5 — 80%');
      const update=await client.from(table).update({status:'submitted',submitted_at:now}).eq('student_id',studentId).eq('lesson_id',id).select('status').single();if(update.error||update.data?.status!=='submitted')throw Error('Не удалось подтвердить submitted');check('Статус submitted','ok','Сохранён в Supabase');
      if(send){const result=await invoke('homework_submit_report',{lessonId:id});if(!result.sent||!result.telegramMessageId)throw Error('Нет подтверждения нового сообщения от Telegram');check('Telegram','ok',`Сообщение принято, message_id=${result.telegramMessageId}; тема ${result.threadId}`);}
    }finally{
      if(created){await invoke('diagnostic_cleanup',{lessonId:id});const r=await client.from(table).select('lesson_id').eq('student_id',studentId).eq('lesson_id',id).maybeSingle();if(r.error||r.data)throw Error(`Удаление не подтверждено: ${id}`);check('Удаление тестовой записи','ok','Настоящие ДЗ не затронуты');}
    }
  }
  function lock(on){busy=on;for(const id of ['run-all','test-db-write','send-test'])if($(id))$(id).disabled=on||(id==='send-test'&&!$('confirm-send').checked);}
  async function run(fn){if(busy)return;lock(true);$('checks').replaceChildren();$('log').textContent=new Date().toISOString();summary('','Выполняется проверка…');try{const ok=await fn();summary(ok===false?'warn':'ok',ok===false?'Проверка завершена с предупреждениями.':'Проверка завершена. См. результаты выше.');}catch(e){check('Ошибка','bad',e?.message||String(e));summary('bad','Проверка не завершена. См. журнал.');}finally{lock(false);}}
  $('run-all').addEventListener('click',()=>run(health));
  $('test-db-write')?.addEventListener('click',()=>run(()=>dbTest(false)));
  $('confirm-send')?.addEventListener('change',()=>lock(busy));
  $('send-test')?.addEventListener('click',()=>{if($('confirm-send').checked)run(()=>dbTest(true));});
  $('copy-report').addEventListener('click',async()=>{try{await navigator.clipboard.writeText($('log').textContent);$('copy-report').textContent='Скопировано';}catch{summary('warn','Скопируйте текст журнала вручную.');}});
})();
