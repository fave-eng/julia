import { createClient } from 'npm:@supabase/supabase-js@2.89.0';
const headers = {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info, x-notify-secret','Access-Control-Allow-Methods':'POST, OPTIONS'};
const json = (body: unknown, status=200) => Response.json(body,{status,headers});
const env = (name: string) => Deno.env.get(name) || '';
function validUrl(value: unknown) { try { const u = new URL(String(value)); return u.protocol === 'https:' ? u.toString() : null; } catch { return null; } }
Deno.serve(async req => {
  if(req.method==='OPTIONS') return new Response('ok',{headers});
  if(req.method!=='POST') return json({ok:false,error:'Method not allowed'},405);
  try {
    const body = await req.json();
    if(body?.studentId !== 'yulia') return json({ok:false,error:'Invalid student'},400);
    const admin = createClient(env('SUPABASE_URL'),env('SUPABASE_SERVICE_ROLE_KEY'),{auth:{persistSession:false,autoRefreshToken:false}});
    const report = body.kind === 'homework_submit_report';
    const manual = body.materialType === 'lesson_bundle';
    if(report) {
      const jwt = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i,'');
      if(!jwt) return json({ok:false,error:'Sign in required'},401);
      const {data:{user},error} = await admin.auth.getUser(jwt);
      if(error || user?.app_metadata?.student_id !== 'yulia') return json({ok:false,error:'Not authorized'},403);
    } else if(manual) {
      const secret = env('YULIA_NOTIFY_WEBHOOK_SECRET');
      if(!secret || req.headers.get('x-notify-secret') !== secret) return json({ok:false,error:'Not authorized'},401);
    } else return json({ok:false,error:'Invalid notification type'},400);
    const id=String(report?body.lessonId:body.materialId);
    const version=report?1:Number(body.notificationVersion);
    if(!/^lesson-\d+$/.test(id)||!Number.isSafeInteger(version)||version<1) return json({ok:false,error:'Invalid lesson'},400);
    let text='', keyboard: Array<Array<{text:string,url:string}>>=[];
    if(report) {
      const {data:row,error}=await admin.from('yulia_homework_progress').select('lesson_title,status,score_correct,score_total,score_percent,submitted_at').eq('student_id','yulia').eq('lesson_id',id).maybeSingle();
      if(error) throw error;
      if(!row || row.status!=='submitted') return json({ok:false,error:'Homework has not been saved as submitted'},409);
      const total=Number(row.score_total||0),correct=Number(row.score_correct||0);
      text=['✅ Homework completed','Student: Yulia (Юлия)',`Homework: ${String(row.lesson_title||id).slice(0,500)}`,`Result: ${correct}/${total} (${Number(row.score_percent||0)}%)`,`Incorrect answers: ${Math.max(0,total-correct)}`].join('\n');
      const base=validUrl(env('YULIA_SITE_BASE_URL'));
      if(base) {const target=new URL(`lesson.html?id=${encodeURIComponent(id)}`,base.replace(/\/+$/,'')+'/'); keyboard=[[{text:'Open homework',url:target.toString()}]];target.hash='lesson-result';keyboard.push([{text:'View results',url:target.toString()}]);}
    } else {
      text=['📘 New homework','Student: Yulia (Юлия)',String(body.homework?.topic||body.homework?.title||id).slice(0,500)].join('\n');
      for(const [label,url] of [['Open homework',body.homework?.url],['Vocabulary',body.vocabulary?.url]]) {const u=validUrl(url); if(u) keyboard.push([{text:label,url:u}]);}
      if(Array.isArray(body.grammar)) for(const topic of body.grammar.slice(0,8)){const u=validUrl(topic?.url);if(u) keyboard.push([{text:String(topic.title||'Grammar').slice(0,60),url:u}]);}
    }
    const token=env('YULIA_TELEGRAM_BOT_TOKEN'); if(!token) return json({ok:false,error:'Telegram bot token is not configured'},503);
    const {data:recipient,error:recipientError}=await admin.from('yulia_telegram_recipient').select('chat_id,message_thread_id,enabled').eq('student_id','yulia').maybeSingle();
    if(recipientError) throw recipientError;
    if(!recipient?.enabled || !Number.isSafeInteger(Number(recipient.chat_id)) || !Number.isSafeInteger(Number(recipient.message_thread_id))) return json({ok:false,error:'Telegram recipient or topic is not configured'},503);
    const identity={material_type:report?'homework_report':'lesson_bundle',material_id:id,notification_version:version};
    const table=admin.from('yulia_telegram_publications');
    const {error:claimError}=await table.insert({...identity,status:'pending'});
    if(claimError){
      if(claimError.code!=='23505') throw claimError;
      const {data:existing,error}=await table.select('status,telegram_message_id').match(identity).single();if(error)throw error;
      if(existing.status==='sent')return json({ok:true,skipped:true,reason:'already_sent',telegramMessageId:existing.telegram_message_id});
      if(existing.status==='pending')return json({ok:false,error:'Report delivery is pending or uncertain; teacher must check before retrying'},409);
      const {data:claimed,error:retryError}=await table.update({status:'pending',error_message:null}).match(identity).eq('status','failed').select('status');if(retryError)throw retryError;if(!claimed?.length)return json({ok:false,error:'Another report is in progress'},409);
    }
    // Network ambiguity leaves the row pending so a retry cannot silently duplicate a message.
    const response=await fetch(`https://api.telegram.org/bot${token}/sendMessage`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({chat_id:Number(recipient.chat_id),message_thread_id:Number(recipient.message_thread_id),text, ...(keyboard.length?{reply_markup:{inline_keyboard:keyboard}}:{})})});
    const result=await response.json();
    if(!response.ok || !result.ok){const error=String(result.description||`Telegram HTTP ${response.status}`).slice(0,500);await table.update({status:'failed',error_message:error}).match(identity);return json({ok:false,error},502);}
    const {error:saveError}=await table.update({status:'sent',telegram_message_id:result.result.message_id}).match(identity);
    if(saveError)return json({ok:false,error:'Telegram accepted message; publication log must be reconciled manually'},500);
    return json({ok:true,sent:true,telegramMessageId:result.result.message_id,threadId:recipient.message_thread_id});
  } catch(error) { console.error('notify-yulia failed',error);return json({ok:false,error:'Server error; check Edge Function logs'},500); }
});
