// Web Worker that hosts the Phoenix chess engine compiled to WebAssembly.
//
// Loaded by phoenix.html as a module worker. The engine's search is blocking,
// so it runs here to keep the page responsive while Phoenix thinks.
//
// ---------------------------------------------------------------------------
// Build contract (what the Emscripten build must produce)
// ---------------------------------------------------------------------------
// Files:   assets/phoenix/phoenix.js  +  assets/phoenix/phoenix.wasm
// Flags:   -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=worker
//          -sEXPORTED_RUNTIME_METHODS=cwrap,UTF8ToString
//          -sEXPORTED_FUNCTIONS=_phoenix_bestmove,_phoenix_newgame
//          -sALLOW_MEMORY_GROWTH=1   (no -pthread: single-threaded search)
//
// C exports:
//   const char* phoenix_bestmove(const char* fen, int movetimeMs);
//       Searches `fen` for `movetimeMs` and returns the best move in UCI
//       notation ("e2e4", "e7e8q"). Returns "" if the side to move has no move.
//   void phoenix_newgame();
//       Clears the transposition table and search heuristics.
//
// Optional progress: after each completed iteration the engine may call
//   EM_ASM({ if (Module.onInfo) Module.onInfo(UTF8ToString($0)); }, json);
// with json like
//   {"depth":12,"seldepth":18,"score":"cp 35","nodes":123456,"time":420,"pv":"e2e4 e7e5"}
// where "score" is UCI::formatScore() output from the side to move's view.
// ---------------------------------------------------------------------------
//
// Messages in:   {type: 'go', id, fen, movetime}   {type: 'newgame'}
// Messages out:  {type: 'ready'}  {type: 'error', message}
//                {type: 'info', id, depth, seldepth, score: {cp}|{mate}, nodes, time, pv: [uci]}
//                {type: 'bestmove', id, move}

let currentId = null;
let api = null;

function parseScore(s) {
  const [kind, n] = String(s).trim().split(/\s+/);
  return kind === 'mate' ? { mate: Number(n) } : { cp: Number(n) };
}

function onInfo(json) {
  let info;
  try { info = JSON.parse(json); } catch { return; }
  postMessage({
    type: 'info',
    id: currentId,
    depth: info.depth,
    seldepth: info.seldepth,
    score: parseScore(info.score),
    nodes: info.nodes,
    time: info.time,
    pv: info.pv ? String(info.pv).trim().split(/\s+/) : [],
  });
}

const ready = (async () => {
  const { default: createPhoenix } = await import('../assets/phoenix/phoenix.js');
  const mod = await createPhoenix({ onInfo });
  api = {
    bestmove: mod.cwrap('phoenix_bestmove', 'string', ['string', 'number']),
    newgame: mod.cwrap('phoenix_newgame', null, []),
  };
})();

ready.then(
  () => postMessage({ type: 'ready' }),
  err => postMessage({ type: 'error', message: String(err && err.message || err) }),
);

self.onmessage = async ({ data }) => {
  try {
    await ready;
  } catch {
    return; // the load error was already reported
  }
  if (data.type === 'newgame') {
    api.newgame();
  } else if (data.type === 'go') {
    currentId = data.id;
    const move = api.bestmove(data.fen, data.movetime);
    postMessage({ type: 'bestmove', id: data.id, move });
    currentId = null;
  }
};
