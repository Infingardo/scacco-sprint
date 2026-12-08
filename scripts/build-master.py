"""Generate the Master data from read-only HIARCS PGNs. Requires python-chess."""
import argparse
import io
import json
import re
from collections import Counter
from pathlib import Path

import chess
import chess.engine
import chess.pgn

GROUPS = {
    'veresov': ['Veresov.pgn', 'Veresov 2.pgn', 'Francese.pgn', 'Caro Kann.pgn', 'Olandese.pgn'],
    'alekhine': ['Alechine.pgn'],
    'chigorin': ['Chigorin_repertorio_commentato_2026_completo.pgn', 'Chigorin.pgn', 'Chigorin 2.pgn'],
}
ANCHORS = {
    'veresov': [
        ('Veresov classica', 'd4 d5 Nc3 Nf6 Bg5', 'Controlla come il Nero scioglie l’inchiodatura prima di impegnare il pedone e.'),
        ('Veresov contro …Cbd7', 'd4 d5 Nc3 Nf6 Bg5 Nbd7', 'Confronta 4.e3 d’archivio con lo sviluppo 4.Cf3 della Dimitrov–Xu.'),
        ('Veresov contro …Af5', 'd4 d5 Nc3 Nf6 Bg5 Bf5', 'Scegli quando cambiare in f6 e se preparare il centro con f3 o e3.'),
        ('Francese', 'd4 d5 Nc3 e6 e4 Nf6 Bg5 dxe4', 'Confronta la liquidazione in e4 con la tensione mantenuta nella MacCutcheon.'),
        ('Caro-Kann', 'd4 d5 Nc3 c6 e4 dxe4', 'Dopo la ripresa in e4, il piano dipende dalla casa di sviluppo dell’alfiere nero.'),
        ('Pirc', 'd4 Nf6 Nc3 d6 e4 g6', 'Il Bianco ha il centro d4–e4 e può confrontare sviluppo e attacco sull’ala di re.'),
        ('Olandese', 'd4 f5 Nc3 Nf6 Bf4', 'Lo sviluppo in f4 prepara l’espansione sull’ala di re.'),
    ],
    'alekhine': [
        ('Attacco dei quattro pedoni', 'e4 Nf6 e5 Nd5 d4 d6 c4 Nb6 f4', 'Il momento della liquidazione in e5 decide quanto mobile resta il centro bianco.'),
        ('3.d4: …d6 o …b5', 'e4 Nf6 e5 Nd5 d4', '…b5 è presente nei tuoi PGN. Valuta il contrattacco sul centro prima di usarlo come sorpresa.'),
        ('2.Cc3', 'e4 Nf6 Nc3 d5 e5', 'La scelta tra attività immediata e una ritirata del cavallo cambia la struttura.'),
        ('Variante di cambio', 'e4 Nf6 e5 Nd5 d4 d6 c4 Nb6 exd6', 'La ripresa in d6 determina su quale colonna cercare controgioco.'),
    ],
    'chigorin': [
        ('Cambio in d5', 'd4 d5 c4 Nc6 Nf3 Bg4 cxd5 Bxf3 gxf3 Qxd5 e3 e5 Nc3 Bb4 Bd2 Bxc3 bxc3', 'Confronta lo sviluppo in f6 e l’uscita di donna. Cerca controgioco prima che il Bianco coordini gli alfieri.'),
        ('Grande centro', 'd4 d5 c4 Nc6 Nc3 dxc4 Nf3 Nf6 e4 Bg4 Be3 e6 Bxc4 Bb4 Qc2', 'Il centro bianco richiede una rottura tempestiva.'),
        ('Gelfand–Jobava: …e5', 'd4 d5 c4 Nc6 Nc3 Nf6 Nf3 dxc4 Bg5 h6 Bh4', 'Confronta la rottura …e5 di Jobava con la riserva …a6 documentata nel PGN.'),
        ('Avanzata in d5', 'd4 d5 c4 Nc6 Nc3 dxc4 d5', 'Il cavallo in c6 va ricollocato senza perdere il controllo di e5.'),
        ('Sistema di Londra', 'd4 d5 Nf3 Nc6 Bf4', 'Il repertorio prevede sia lo sviluppo con …Ag4 sia la sorpresa …f6.'),
    ],
}

def read_pgn(path):
    raw = path.read_bytes()
    try:
        text = raw.decode('utf-8-sig')
    except UnicodeDecodeError:
        text = raw.decode('cp1252')
    handle = io.StringIO(text)
    while game := chess.pgn.read_game(handle):
        if game.errors:
            raise ValueError(f'{path.name}: {game.errors}')
        yield game

