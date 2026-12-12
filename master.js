import { checkedFen, chessAt as makeChess, playUci as play, uci as uciOf } from './board-tools.js?v=23';

const labels = {veresov:'Veresov e 1.d4 2.Cc3',alekhine:'Difesa Alekhine',chigorin:'Difesa Chigorin'};
const modes = {study:'Esplora',memory:'Memoria',surprise:'Risposte impreviste',candidate:'Mosse candidate',review:'Ripasso',updates:'Novità'};
const statuses = {green:'Confermata',yellow:'Da approfondire',red:'Da rivedere'};
const day = 86400000;
const entry = {veresov:['d2d4'],alekhine:['e2e4'],chigorin:['d2d4','d7d5']};
const italian = san => san.replace(/[KQRBN]/g, piece => ({K:'R',Q:'D',R:'T',B:'A',N:'C'})[piece]);
function key(chess) {
  const fields = chess.fen().split(' ').slice(0,4);
  if (fields[3] !== '-' && !chess.moves({verbose:true}).some(move=>move.flags.includes('e'))) fields[3]='-';
  return fields.join(' ');
}
const pick = choices => choices[Math.floor(Math.random()*choices.length)];

export function readPgn(raw) {
  const tokens = raw.replace(/^\uFEFF/,'').matchAll(/\[[A-Za-z0-9_]+\s+"(?:\\.|[^"\\])*"\s*\]|\{[^}]*\}|;[^\r\n]*|^%[^\r\n]*|\d+\.(?:\.\.)?|[()]|\$\d+|[^\s()[\]{};]+|[^\s]/gm);
  const chapters = [];
  let tags = {}, game, graph, stack, last, moves, result, root, introduction;
  function finish() {
    if (!game) return;
    if (!moves&&!tags.FEN) {game=null;tags={};return;}
    if (stack.length) throw Error('Parentesi di variante non chiusa.');
    chapters.push({title:tags.Event || 'PGN importato', root, graph, result, introduction});
    game = null; moves = 0; tags = {};
  }
  for (const [token] of tokens) {
    if (token.startsWith('[')) {
      if (game) finish();
      const tag = token.match(/^\[(\w+)\s+"(.*)"\s*\]$/);
      if (!tag) throw Error('Intestazione PGN non valida.');
      tags[tag[1]] = tag[2].replace(/\\(["\\])/g,'$1');
      continue;
    }
    if (!game) {
      game = makeChess(tags.FEN ? checkedFen(tags.FEN) : undefined);
      root = game.fen(); graph = {}; introduction=[]; stack = []; last = null; moves = 0; result = tags.Result || '*';
    }
    if (token[0] === '{' || token[0] === ';') {
      const note={source:'PGN importato',text:token[0]==='{'?token.slice(1,-1):token.slice(1),nags:[]};
      if (last) last.edge.notes.push(note);
      else if(!moves) introduction.push(note);
      continue;
    }
    if (token[0] === '$') {
      if (last) last.edge.notes.push({source:'PGN importato',text:'',nags:[Number(token.slice(1))]});
      continue;
    }
    if (token.startsWith('%') || /^\d+\.(?:\.\.)?$/.test(token)) continue;
    if (token === '(') {
      if (!last) throw Error('Variante senza mossa precedente.');
      stack.push([game.fen(),last]); game = makeChess(last.before); last = null; continue;
    }
    if (token === ')') {
      if (!stack.length || !last) throw Error('Variante PGN non valida.');
      const [fen, previous] = stack.pop();
      game = makeChess(fen); last = previous; continue;
    }
    if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(token)) {
      result = token; finish(); continue;
    }
    const before = game.fen(), from = key(game);
    const move = game.move(token.replace(/^0-0(-0)?/, value=>value.replaceAll('0','O')));
    if (!move) throw Error('Mossa PGN non valida: '+token+' ('+before+').');
    const edges = graph[from] ||= {};
    last = {before,edge:edges[uciOf(move)] ||= {to:key(game),san:move.san,notes:[],sources:['PGN importato']}};
    moves++;
  }
  finish();
  if (!chapters.length) throw Error('Il file non contiene mosse.');
  return chapters;
}

function personalLines(start,text) {
  return text.split(/\r?\n/).map(line=>line.trim()).filter(Boolean).map(line=>{
    const game=makeChess(start);
    const sequence=line.replace(/\d+\.(?:\.\.)?/g,' ').trim().split(/\s+/);
    return sequence.map(text=>{
      const move=game.move(text,{sloppy:true});
      if(!move)throw Error('Mossa non valida nella variante: '+text);
      return move;
    });
  });
}

export function personalPgn({fen,title,comment,lines}) {
  const cleanTitle=title.trim();
  if(!cleanTitle)throw Error('Indica un titolo.');
  const start=checkedFen(fen);
  const variants=personalLines(start,lines).map(line=>{
    const moves=line.map(move=>move.san);
    const full=start.split(' ')[5];
    const offset=start.split(' ')[1]==='b'?1:0;
    return moves.map((san,i)=>{
      const ply=i+offset, number=Number(full)+Math.floor(ply/2);
      return (ply%2===0?number+'. ':i===0?number+'... ':'')+san;
    });
  });
  const tag=cleanTitle.replaceAll('\\','\\\\').replaceAll('"','\\"');
  const lead='[Event "'+tag+'"]\n[SetUp "1"]\n[FEN "'+start+'"]\n[Result "*"]\n\n';
  const remarks=comment?'{ '+comment.replace(/[{}]/g,mark=>mark==='{'?'(':')')+' } ':'';
  const main=variants.shift();
  return lead+remarks+(main?[main[0],...variants.map(line=>'('+line.join(' ')+')'),...main.slice(1)].join(' ')+' ':'')+'*';
}

export function createMaster(ui) {
  let data, pending, failure, group='veresov', mode='study', imported=[], chapter=null, owner;
  let game=makeChess(), route=[], redo=[], selected=null, focused=60, notice='', anchor=null, lastNote=null, practice=null;
  let treeRoot=null;
  const {esc,select,board,render,save,engine,state,account} = ui;
  const player = () => group==='veresov'?'w':'b';
  const book = () => data[group];
  const graph = () => chapter?.graph || book().graph;
  const current = () => key(game);
  const next = () => Object.entries(graph()[current()] || {});
  const assessment = () => chapter ? null : book().anchors.find(item=>item.key===current());
  function go(moves=[], fen) {
    game=makeChess(fen); route=[]; redo=[]; selected=null; notice=''; lastNote=null;
    for (const uci of moves) step(uci);
    treeRoot=current();
  }
  function step(uci, clear=true) {
    const edge=Object.hasOwn(graph()[current()]||{},uci)?graph()[current()][uci]:null;
    const move=play(game,uci);
    if (!move) return false;
    route.push({uci,san:move.san});
    lastNote=edge;
    if(clear) redo=[];
    selected=null;
    return true;
  }
  function back() {
    if (!route.length) return;
    redo.push(route.pop().uci);
    game.undo(); selected=null; lastNote=null;
  }
  function restore() {
    const move=redo.pop() || next()[0]?.[0];
    if(move) step(move,false);
  }
  const personal = () => state().masterPersonal || [];
  function openPosition(fen) {
    const root=checkedFen(fen);
    loadChapter({title:'Posizione importata',root,graph:{},draft:true});
    notice='Posizione importata. Puoi archiviarla o giocarla sulla scacchiera.';
  }
  function personalChapter(item) {
    const pgn=personalPgn(item);
    const parsed=readPgn(pgn)[0];
    return {...parsed,title:item.title,pgn,item};
  }
  function personalEntries() {
    return personal().map(item=>({title:item.title,item}));
  }
  function library() {
    return [...(book().models||[]),...book().chapters,...personalEntries(),...imported];
  }
  function savePosition() {
    const previous=chapter?.origin.item;
    const editing=previous&&current()===key(makeChess(previous.fen));
    const draft=editing?previous:{fen:game.fen(),title:'',lines:'',comment:''};
    const owner=account();
    ui.form(draft, values=>{
      if(owner!==account())throw Error('Il profilo è cambiato. Riapri la posizione.');
      const item={...draft,...values,id:draft.id||ui.uid(),at:Date.now()};
      const nextChapter=personalChapter(item);
      const list=state().masterPersonal ||= [];
      const index=list.findIndex(row=>row.id===item.id);
      if(index<0)list.push(item);else list[index]=item;
      save();
      loadChapter(nextChapter);
      notice='Posizione personale salvata.';
    });
  }
  function personalFeedback(uci) {
    const matching=practice.lines.filter(line=>line[route.length]===uci);
    if(!matching.length) {notice='Mossa legale fuori dalle soluzioni salvate.';return;}
    step(uci);
    practice.lines=matching;
    const reply=matching[0][route.length];
    if(reply) {
      practice.lines=matching.filter(line=>line[route.length]===reply);
      step(reply);
    }
    practice.done=practice.lines.every(line=>line.length<=route.length);
    if(practice.done)record('good','personal|'+chapter.origin.item.id);
    notice=practice.done?'Esercizio completato.':'Esatto. Trova il seguito.';
  }
  const attemptList = () => state().masterAttempts || [];
  const cardID = fen => group+'|'+fen;
  function latest() {
    const cards=new Map();
    attemptList().forEach(attempt=>{
      if(!attempt.card?.startsWith(group+'|')) return;
      const old=cards.get(attempt.card);
      if(!old || attempt.at>old.at) cards.set(attempt.card,attempt);
    });
    return cards;
  }
  function due() {
    return [...latest().values()].filter(item=>item.due<=Date.now() && book().graph[item.card.split('|')[1]])
      .sort((a,b)=>a.due-b.due);
  }
  function record(outcome, card=cardID(current())) {
    const old=(card.startsWith('personal|')?[...attemptList()].reverse().find(item=>item.card===card):latest().get(card));
    const streak=outcome==='good'?(old?.streak||0)+1:0;
    const intervals=[1,3,7,14,30,60];
    const id=globalThis.crypto?.randomUUID?.() || Date.now()+'-'+Math.random();
    const at=Date.now();
    const list=state().masterAttempts ||= [];
    list.push({id,card,outcome,streak,at,due:at+(streak?intervals[Math.min(streak-1,intervals.length-1)]*day:600000)});
    save();
  }
  function start(item=null) {
    chapter=null; anchor=item;
    if (mode==='study' || mode==='updates') { practice=null; go(item?.route || entry[group]); return; }
    practice={done:false,missed:false};
    if (mode==='review') {
      const queued=due()[0];
      if (!queued) {practice=null; go(entry[group]); notice='Nessuna posizione in scadenza.';return;}
      go(pathTo(queued.card.split('|')[1])); return;
    }
    const repertoireAnchors=book().anchors.filter(candidate=>candidate.key.split(' ')[1]===player()&&book().graph[candidate.key]&&Object.keys(book().graph[candidate.key]).length);
    if(mode==='candidate') {
      anchor=item?.candidates?item:pick(repertoireAnchors.filter(candidate=>candidate.candidates));
      go(anchor?.route||entry[group]); return;
    }
    go(item?.route||entry[group]);
    if (mode==='surprise' && game.turn()===player() && next().length) {
      step(next()[0][0]);
    }
    opponent();
  }
  function opponent() {
    if(game.turn()===player()) return;
    const choices=next().sort((a,b)=>a[1].sources.length-b[1].sources.length);
    if (choices.length) {
      const edge=mode==='surprise'?pick(choices.slice(0,Math.max(1,Math.ceil(choices.length/2)))):choices[0];
      step(edge[0]);
    }
    if (game.turn()!==player() || !next().length) practice.done=true;
  }
  function feedback(uci) {
    const edge=graph()[current()]?.[uci], checked=assessment();
    const candidate=checked?.candidates.find(row=>row.uci===uci);
    if (candidate?.loss>=65) {
      record('error');practice.missed=true;
      notice='Errore secondo la verifica locale ('+candidate.loss+' centipawn rispetto alla migliore trovata). Riprova.';
      return;
    }
    if (!edge && !(candidate && candidate.loss!==null && candidate.loss<=35)) {
      notice=candidate?'Mossa da approfondire. Cerca una continuazione più precisa.':'Mossa legale fuori dalle linee verificate. Prova un’altra candidata.';
      return;
    }
    const primary=checked?.original||next()[0]?.[0];
    record(practice.missed?'retry':'good');
    const verdict=uci===primary?'Scelta di repertorio.':edge?'Alternativa documentata.':'Alternativa verificata da Stockfish.';
    step(uci);
    if(mode==='candidate'||mode==='review'||!edge) practice.done=true;
    else opponent();
    if (!next().length) practice.done=true;
    practice.missed=false;
    notice=verdict+(practice.done?' Fine della sequenza.':'');
  }
  function tree(fen,depth,path=new Set()) {
    const edges=Object.entries(graph()[fen]||{});
    if(!depth||!edges.length||path.has(fen)) return '';
    const branches=new Set([...path,fen]);
    return '<ul>'+edges.map(([uci,edge])=>'<li><button type="button" class="btn small outline" data-master="tree" data-fen="'+esc(fen)+'" data-uci="'+uci+'">'+italian(edge.san)+'</button>'+tree(edge.to,depth-1,branches)+'</li>').join('')+'</ul>';
  }
  function pathTo(target) {
    if(current()===target) return route.map(move=>move.uci);
    const seen=new Set(), queue=[[chapter?key(makeChess(chapter.root)):key(makeChess()),[]]];
    for (const [fen, path] of queue) {
      if(fen===target) return path;
      if(seen.has(fen)) continue;
      seen.add(fen);
      Object.entries(graph()[fen]||{}).forEach(([uci, edge])=>queue.push([edge.to,[...path,uci]]));
    }
    return [];
  }
  const button = (label, action, attrs='') => '<button class="btn small outline" type="button" data-master="'+action+'" '+attrs+'>'+esc(label)+'</button>';
  function evaluation(item) {
    if(!item?.candidates) return '';
    return '<p class="footnote">'+esc(item.engine)+' · '+esc(item.date)+' · valutazione per il Bianco</p><ul>'+item.candidates.map(row=>{
      const score=row.cp===null?'Matto '+row.mate:(row.cp/100).toFixed(2);
      const prefix=(item.key.split(' ')[1]==='b'?'…':'')+italian(row.san);
      const variation=makeChess(item.key+' 0 1');
      const pv=row.pv.map(uci=>play(variation,uci)).filter(Boolean).map(move=>italian(move.san)).join(' ');
      return '<li><b>'+esc(prefix+' '+score)+'</b> · profondità '+row.depth+' · '+(row.archived?'archivio':'candidata del motore')+'<br><small>'+esc(pv)+'</small></li>';
    }).join('')+'</ul>';
  }
  let access='', pool='masters', explorerTimer, locked=false, waitUntil=0, loginMessage='', cancelLogin;
  const stats=new Map();
  const pools={masters:'Maestri','2000':'2000–2199','2200':'2200–2499',all:'Tutti · Lichess'};
  const enc64=bytes=>btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
  async function connectExplorer(){
    cancelLogin?.();
    const popup=window.open('about:blank','_blank','popup,width=560,height=680');
    if(!popup){loginMessage='Consenti le finestre a comparsa per accedere.';render();return;}
    const random=()=>enc64(crypto.getRandomValues(new Uint8Array(32)));
    const verifier=random(), state=random(), client_id='scacco-sprint-master';
    const redirect_uri=new URL('./lichess-return.html',location.href).href;
    let interval;
    function cleanup(){clearInterval(interval);window.removeEventListener('message',receive);cancelLogin=null;}
    async function receive(event){
      if(event.origin!==location.origin||event.source!==popup||event.data?.type!=='sprint-lichess'||event.data.state!==state)return;
      cleanup();
      try{
        const code=event.data.code;
        if(!code)throw Error();
        const r=await fetch('https://lichess.org/api/token',{method:'POST',body:new URLSearchParams({client_id,redirect_uri,code,code_verifier:verifier,grant_type:'authorization_code'})});
        const data=await r.json();
        if(!r.ok||!data.access_token)throw Error();
        access=data.access_token;loginMessage='';
      }catch{loginMessage='Accesso non completato. Riprova.';}
      ui.refresh();
    }
    cancelLogin=cleanup;
    window.addEventListener('message',receive);
    interval=setInterval(()=>{if(popup.closed)cleanup();},1500);
    try{
      const code_challenge=enc64(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))));
      popup.location.href='https://lichess.org/oauth?'+new URLSearchParams({response_type:'code',client_id,redirect_uri,state,code_challenge,code_challenge_method:'S256',scope:''});
    }catch{cleanup();popup.close();loginMessage='Accesso non disponibile. Apri il sito HTTPS.';render();}
  }
  function explorerPanel(fen){
    clearTimeout(explorerTimer);
    if(access)explorerTimer=setTimeout(readStats,550);
    return '<div style="text-align:left;margin-top:1rem;border-top:1px solid #89978b66;padding-top:12px"><strong>Statistiche di apertura</strong>'+
      '<div class="master-tools">'+button(access?'Scollega Lichess':'Collega Lichess','explorer-auth')+
      button('Copia FEN e apri 365Chess','go365')+'</div>'+
      (access?'<div style="display:flex;flex-wrap:wrap;gap:4px">'+Object.entries(pools).sort(([a],[b])=>['masters','2000','2200','all'].indexOf(a)-['masters','2000','2200','all'].indexOf(b)).map(([id,label])=>button((pool===id?'✓ ':'')+label,'pool','data-pool="'+id+'" aria-pressed="'+(pool===id)+'"')).join('')+
      '</div><div id="opening-stats" data-fen="'+esc(fen)+'" role="status">Ricerca…</div>':
      '<small>'+esc(loginMessage||'Collega Lichess per inviare le posizioni e vedere i risultati. Accesso valido fino alla ricarica della pagina.')+'</small>')+'</div>';
  }
  function drawStats(){
    const box=document.getElementById('opening-stats');
    if(!box||!access)return;
    const fen=box.dataset.fen,rows=stats.get(pool+'|'+fen);
    if(!rows)return;
    const pvs=cloudOn?archive.get(fen.split(' ').slice(0,4).join(' '))?.pvs:[];
    let html='';
    for(const row of rows){
      const u=row.uci;
      if(!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(u))continue;
      const m=play(makeChess(fen),u);
      const counts=[row.white,row.draws,row.black], n=counts.reduce((a,b)=>a+b,0);
      if(!m||!counts.every(Number.isSafeInteger)||!n)continue;
      const pv=pvs?.find(p=>p.moves?.split(' ')[0]===u);
      const score=Number.isInteger(pv?.mate)?'M'+(pv.mate>0?'+':'')+pv.mate:Number.isFinite(pv?.cp)?(pv.cp>0?'+':'')+(pv.cp/100).toFixed(2).replace('.',','):'–';
      html+='<tr><td>'+button(italian(m.san),'move','data-uci="'+u+'"')+'</td><td>'+n.toLocaleString('it-IT')+'</td>'+counts.map(v=>'<td>'+Math.round(100*v/n)+'%</td>').join('')+'<td>'+esc(score)+'</td></tr>';
    }
    box.innerHTML=html?'<div style="overflow:auto"><table style="width:100%;text-align:right;font-size:.87rem"><thead><tr><th>Mossa</th><th>Partite</th><th>1–0</th><th>½</th><th>0–1</th><th>SF</th></tr></thead><tbody>'+html+'</tbody></table></div><small>'+
      (pool==='masters'?'Partite magistrali. ':pool==='all'?'Tutte le fasce Lichess. ':'Fascia della media dei rating Lichess dei due giocatori. ')+
      (cloudOn?'SF per il Bianco · – se assente nelle varianti cloud.':'Attiva Lichess Cloud per la colonna SF.')+'</small>':'Nessuna continuazione in questo archivio.';
  }
  async function readStats(){
    const box=document.getElementById('opening-stats');
    if(!box||!access)return;
    const fen=box.dataset.fen, id=pool+'|'+fen, token=access;
    if(stats.has(id)){drawStats();return;}
    if(locked||Date.now()<waitUntil){
      if(waitUntil-Date.now()>2000)box.textContent='Limite Lichess. Riprovo tra un minuto.';
      explorerTimer=setTimeout(readStats,Math.max(500,waitUntil-Date.now()));return;
    }
    const query=new URLSearchParams({fen,moves:'12',topGames:'0',recentGames:'0'});
    if(pool!=='masters'&&pool!=='all')query.set('ratings',pool);
    locked=true;
    const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),10000);
    try{
      const response=await fetch('https://explorer.lichess.org/'+(pool==='masters'?'masters':'lichess')+'?'+query,{headers:{Authorization:'Bearer '+token},signal:controller.signal,redirect:'error'});
      if(access!==token)return;
      if(response.status===401||response.status===403){access='';loginMessage='Ricollega Lichess per consultare le statistiche.';ui.refresh();return;}
      if(response.status===429){waitUntil=Date.now()+60000;if(box.isConnected)explorerTimer=setTimeout(readStats,20);return;}
      if(!response.ok)throw Error();
      const result=await response.json();
      if(access!==token)return;
      if(!Array.isArray(result.moves))throw Error();
      if(stats.size>=150)stats.delete(stats.keys().next().value);
      stats.set(id,result.moves);drawStats();
    }catch{if(box.isConnected)box.innerHTML='Statistiche non disponibili. '+button('Riprova','pool','data-pool="'+pool+'"');}
    finally{clearTimeout(timeout);locked=false;waitUntil=Math.max(waitUntil,Date.now()+700);}
  }
  let cloudOn=false, timer, busy=false, resume=0;
  const archive=new Map();
  function cloudPanel(fen) {
    clearTimeout(timer);
    if(cloudOn) timer=setTimeout(readCloud,450);
    return '<div style="margin-top:12px;text-align:left;overflow-wrap:anywhere">'+
      button(cloudOn?'Disattiva Lichess Cloud':'Attiva Lichess Cloud','cloud','aria-pressed="'+cloudOn+'"')+
      (cloudOn?'<div id="master-cloud" role="status" data-fen="'+esc(fen)+'">Ricerca in corso…</div>':
        '<small style="display:block">Se attivo, invia la FEN a Lichess dopo ogni mossa.</small>')+'</div>';
  }
  function cloudLines(fen,data) {
    const lines=[];
    for(const pv of (data.pvs||[]).slice(0,3)) {
      if(typeof pv.moves!=='string') continue;
      const score=Number.isInteger(pv.mate)?'Matto '+(pv.mate>0?'+':'')+pv.mate:
        Number.isFinite(pv.cp)?(pv.cp>0?'+':'')+(pv.cp/100).toFixed(2).replace('.',','):null;
      if(!score) continue;
      const pos=makeChess(fen), moves=[];
      for(const u of pv.moves.trim().split(/\s+/).slice(0,10)) {
        const n=pos.fen().split(' ')[5], white=pos.turn()==='w';
        const m=play(pos,u);
        if(!m) break;
        moves.push((white?n+'. ':moves.length?'':n+'… ')+italian(m.san));
      }
      if(moves.length) lines.push('<div style="margin-top:6px"><b>'+esc(score)+'</b> · '+esc(moves.join(' '))+'</div>');
    }
    if(!lines.length) throw Error();
    return '<p><b>Lichess Cloud</b> · profondità '+(Number.isInteger(data.depth)?data.depth:'–')+' · valori per il Bianco</p>'+lines.join('');
  }
  async function readCloud() {
    const box=document.getElementById('master-cloud');
    if(!box||!cloudOn) return;
    const fen=box.dataset.fen, key=fen.split(' ').slice(0,4).join(' ');
    const local=' Usa «Analizza con Stockfish» per il calcolo locale.';
    if(archive.has(key)) {
      const hit=archive.get(key);
      box.innerHTML=hit?cloudLines(fen,hit):'Posizione assente dal cloud.'+local;
      return;
    }
    if(!navigator.onLine){box.textContent='Sei offline.'+local;return;}
    if(busy||Date.now()<resume) {
      if(resume-Date.now()>1500) box.textContent='Limite Lichess raggiunto. Nuovo tentativo automatico tra circa un minuto.'+local;
      timer=setTimeout(readCloud,Math.max(500,resume-Date.now()));return;
    }
    busy=true;
    const controller=new AbortController(), limit=setTimeout(()=>controller.abort(),9000);
    try {
      const r=await fetch('https://lichess.org/api/cloud-eval?fen='+encodeURIComponent(fen)+'&multiPv=3',
        {signal:controller.signal,referrerPolicy:'no-referrer'});
      if(r.status===429) {
        resume=Date.now()+Math.max(60,Number(r.headers.get('Retry-After'))||60)*1000;
        if(box.isConnected) timer=setTimeout(readCloud,10);
        return;
      }
      if(!r.ok&&r.status!==404) throw Error();
      const data=r.ok?await r.json():null;
      const html=data?cloudLines(fen,data):'Posizione assente dal cloud.'+local;
      if(archive.size>=200) archive.delete(archive.keys().next().value);
      archive.set(key,data);
      if(box.isConnected){box.innerHTML=html;drawStats();}
    } catch {
      if(box.isConnected) box.textContent='Cloud non disponibile.'+local;
    } finally {clearTimeout(limit);busy=false;resume=Math.max(resume,Date.now()+700);}
  }
  function show() {
    if (!data) {
      if(!pending&&!failure) {
        pending=fetch('./master-data.json').then(response=>{
          if (!response.ok) throw Error('Archivio Master non disponibile.');
          return response.json();
        }).then(dataset=>{data=dataset;start();}).catch(error=>{failure=error.message;})
          .finally(()=>{pending=null;ui.refresh();});
      }
      return '<h1>Master – Repertorio agonistico</h1><p role="status">'+esc(failure||'Caricamento repertorio…')+'</p>'+(failure?button('Riprova','load'):'');
    }
    if(owner!==account()) {
      if(owner!==undefined){imported=[];start();}
      owner=account();
    }
    const incoming=ui.incoming();
    if(incoming) {
      ui.consumed();
      try{openPosition(incoming);}catch(error){notice=error.message;}
    }
    const repo=book(), item=assessment(), playing=Boolean(practice&&!practice.done);
    const f=game.fen(), note=lastNote?.notes || (!route.length ? chapter?.introduction : null) || [];
    const transpositions=chapter?0:repo.transpositions[current()];
    const side=game.turn()==='w'?'Bianco':'Nero';
    const startingFen=chapter?.root || (route.length?null:f);
    const startPly=startingFen?2*(Number(startingFen.split(' ')[5])-1)+(startingFen.split(' ')[1]==='b'?1:0):0;
    const promotion=selected?.promotion;
    const markup=board(f,player()==='b',promotion?promotion.from:selected,route.at(-1)?.uci,focused)
      .replaceAll('data-action="square" data-square=','data-master="square" data-index=');
    const chapters=library();
    const selectedChapter=chapter?.origin.item?chapters.findIndex(item=>item.item?.id===chapter.origin.item.id):chapters.indexOf(chapter?.origin);
    const canPractice=Boolean(chapter?.origin.item?.lines);
    const completions=canPractice?attemptList().filter(item=>item.card==='personal|'+chapter.origin.item.id&&item.outcome==='good').length:0;
    const navigation='<div class="move-arrows">'+button('◀','prev','aria-label="Mossa precedente" '+(!route.length||playing?'disabled':''))+button('▶','next','aria-label="Mossa successiva" '+((!redo.length&&!next().length)||playing?'disabled':''))+'</div>';
    return '<section class="master"><h1>Master – Repertorio agonistico</h1>'+
      '<div class="master-tools">'+select('master-group','Repertorio',Object.entries(labels),group)+select('master-mode','Attività',Object.entries(modes),mode)+'</div>'+
      (mode==='updates'?'<section class="card panel"><h2>Ultime verifiche</h2>'+repo.anchors.filter(a=>a.status).map(a=>
        '<p><span class="master-status '+a.status+'">'+statuses[a.status]+'</span> '+button(a.name,'anchor','data-key="'+esc(a.key)+'"')+' <small>'+esc(a.date)+'</small><br>'+
        ({green:'La prima scelta d’archivio resta entro 35 centipawn dalla migliore trovata.',yellow:'Il confronto propone una candidata diversa o una differenza da riesaminare.',red:'La prima scelta d’archivio perde almeno 65 centipawn rispetto alla migliore trovata.'})[a.status]+
        a.candidates.filter(row=>row.archived&&row.uci!==a.original&&row.loss>=65).map(row=>'<br><span class="master-status red">Da rivedere</span> '+esc(italian(row.san))+' · '+row.loss+' centipawn di svantaggio rispetto alla migliore trovata.').join('')+'</p>').join('')+
        (repo.news||[]).map(news=>'<p>'+esc(news.text)+' <a href="'+esc(news.url)+'" target="_blank" rel="noopener noreferrer">'+esc(news.source)+'</a></p>').join('')+'</section>':'')+
      '<div class="master-layout"><section class="card board-card"><div class="board-head">Muove il '+side+'<span>'+f.split(' ')[5]+'.</span></div>'+markup+
      ui.toolbar(f,navigation)+(!playing?cloudPanel(f)+explorerPanel(f):'')+
      (promotion?'<div class="master-tools">'+['q','r','b','n'].map((piece,i)=>button(['Donna','Torre','Alfiere','Cavallo'][i],'promotion','data-piece="'+piece+'"')).join('')+'</div>':'')+
      '<p role="status">'+esc(notice)+'</p>'+(practice&&!practice.personal?'<div class="master-tools">'+button(practice.done?'Nuova posizione':'Riparti','start')+(playing?button('Mostra continuazioni','reveal'):'')+'</div>':'')+'</section>'+
      '<section class="card panel"><h2>'+esc(chapter?.title || item?.name || anchor?.name || 'Varianti')+'</h2>'+
      '<p class="master-line">'+esc(route.map((move,i)=>((startPly+i)%2===0?Math.floor((startPly+i)/2+1)+'. ':i===0?Math.floor(startPly/2+1)+'… ':'')+italian(move.san)).join(' '))+'</p>'+
      (transpositions?'<p>Trasposizione · '+transpositions+' posizioni di provenienza</p>':'')+
      (!playing?(item?.note?'<p>'+esc(item.note)+'</p>':'')+note.map(n=>'<p>'+esc(n.text||'')+(n.nags.length?' <b>'+esc(n.nags.map(nag=>ui.nag(nag)).join(' '))+'</b>':'')+'<br><small>'+esc(n.source)+'</small></p>').join('')+
        '<div class="master-tools">'+next().map(([uci,edge])=>button(italian(edge.san),'move','data-uci="'+uci+'"')).join('')+'</div>'+
        evaluation(item)+button('Analizza con Stockfish','engine')+'<div id="engine-out" data-fen="'+esc(f)+'"></div>':
        '<p>'+(practice.personal?'Gioca una delle continuazioni salvate.':{candidate:'Scegli una mossa candidata sulla scacchiera.',surprise:'Trova la risposta a un ramo meno rappresentato.',review:'Gioca la continuazione da ripassare.',memory:'Ricostruisci la variante giocando la tua mossa.'}[mode])+'</p>')+
      '</section></div>'+
      '<section class="card panel"><h2>Posizioni critiche</h2><p class="footnote">Da ripassare: '+due().length+'</p><div class="master-tools">'+repo.anchors.filter(a=>mode!=='candidate'||a.candidates).map(a=>button(a.name,'anchor','data-key="'+esc(a.key)+'"')).join('')+'</div></section>'+
      (!playing?'<section class="card panel master-tree"><h2>Albero delle varianti</h2>'+tree(treeRoot||current(),3)+button('Centra sulla posizione','center')+'</section>':'')+
      '<section class="card panel"><h2>Partite modello e PGN</h2>'+select('master-chapter','Archivio', [['','Albero di repertorio'],...chapters.map((c,i)=>[String(i),(c.title==='?'?c.source:c.title)+(c.item?' · posizione personale':c.url?' · partita modello':'')])],selectedChapter>=0?String(selectedChapter):'')+
      '<div class="master-tools">'+button(chapter?.origin.item&&f===chapter.root?'Modifica posizione':'Archivia posizione','save-position')+
      (canPractice?button(playing?'Ricomincia esercizio':'Gioca l’esercizio','practice-position'):'')+
      (completions?'<small>Completato '+completions+' '+(completions===1?'volta':'volte')+'</small>':'')+
      (practice?.personal?button(playing?'Mostra soluzione':'Rivedi soluzione','view-position'):'')+'</div>'+
      (chapter?.origin.url?'<p><a href="'+esc(chapter.origin.url)+'" target="_blank" rel="noopener noreferrer">Fonte della partita</a></p>':'')+
      '<div class="master-tools"><label class="field">Importa PGN<input type="file" name="master-pgn" accept=".pgn,text/plain"></label>'+button(chapter?'Esporta PGN aperto':'Esporta PGN del repertorio','export')+'</div></section></section>';
  }
  function move(uci) {
    if(practice?.personal&&!practice.done) personalFeedback(uci);
    else if(practice&&!practice.done) feedback(uci);
    else if (!step(uci)) notice='Mossa illegale.';
    else notice='';
  }
  function square(index) {
    focused=index;
    const target='abcdefgh'[index%8]+(8-Math.floor(index/8));
    const piece=game.get(target);
    if(piece?.color===game.turn()) {selected=target;return;}
    if(typeof selected!=='string') return;
    const proposals=game.moves({square:selected,verbose:true}).filter(candidate=>candidate.to===target);
    if(!proposals.length) {selected=null;notice='Mossa illegale.';return;}
    if(proposals.length>1) {selected={promotion:{from:selected,to:target}};return;}
    move(uciOf(proposals[0]));
  }
  function loadChapter(origin) {
    mode='study'; practice=null;anchor=null;
    chapter={...(origin.graph?origin:readPgn(origin.pgn)[0]),origin};
    go([],chapter.root);
  }
  function action(event) {
    const b=event.target.closest('[data-master]');
    if(!b) return;
    const d=b.dataset;
    if(d.master==='load') {failure=null;render();return;}
    if(!data) return;
    switch(d.master) {
      case 'save-position': savePosition();return;
      case 'practice-position':
        practice={personal:true,done:false,lines:personalLines(chapter.root,chapter.origin.item.lines).map(line=>line.map(uciOf))};go([],chapter.root);break;
      case 'view-position':
        practice=null;go([],chapter.root);break;
      case 'prev': back(); break;
      case 'next': restore(); break;
      case 'square': square(Number(d.index)); break;
      case 'promotion': {
        const {from,to}=selected.promotion;
        selected=null;move(from+to+d.piece);break;
      }
      case 'move': move(d.uci); break;
      case 'anchor': start(book().anchors.find(item=>item.key===d.key)); break;
      case 'tree': go(pathTo(d.fen),chapter?.root); step(d.uci); treeRoot=d.fen; break;
      case 'center': treeRoot=current();break;
      case 'reveal': record('reveal'); practice.done=true;notice='Aggiunta al ripasso.';break;
      case 'start': start(mode==='candidate'&&practice?.done?null:anchor);break;
      case 'go365':{
        const fen=game.fen();
        const copy=navigator.clipboard?.writeText(fen);
        window.open('https://www.365chess.com/search_position.php','_blank','noopener,noreferrer');
        if(copy)copy.then(()=>ui.notify('FEN copiata. Scegli Import FEN su 365Chess.'),()=>window.prompt('Copia la FEN',fen));
        else window.prompt('Copia la FEN',fen);
        return;
      }
      case 'explorer-auth':
        if(access){access='';stats.clear();render();}else connectExplorer();
        return;
      case 'pool': if(Object.hasOwn(pools,d.pool)){pool=d.pool;render();}return;
      case 'cloud': cloudOn=!cloudOn;render();return;
      case 'engine': engine(game.fen());return;
      case 'export': {
        const text=chapter?.origin.pgn || (chapter?(chapter.origin.raw||personalPgn({fen:chapter.root,title:chapter.title,lines:'',comment:''})):book().chapters.map(item=>item.pgn).join('\n\n'));
        if(text) ui.download(text,'scacco-sprint-master-'+group+'.pgn');
        return;
      }
    }
    render();
    if(d.master==='square') ui.focus(focused);
  }
  async function change(event) {
    const input=event.target;
    if (!input.name?.startsWith('master-')||!data) return;
    switch(input.name) {
      case 'master-group': group=input.value;start();break;
      case 'master-mode': mode=input.value;start();break;
      case 'master-chapter': {
        const origin=library()[input.value];
        try{if(origin)loadChapter(origin.item?personalChapter(origin.item):origin);else start();}
        catch(error){notice=error.message;}
        break;
      }
      case 'master-pgn': {
        const file=input.files[0];
        if(!file) return;
        const previous=owner;
        try {
          if(file.size>2e6) throw Error('Limite di importazione: 2 MB per file.');
          const buffer=await file.arrayBuffer();
          let raw;
          try {raw=new TextDecoder('utf-8',{fatal:true}).decode(buffer);}
          catch {raw=new TextDecoder('windows-1252').decode(buffer);}
          if(previous!==account()) return;
          const parsed=readPgn(raw).map(item=>({...item,raw}));
          imported.push(...parsed);
          loadChapter(parsed[0]);
          notice=parsed.length+' schede importate per questa sessione.';
        } catch(error) {notice=error.message;}
        break;
      }
    }
    ui.refresh();
  }
  function keyboard(event) {
    if(event.altKey||event.ctrlKey||event.metaKey||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) return;
    const b=event.target.closest('[data-master="square"]');
    if(b) {
      const delta={ArrowLeft:-1,ArrowRight:1,ArrowUp:-8,ArrowDown:8}[event.key]*(b.closest('.chessboard').dataset.flipped==='true'?-1:1);
      const target=Number(b.dataset.index)+delta;
      if(target>=0&&target<64&&(Math.abs(delta)===8||Math.floor(target/8)===Math.floor(Number(b.dataset.index)/8))) {
        focused=target;ui.focus(target);
      }
    } else {
      if(event.target.matches('input,select,textarea,button,a')||practice&&!practice.done||!data) return;
      if(event.key==='ArrowLeft')back();else if(event.key==='ArrowRight')restore();else return;
      render();
    }
    event.preventDefault();
  }
  function drop(from,to) {
    selected='abcdefgh'[from%8]+(8-Math.floor(from/8));square(to);render();ui.focus(to);
  }
  return {show,action,change,keyboard,drop};
}
