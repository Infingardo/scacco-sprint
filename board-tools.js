import { Chess } from './vendor/chess.js';

export function chessAt(fen) {
  const chess = new Chess();
  if (fen && !chess.load(fen)) throw Error('Posizione FEN non valida.');
  return chess;
}

export const uci = move => move.from+move.to+(move.promotion||'');
export function playUci(chess, move) {
  return chess.move({from:move.slice(0,2),to:move.slice(2,4),promotion:move[4]});
}

export function checkedFen(raw) {
  if(typeof raw!=='string'||raw.length>200) throw Error('FEN fuori formato.');
  const fields=raw.trim().split(/\s+/);
  if(fields.length!==6) throw Error('Inserisci tutti e sei i campi della FEN.');
  const [placement,side,rights,ep,half,full]=fields;
  if (!/^[prnbqkPRNBQK1-8/]+$/.test(placement)) throw Error('Pezzi o caselle FEN non validi.');
  if (!/^(0|[1-9]\d*)$/.test(half)||!/^[1-9]\d*$/.test(full)||![half,full].every(n=>Number.isSafeInteger(Number(n))))
    throw Error('Contatori FEN non validi.');
  const chess=chessAt(fields.join(' '));
  const board=chess.board().flat().filter(Boolean);
  for(const color of ['w','b']) {
    const pieces=board.filter(piece=>piece.color===color);
    if(pieces.filter(piece=>piece.type==='k').length!==1) throw Error('Serve un re per colore.');
    if(pieces.length>16||pieces.filter(piece=>piece.type==='p').length>8) throw Error('Troppi pezzi o pedoni per un colore.');
  }
  if(chess.board().filter((_,i)=>i===0||i===7).flat().some(piece=>piece?.type==='p'))
    throw Error('Pedone sulla prima o sull’ottava traversa.');
  const pieceAt=(square,type,color)=>chess.get(square)?.type===type&&chess.get(square)?.color===color;
  for(const [letter,king,rook,color] of [['K','e1','h1','w'],['Q','e1','a1','w'],['k','e8','h8','b'],['q','e8','a8','b']]){
    if(rights.includes(letter)&&(!pieceAt(king,'k',color)||!pieceAt(rook,'r',color))) throw Error('Arrocco incompatibile con la posizione.');
  }
  if(ep!=='-') {
    const rank=side==='w'?6:3, pawnRank=side==='w'?5:4, origin=side==='w'?7:2;
    if(Number(ep[1])!==rank||chess.get(ep)||chess.get(ep[0]+origin)||!pieceAt(ep[0]+pawnRank,'p',side==='w'?'b':'w')||half!=='0')
      throw Error('En passant incompatibile con l’ultima spinta di due case.');
  }
  const lastSide=side==='w'?'b':'w';
  if(chessAt([placement,lastSide,'-','-',half,full].join(' ')).in_check())
    throw Error('Il re del giocatore che ha appena mosso è sotto scacco.');
  return chess.fen();
}

export function positionAfter(moves, start, ply=moves.length) {
  const game=chessAt(start);
  let move=null;
  for(let i=0;i<ply;i++) {
    move=game.move(moves[i],{sloppy:true});
    if(!move) throw Error('Mossa PGN non valida: '+moves[i]);
  }
  return {fen:game.fen(),last:move?uci(move):null};
}

export function installDrag(root, {legal,drop}) {
  let drag=null, ignoreClick=false;
  root.addEventListener('pointerdown',event=>{
    ignoreClick=false;
    const source=event.target.closest('button.sq[data-drag]');
    if(!source||drag||event.button!==0||!event.isPrimary)return;
    const board=source.closest('.chessboard');
    drag={source,board,id:event.pointerId,x:event.clientX,y:event.clientY};
  });
  root.addEventListener('pointermove',event=>{
    if(!drag||drag.id!==event.pointerId)return;
    const {source,board}=drag;
    if(!source.isConnected){finish(event,false);return;}
    if(!drag.ghost&&Math.hypot(event.clientX-drag.x,event.clientY-drag.y)<6)return;
    if(!drag.ghost) {
      const ghost=source.querySelector('.piece')?.cloneNode(true);
      if(!ghost){drag=null;return;}
      const width=source.getBoundingClientRect().width;
      ghost.classList.add('piece-ghost');
      ghost.style.width=ghost.style.height=width+'px';
      drag.ghost=ghost;
      source.classList.add('drag-origin');
      root.body.append(ghost);
      source.setPointerCapture?.(event.pointerId);
      if(board.dataset.hints==='yes')for(const name of legal(board,source.dataset.coordinate))
        board.querySelector('[data-coordinate="'+name+'"]')?.classList.add('drag-target');
    }
    if(event.cancelable)event.preventDefault();
    drag.ghost.style.transform='translate3d('+event.clientX+'px,'+event.clientY+'px,0) translate(-50%,-50%)';
  },{passive:false});
  function finish(event,accepted) {
    if(!drag||drag.id!==event.pointerId)return;
    const {ghost,board,source}=drag;
    drag=null;
    if(!ghost)return;
    ignoreClick=true;
    ghost.remove();
    source.classList.remove('drag-origin');
    board.querySelectorAll('.drag-target').forEach(cell=>cell.classList.remove('drag-target'));
    const target=accepted&&root.elementFromPoint(event.clientX,event.clientY)?.closest('button.sq[data-coordinate]');
    if(target&&target!==source&&target.closest('.chessboard')===board) drop(board,source,target);
  }
  root.addEventListener('pointerup',event=>finish(event,true));
  root.addEventListener('pointercancel',event=>finish(event,false));
  root.addEventListener('lostpointercapture',event=>finish(event,false));
  root.addEventListener('dragstart',event=>{if(event.target.closest('.chessboard'))event.preventDefault();});
  root.addEventListener('click',event=>{
    if(ignoreClick&&event.detail>0&&event.target.closest('.chessboard')) {
      event.preventDefault();event.stopImmediatePropagation();
    }
    ignoreClick=false;
  },true);
}