def position(board):
    return ' '.join(board.fen().split()[:4])

def line(text):
    board = chess.Board()
    moves = [board.push_san(san).uci() for san in text.split()]
    return board, moves

def analysis(engine, board, moves=None, n=3):
    results = engine.analyse(board, chess.engine.Limit(depth=20), multipv=n, root_moves=moves)
    return [{'uci': r['pv'][0].uci(), 'san': board.san(r['pv'][0]),
             'cp': r['score'].white().score(), 'mate': r['score'].white().mate(),
             'depth': r['depth'], 'pv': [move.uci() for move in r['pv'][:8]]} for r in results]

def build(args):
    groups = {}
    engine = chess.engine.SimpleEngine.popen_uci(str(args.engine))
    engine.configure({'Threads': 1, 'Hash': 64})
    try:
        for group, files in GROUPS.items():
            side = 'w' if group == 'veresov' else 'b'
            graph, games, incoming, anchors = {}, [], {}, []
            def visit(node, board, source):
                key = position(board)
                edges = graph.setdefault(key, {})
                for child in node.variations:
                    move = child.move
                    if move not in board.legal_moves:
                        raise ValueError(f'{source}: {move} in {key}')
                    san = board.san(move)
                    board.push(move)
                    target = position(board)
                    edge = edges.setdefault(move.uci(), {'to': target, 'san': san, 'notes': [], 'sources': []})
                    if source not in edge['sources']:
                        edge['sources'].append(source)
                    incoming.setdefault(target, set()).add(key)
                    note = {'source': source, 'text': child.comment, 'nags': sorted(child.nags)}
                    if (note['text'] or note['nags']) and note not in edge['notes']:
                        edge['notes'].append(note)
                    visit(child, board, source)
                    board.pop()
            for filename in files:
                for game in read_pgn(args.directory / filename):
                    visit(game, game.board(), filename)
                    games.append({'source': filename, 'title': game.headers.get('Event', '?'),
                                  'pgn': game.accept(chess.pgn.StringExporter(columns=90))})
            print(group, 'files', len(files), 'records', len(games), 'positions', len(graph),
                  'edges', sum(map(len, graph.values())), 'transpositions', sum(len(x)>1 for x in incoming.values()), flush=True)
            for name, san, note in ANCHORS[group]:
                board, moves = line(san)
                key = position(board)
                if key not in graph:
                    print('absent', name, key, flush=True)
                    continue
                anchors.append({'name': name, 'key': key, 'route': moves, 'note': note})
                if board.turn != (side == 'w') or not graph[key]:
                    continue
                top = analysis(engine, board)
                known = list(graph[key])
                missing = [chess.Move.from_uci(move) for move in known if move not in {r['uci'] for r in top}]
                checked = top + (analysis(engine, board, missing, len(missing)) if missing else [])
                best = top[0]
                def loss(row):
                    if best['cp'] is None or row['cp'] is None:
                        return None
                    return (best['cp']-row['cp'])*(1 if side == 'w' else -1)
                ranked = [dict(row, archived=row['uci'] in known, loss=loss(row)) for row in checked]
                original = next(row for row in ranked if row['uci'] == known[0])
                status = 'red' if original['loss'] is not None and original['loss'] >= 65 else (
                    'yellow' if best['uci'] not in known or original['loss'] is None or original['loss'] > 35 else 'green')
                print(name, status, [(r['san'],r['cp'],r['archived']) for r in ranked], flush=True)
                anchors[-1].update(engine=engine.id['name'], date=args.date, status=status,
                                   original=known[0], candidates=ranked)
            groups[group] = {'graph': graph, 'chapters': games, 'anchors': anchors,
                             'transpositions': {k: len(v) for k,v in incoming.items() if len(v)>1}}
    finally:
        engine.quit()
    if args.editorial:
        notes = json.loads(args.editorial.read_text())
        for group, content in notes.items():
            for model in content.get('models', []):
                game = chess.pgn.read_game(io.StringIO(model['pgn']))
                if game is None or game.errors:
                    raise ValueError(f"Partita modello non valida: {model['title']}")
            groups[group].update(content)
    args.output.write_text(json.dumps(groups, ensure_ascii=False, separators=(',', ':'))+'\n')

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    parser.add_argument('engine', type=Path)
    parser.add_argument('date')
    parser.add_argument('output', type=Path)
    parser.add_argument('--editorial', type=Path)
    build(parser.parse_args())
