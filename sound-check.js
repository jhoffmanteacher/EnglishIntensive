/* ════════════════════════════════════════════════════════════════════
   sound-check.js — the teacher's page for trying the phoneme check.

   The teacher loads the model, reads the Nonsense words aloud, and sees
   for each one a verdict, a score, and how long it took. The point is to
   learn, on the computer a class would really use, three things: does the
   model download and start, how long does a word take, and does the
   verdict match what was read.

   What it does, in order:
     1. Model. Downloads the one pinned file (phoneme-check.js MODEL),
        refuses it unless its SHA-256 matches, keeps it in Cache Storage so
        the next visit does not download it again, and starts it with
        onnxruntime-web (vendor/onnxruntime-web/, the WebAssembly backend).
        Nothing is fetched until the teacher presses Load.
     2. Listening. Opens the microphone (echo cancellation and noise
        suppression on), takes 20 ms frames from an AudioWorklet, and with
        phoneme-check.js's energy endpointer waits for the word, stops about
        600 ms after it ends (3 s at most), and trims to the speech.
     3. Judging. Resamples to 16 kHz, normalises, runs the model, and has
        phoneme-check.js decide by forced choice. All of it on this computer.

   Nothing is saved except what the teacher downloads (the results file,
   no audio) and the model's own copy in Cache Storage. Nothing is written
   to Firestore (auth.js only says whether the account is a teacher).
   Nothing a student sees reads this file; it is linked from nowhere.
   ════════════════════════════════════════════════════════════════════ */
(function(){
  "use strict";

  var $ = function(id){ return document.getElementById(id); };
  var P = window.EIPhoneme, M = P.MODEL;
  var SCHEMA = "ei-sound-check/1";
  var ORT_DIR = "vendor/onnxruntime-web/1.31.1/";
  var CACHE_NAME = "ei-sound-check-model-v1";
  var LIST_ID = "nonsense";

  // The listening rules for one word. phoneme-check.js makeEndpointer
  // explains each; the rest of its settings are its defaults.
  var ENDPOINT = { hangMs: 600, capMs: 3000, waitMs: 8000, holdoffMs: 300 };
  var PAD_MS = 300;         // audio kept either side of the speech
  var FALLBACK_MS = 3000;   // if Stop is pressed with no speech found: judge the last this much
  var MIN_CLIP_MS = 250;    // shorter than this is not a word

  var model = null;     // { session, input, output } once loaded
  var load = null;      // what happened while loading (timings, errors), for the page and the file
  var run = null;       // the reading in progress
  var mic = null;       // the open microphone

  /* ---------------- small helpers ---------------- */
  function ms(t0){ return Math.round((performance.now() - t0) * 10) / 10; }
  function rnd(x, d){ var k = Math.pow(10, d || 4); return Math.round(x * k) / k; }
  function mb(n){ return (n / 1e6).toFixed(1); }
  function secs(x){ return x === null || x === undefined ? "–" : (x / 1000).toFixed(1) + " s"; }
  function msText(x){ return x === null || x === undefined ? "–" : Math.round(x) + " ms"; }
  function errText(e){ return String(e && e.message || e); }
  function shuffle(a){
    a = a.slice();
    for(var i = a.length - 1; i > 0; i--){ var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  function median(a){
    if(!a.length) return null;
    var s = a.slice().sort(function(x, y){ return x - y; }), m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  /* ---------------- this computer ---------------- */
  function device(){
    var uad = navigator.userAgentData;
    return {
      userAgent: navigator.userAgent,
      platform: uad && uad.platform || navigator.platform || "",
      hardwareConcurrency: navigator.hardwareConcurrency || null,
      deviceMemoryGB: navigator.deviceMemory || null,
      crossOriginIsolated: !!window.crossOriginIsolated,
      secureContext: !!window.isSecureContext,
      webgpuPresent: !!navigator.gpu
    };
  }

  function runtime(){
    return {
      onnxruntimeWeb: window.ort && ort.env && ort.env.versions && ort.env.versions.web || null,
      backend: "wasm",
      numThreads: load && load.threads || null,
      audioSampleRate: (mic || run && run.audio) ? (mic || run.audio).rate : null,
      micLabel: (mic || run && run.audio) ? (mic || run.audio).label : null
    };
  }

  function showDevice(){
    var d = device(), rt = runtime(), rows = [
      ["Browser", d.userAgent],
      ["Cores / memory", (d.hardwareConcurrency || "?") + " cores, " + (d.deviceMemoryGB ? "about " + d.deviceMemoryGB + " GB (the browser's rounded figure)" : "memory not reported")],
      ["Secure page", d.secureContext ? "yes" : "NO. The microphone will not work."],
      ["Threads", d.crossOriginIsolated ? "cross-origin isolated, several threads are possible" : "not cross-origin isolated (GitHub Pages cannot be), so one thread"],
      ["Backend", "WebAssembly (CPU)" + (rt.onnxruntimeWeb ? ", onnxruntime-web " + rt.onnxruntimeWeb : "") + (load && load.threads ? ", " + load.threads + (load.threads === 1 ? " thread" : " threads") : "")],
      ["Microphone", rt.audioSampleRate ? (rt.micLabel || "(unnamed)") + ", " + rt.audioSampleRate + " Hz" + (mic ? "" : " (closed)") : "not opened yet"]
    ];
    if(load){
      rows.push(["Model download", load.cached ? "none, a saved copy was used (read in " + secs(load.cacheReadMs) + ")" : secs(load.downloadMs)]);
      rows.push(["Model check", load.hashMs === null ? "–" : secs(load.hashMs) + (load.hashOk ? ", matches" : "")]);
      rows.push(["Model start", secs(load.loadMs) + (load.warmupMs !== null ? ", first run " + secs(load.warmupMs) : "")]);
    }
    var t = $("scDeviceTable");
    t.textContent = "";
    rows.forEach(function(r){
      var tr = document.createElement("tr"), th = document.createElement("th"), td = document.createElement("td");
      th.textContent = r[0]; td.textContent = r[1];
      tr.appendChild(th); tr.appendChild(td); t.appendChild(tr);
    });
  }

  /* ---------------- the model ---------------- */
  function haveCopy(){
    if(!window.caches) return Promise.resolve(false);
    return caches.open(CACHE_NAME).then(function(c){ return c.match(M.url); }).then(function(r){ return !!r; }, function(){ return false; });
  }

  function readCopy(info){
    if(!window.caches) return Promise.resolve(null);
    var t0 = performance.now();
    return caches.open(CACHE_NAME).then(function(c){ return c.match(M.url); }).then(function(res){
      if(!res) return null;
      return res.arrayBuffer().then(function(buf){ info.cacheReadMs = ms(t0); return new Uint8Array(buf); });
    }).catch(function(){ return null; });
  }

  function fetchModel(info, say){
    var t0 = performance.now();
    // No referrer, no cookies, and no browser-cache copy of 355 MB (Cache
    // Storage below keeps the one copy).
    return fetch(M.url, { mode: "cors", credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer" }).then(function(res){
      if(!res.ok) throw new Error("Hugging Face answered " + res.status + " " + res.statusText + ".");
      var len = Number(res.headers.get("content-length"));
      if(len && len !== M.bytes) throw new Error("The file is " + len + " bytes; expected " + M.bytes + ". Refused.");
      var out = new Uint8Array(M.bytes), at = 0, reader = res.body.getReader(), lastShown = 0;
      function pump(){
        return reader.read().then(function(r){
          if(r.done) return;
          if(at + r.value.length > out.length) throw new Error("More bytes arrived than expected. Refused.");
          out.set(r.value, at);
          at += r.value.length;
          var now = performance.now();
          if(now - lastShown > 200){
            lastShown = now;
            var rate = at / ((now - t0) / 1000);
            say(at, "Downloading " + mb(at) + " of " + mb(M.bytes) + " MB  ·  " + Math.round(at / M.bytes * 100) + "%  ·  " + mb(rate) + " MB/s");
          }
          return pump();
        });
      }
      return pump().then(function(){
        if(at !== M.bytes) throw new Error("Got " + at + " bytes; expected " + M.bytes + ". Refused.");
        info.downloadMs = ms(t0);
        return out;
      });
    });
  }

  // SHA-256 of the whole file against the pinned value. A mismatch is an
  // error, never a warning: a different file would give different verdicts.
  function verify(bytes, info){
    if(bytes.length !== M.bytes) return Promise.reject(new Error("The model file is " + bytes.length + " bytes; expected " + M.bytes + "."));
    var t0 = performance.now();
    return crypto.subtle.digest("SHA-256", bytes).then(function(d){
      info.hashMs = ms(t0);
      var hex = P.toHex(d);
      info.hashOk = hex === M.sha256;
      if(!info.hashOk) throw new Error("The model file does not match its checksum (got " + hex.slice(0, 12) + "…, expected " + M.sha256.slice(0, 12) + "…). Refused.");
    });
  }

  function keep(bytes, info){
    if(!window.caches){ info.cacheError = "this browser has no Cache Storage"; return Promise.resolve(); }
    // A Blob, not the bytes: in Chrome, put(new Response(<355 MB Uint8Array>)) fails with
    // "Unexpected internal error", and the same bytes in a Blob are stored fine.
    // Private windows have a small quota, so this can still fail there; the
    // page says so and carries on without a saved copy.
    return caches.open(CACHE_NAME).then(function(c){
      return c.put(M.url, new Response(new Blob([bytes]), { headers: { "content-type": "application/octet-stream" } }));
    }).catch(function(e){ info.cacheError = errText(e); });
  }

  function forgetCopy(){
    return window.caches ? caches.delete(CACHE_NAME).then(function(){}, function(){}) : Promise.resolve();
  }

  // Give back the ~1.2 GB a session holds. Never throws, always resolves.
  function releaseSession(m){
    try{
      if(m && m.session && typeof m.session.release === "function"){
        return Promise.resolve(m.session.release()).then(function(){}, function(){});
      }
    }catch(e){}
    return Promise.resolve();
  }

  function startSession(bytes, info){
    var t0 = performance.now();
    ort.env.wasm.wasmPaths = new URL(ORT_DIR, location.href).href;
    // GitHub Pages cannot send the two headers that make a page
    // cross-origin isolated, and without them the browser has no shared
    // memory, so there is no second thread to be had. Say one, plainly.
    info.threads = window.crossOriginIsolated ? Math.max(1, Math.min(4, navigator.hardwareConcurrency || 1)) : 1;
    ort.env.wasm.numThreads = info.threads;
    ort.env.logLevel = "error";
    return ort.InferenceSession.create(bytes, { executionProviders: ["wasm"], graphOptimizationLevel: "all" }).then(function(session){
      var m = { session: session, input: null, output: null };
      try{
        info.loadMs = ms(t0);
        m.input = session.inputNames[0];
        m.output = session.outputNames[0];
      }catch(e){
        return releaseSession(m).then(function(){ throw e; });
      }
      return m;
    });
  }

  // One run on a second of noise, so the first real word is not the slow
  // one. Its time is reported on its own.
  function warmUp(m, info){
    var x = new Float32Array(16000);
    for(var i = 0; i < x.length; i++) x[i] = (Math.random() - 0.5) * 0.02;
    var t0 = performance.now();
    return infer(m, P.normalize(x)).then(function(){ info.warmupMs = ms(t0); });
  }

  function infer(m, samples){
    var feeds = {};
    feeds[m.input] = new ort.Tensor("float32", samples, [1, samples.length]);
    return m.session.run(feeds).then(function(out){
      var r = out[m.output];
      if(r.dims.length !== 3 || r.dims[2] !== P.VOCAB_SIZE) throw new Error("The model's output has the wrong shape: " + r.dims.join("×"));
      return { T: r.dims[1], V: r.dims[2], logits: r.data };
    });
  }

  function loadModel(){
    var say = function(at, text){
      $("scModelLog").textContent = text;
      if(at !== null){ $("scProg").hidden = false; $("scProg").value = at / M.bytes * 100; }
    };
    $("scLoad").disabled = true; $("scForget").disabled = true;
    $("scModelLog").classList.remove("scErr");
    var info = load = { cached: false, downloadMs: null, cacheReadMs: null, hashMs: null, hashOk: false, loadMs: null, warmupMs: null,
                        threads: null, cacheError: null, error: null };
    if(!window.crypto || !crypto.subtle) return fail(new Error("This page is not secure, so the browser will not check the file. Open it on localhost or https."));
    if(!window.ort) return fail(new Error("onnxruntime-web did not load."));
    if(typeof WebAssembly !== "object") return fail(new Error("This browser has no WebAssembly."));

    function fail(e){
      info.error = errText(e);
      $("scModelLog").textContent = "The model did not load. " + info.error;
      $("scModelLog").classList.add("scErr");
      $("scProg").hidden = true;
      $("scLoad").disabled = false; $("scLoad").textContent = "Try again";
      $("scForget").disabled = false;
      showDevice();
      return Promise.resolve();
    }

    // First choice: the copy kept from an earlier visit. If it fails its
    // check it is thrown away and the file is downloaded again.
    say(null, "Looking for a saved copy…");
    return readCopy(info).then(function(bytes){
      if(!bytes) return null;
      say(null, "Checking the saved copy…");
      return verify(bytes, info).then(function(){ info.cached = true; return bytes; }, function(){
        info.hashMs = null; info.hashOk = false;
        return forgetCopy().then(function(){ return null; });
      });
    }).then(function(bytes){
      if(bytes) return bytes;
      return fetchModel(info, say).then(function(b){
        say(null, "Checking the file…");
        return verify(b, info).then(function(){
          say(null, "Saving a copy in this browser…");
          return keep(b, info);
        }).then(function(){ return b; });
      });
    }).then(function(bytes){
      say(null, "Starting the model…");
      return startSession(bytes, info).then(function(m){
        bytes = null;
        say(null, "Warming up…");
        // Only a model that has run once is kept. If the warm-up fails, the
        // session is released, so a retry does not hold a second copy.
        return warmUp(m, info).then(function(){ model = m; }, function(e){
          model = null;
          return releaseSession(m).then(function(){ throw e; });
        });
      });
    }).then(function(){
      $("scProg").hidden = true;
      $("scModelLog").textContent = "Ready. " + (info.cached ? "Saved copy used, no download. " : "Download " + secs(info.downloadMs) + ". ") +
        "Check " + secs(info.hashMs) + ". Start " + secs(info.loadMs) + ". First run " + secs(info.warmupMs) + ". " +
        info.threads + (info.threads === 1 ? " thread." : " threads.") +
        (info.cacheError ? " (Could not keep a copy: " + info.cacheError + ")" : "");
      $("scLoad").hidden = true;
      $("scStart").disabled = false;
      showForget();
      showDevice();
    }).catch(fail);
  }

  function showForget(){
    haveCopy().then(function(has){
      $("scForget").hidden = !has;
      $("scForget").disabled = false;
      var note = "The model is " + mb(M.bytes) + " MB (" + M.license + ", from Hugging Face, " + M.repo + "), pinned to one version and checked against a checksum before it is used. " +
        "It is downloaded once and kept in this browser.";
      $("scModelNote").textContent = note + (has ? " A saved copy is here now, so loading will not download it again." : "");
    });
  }

  /* ---------------- the words ---------------- */
  function nonsenseWords(){
    var seen = {}, out = [];
    WordLists.all.forEach(function(l){
      if(l.family !== "nonsense") return;
      WordLists.wordsOf(l.id).forEach(function(w){ if(!seen[w]){ seen[w] = 1; out.push(w); } });
    });
    return out;
  }

  function buildItems(script, order){
    var words = WordLists.wordsOf(LIST_ID), items = [];
    words.forEach(function(w){
      if(script === "wrong"){
        var p = WrongReadings.pick(LIST_ID, w);
        if(p) items.push({ target: w, script: "wrong", asked: { say: p.say, how: p.how, kind: p.kind, src: p.src } });
      } else items.push({ target: w, script: "right", asked: null });
    });
    return order === "shuffled" ? shuffle(items) : items;
  }

  function noteScript(){
    var n = buildItems($("scScript").value, $("scOrder").value).length;
    $("scScriptNote").textContent = n + " words. About " + Math.max(1, Math.round(n * 5 / 60)) + " minutes.";
  }

  /* ---------------- the microphone ---------------- */
  function openMic(){
    if(!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return Promise.reject(new Error("This page cannot use the microphone. Open it on localhost or https."));
    return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } }).then(function(stream){
      var AC = window.AudioContext || window.webkitAudioContext, ctx = new AC({ latencyHint: "interactive" });
      function undo(e){ stream.getTracks().forEach(function(t){ t.stop(); }); try{ ctx.close(); }catch(x){} throw e; }
      return ctx.resume().then(function(){ return ctx.audioWorklet.addModule("sound-check-worklet.js"); }).then(function(){
        var frame = Math.round(ctx.sampleRate * 0.02);
        var src = ctx.createMediaStreamSource(stream);
        var node = new AudioWorkletNode(ctx, "ei-frames", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], processorOptions: { frame: frame } });
        var mute = ctx.createGain(); mute.gain.value = 0;       // the graph is only pulled if it reaches the output
        src.connect(node); node.connect(mute); mute.connect(ctx.destination);
        var track = stream.getAudioTracks()[0];
        var m = { stream: stream, ctx: ctx, node: node, frame: frame, rate: ctx.sampleRate, frameMs: frame / ctx.sampleRate * 1000, label: track ? track.label : "" };
        node.port.onmessage = function(e){ onFrame(new Float32Array(e.data)); };
        return m;
      }).catch(undo);
    });
  }

  function closeMic(){
    if(!mic) return;
    try{ mic.node.port.onmessage = null; mic.node.disconnect(); }catch(e){}
    mic.stream.getTracks().forEach(function(t){ t.stop(); });
    try{ mic.ctx.close(); }catch(e){}
    mic = null;
  }

  /* ---------------- one reading ---------------- */
  function start(){
    var script = $("scScript").value, order = $("scOrder").value, items = buildItems(script, order);
    if(!items.length || !model) return;
    $("scStart").disabled = true;
    $("scScriptNote").textContent = "Opening the microphone…";
    openMic().then(function(m){
      mic = m;
      run = { items: items, script: script, order: order, room: $("scRoom").value.trim(), at: 0, again: 0, discarded: [], taken: [],
              ep: P.makeEndpointer({ frameMs: m.frameMs, hangMs: ENDPOINT.hangMs, capMs: ENDPOINT.capMs, waitMs: ENDPOINT.waitMs, holdoffMs: ENDPOINT.holdoffMs }),
              audio: { rate: m.rate, label: m.label }, listWords: nonsenseWords(), cur: null, token: 0, startedAt: new Date().toISOString(), savedCount: 0 };
      $("scScriptNote").classList.remove("scErr");
      $("scSetup").hidden = true; $("scModel").hidden = true; $("scRun").hidden = false; $("scDone").hidden = true;
      showDevice();
      // The microphone's first moments can click; let it settle before the first word.
      $("scCount").textContent = "";
      $("scWord").textContent = "…";
      $("scStatus").textContent = "Getting the microphone ready…";
      $("scVerdict").hidden = true; $("scAsk").hidden = true;
      var r = run;
      setTimeout(function(){ if(run === r && !r.cur) beginItem(); }, 700);
    }).catch(function(e){
      $("scStart").disabled = false;
      $("scScriptNote").textContent = "The microphone did not open. " + errText(e);
      $("scScriptNote").classList.add("scErr");
      closeMic();
    });
  }

  function beginItem(){
    var it = run.items[run.at];
    run.cur = { n: run.at, target: it.target, script: it.script, asked: it.asked, again: run.again, discarded: run.discarded,
                token: ++run.token, phase: "listening", frames: [], manual: false, result: null };
    run.ep.reset();
    $("scCount").textContent = (run.at + 1) + " / " + run.items.length + "  ·  " + (it.script === "right" ? "read it as written" : "misread it on purpose");
    $("scWord").textContent = it.target;
    $("scAsk").hidden = it.script === "right";
    if(it.asked){ $("scAskSay").textContent = it.asked.say || ""; $("scAskHow").textContent = it.asked.how || ""; }
    $("scVerdict").hidden = true;
    $("scStatus").textContent = "Listening… read the word.";
    $("scStop").disabled = false;
    $("scNext").disabled = true;
    showTally();
  }

  function meter(level){
    var full = 0.2;
    $("scLevel").style.width = Math.min(100, level / full * 100) + "%";
    if(run) $("scThr").style.left = Math.min(100, run.ep.threshold() / full * 100) + "%";
  }

  function onFrame(f){
    var level = P.rms(f);
    if(!$("scRun").hidden) meter(level);
    var cur = run && run.cur;
    if(!cur || cur.phase !== "listening") return;
    cur.frames.push(f);
    var before = run.ep.phase(), after = run.ep.push(level);
    if(after === "speech" && before !== "speech") $("scStatus").textContent = "Hearing you…";
    else if(after === "wait" && before === "speech") $("scStatus").textContent = "Listening… read the word.";
    if(after === "done") settle(cur);
  }

  function stopListening(){
    var cur = run && run.cur;
    if(!cur || cur.phase !== "listening") return;
    cur.manual = true;
    run.ep.stop();
    settle(cur);
  }

  // The word is over (the endpointer said so, or Stop was pressed): cut
  // the clip, prepare it, and ask the model.
  function settle(cur){
    cur.phase = "working";
    $("scStop").disabled = true;
    var ep = run.ep, span = ep.span(), reason = ep.reason(), rate = mic.rate;
    var all = new Float32Array(cur.frames.length * mic.frame);
    cur.frames.forEach(function(f, i){ all.set(f, i * mic.frame); });
    var res = { n: cur.n, target: cur.target, script: cur.script, asked: cur.asked, again: cur.again, discarded: cur.discarded.slice(),
                verdict: null, accepted: null, correct: null, margin: null, targetLL: null, best: null, greedy: null, phones: null, competitors: null,
                stopReason: cur.manual ? "stopped" : reason, speech: span, noSpeechDetected: !span,
                rawMs: rnd(all.length / rate * 1000, 1), clipMs: null, prepMs: null, inferMs: null, frames: null, error: null };
    cur.result = res;
    // Waited the whole time and heard nothing: no verdict, no model run.
    if(!span && !cur.manual){ res.verdict = "no-speech"; return shown(cur); }
    var r = P.clipRange(all.length, rate, span, PAD_MS, FALLBACK_MS);
    var seg = all.subarray(r.from, r.to);
    res.clipMs = rnd(seg.length / rate * 1000, 1);
    if(res.clipMs < MIN_CLIP_MS){ res.verdict = "too-short"; return shown(cur); }
    $("scStatus").textContent = "Heard you. Working…";
    // Let the status line paint before the model takes the thread.
    setTimeout(function(){
      var t0 = performance.now(), x = P.normalize(P.resample(seg, rate, P.SAMPLE_RATE)), t1 = performance.now();
      res.prepMs = Math.round((t1 - t0) * 10) / 10;
      infer(model, x).then(function(o){
        res.inferMs = ms(t1);
        return o;
      }).then(function(o){
        var lp = P.logSoftmax(o.logits, o.T, o.V), s = P.score(lp, o.T, o.V, cur.target, run.listWords);
        res.frames = o.T;
        if(!s) throw new Error("Cannot judge the word " + cur.target);
        res.verdict = s.right ? "right" : "not-right";
        res.margin = rnd(s.margin); res.targetLL = rnd(s.ll);
        res.best = { word: s.best.word, kind: s.best.kind, ll: rnd(s.best.ll) };
        res.greedy = s.greedy; res.phones = s.phones;
        res.competitors = s.competitors.map(function(c){ return { word: c.word, kind: c.kind, ll: rnd(c.ll) }; });
      }).catch(function(e){ res.verdict = "error"; res.error = errText(e); }).then(function(){
        if(run && run.cur === cur) shown(cur);
      });
    }, 30);
  }

  function shown(cur){
    var res = cur.result;
    if(res.verdict === "right" || res.verdict === "not-right"){
      res.accepted = res.verdict === "right";
      res.correct = cur.script === "right" ? res.accepted : !res.accepted;
    }
    cur.phase = "shown";
    $("scNext").disabled = false;
    $("scNext").textContent = run.at + 1 >= run.items.length ? "Finish ▸" : "Next ▸";
    var box = $("scVerdict"), big = $("scVerdictBig");
    box.className = "scVerdict";
    if(res.verdict === "right" || res.verdict === "not-right"){
      box.className = "scVerdict " + (res.accepted ? "yes" : "no");
      big.textContent = res.accepted ? "Right ✓" : "Not right ✗";
      var key = cur.script === "right" ? (res.accepted ? "as it should be" : "a false reject: this was read right") : (res.accepted ? "a false accept: this was read wrong" : "as it should be");
      $("scStatus").textContent = "Read " + (cur.script === "right" ? "right" : "wrong on purpose") + ". Verdict: " + (res.accepted ? "right" : "not right") + ", " + key + ".";
      $("scMargin").textContent = (res.margin > 0 ? "+" : "") + res.margin.toFixed(2) + "  (right if above " + P.MARGIN + ")";
      $("scBest").textContent = res.best.word + (res.best.kind === "vowel" ? " (another vowel)" : " (on the list)");
      $("scGreedy").textContent = res.greedy.join(" ") || "(nothing)";
      $("scPhones").textContent = res.phones.join(" ");
      $("scMs").textContent = msText(res.inferMs) + "  (+ " + msText(res.prepMs) + " to prepare)";
      $("scClip").textContent = secs(res.clipMs) + " of " + secs(res.rawMs) + " heard" + (res.noSpeechDetected ? ". Speech was not found; the last " + FALLBACK_MS / 1000 + " s were judged." : "");
      var t = $("scComps");
      t.textContent = "";
      [{ word: res.target, kind: "target", ll: res.targetLL }].concat(res.competitors).forEach(function(c){
        var tr = document.createElement("tr"), a = document.createElement("td"), b = document.createElement("td"), d = document.createElement("td");
        a.textContent = c.word; b.textContent = c.kind === "vowel" ? "other vowel" : c.kind === "list" ? "on the list" : "the word";
        d.textContent = c.ll.toFixed(2);
        tr.appendChild(a); tr.appendChild(b); tr.appendChild(d); t.appendChild(tr);
      });
      box.hidden = false;
    } else {
      box.hidden = true;
      $("scStatus").textContent = res.verdict === "no-speech" ? "Heard nothing. Press A to try again, or Enter for the next word."
        : res.verdict === "too-short" ? "That was too short to judge. Press A to try again."
        : "Something went wrong: " + res.error;
      $("scStatus").classList.toggle("scErr", res.verdict === "error");
    }
    if(res.verdict !== "error") $("scStatus").classList.remove("scErr");
    showTally();
  }

  function tally(){
    var t = { right: { n: 0, ok: 0, none: 0 }, wrong: { n: 0, ok: 0, none: 0 } };
    run.taken.concat(run.cur && run.cur.phase === "shown" && run.taken.indexOf(run.cur.result) < 0 ? [run.cur.result] : []).forEach(function(r){
      var k = t[r.script]; if(!k) return;
      if(r.accepted === null){ k.none++; return; }
      k.n++; if(r.accepted) k.ok++;
    });
    return t;
  }

  function showTally(){
    if(!run) return;
    var t = tally();
    $("scTally").textContent = "So far: right reads accepted " + t.right.ok + " of " + t.right.n + (t.right.none ? " (" + t.right.none + " not judged)" : "") +
      "  ·  wrong reads accepted " + t.wrong.ok + " of " + t.wrong.n + (t.wrong.none ? " (" + t.wrong.none + " not judged)" : "") + ".";
    $("scDlRow").hidden = !run.taken.length;
  }

  function next(){
    var cur = run && run.cur;
    if(!cur || cur.phase !== "shown") return;
    run.taken.push(cur.result);
    run.at++; run.again = 0; run.discarded = [];
    run.cur = null;
    if(run.at >= run.items.length) finish(); else beginItem();
  }

  function again(){
    var cur = run && run.cur;
    if(!cur || cur.phase === "working") return;
    if(cur.phase === "shown" && cur.result) run.discarded.push({ verdict: cur.result.verdict, margin: cur.result.margin });
    run.again++;
    run.cur = null;
    beginItem();
  }

  function finish(){
    if(!run) return;
    if(run.cur && run.cur.phase === "working") return;
    if(run.cur && run.cur.phase === "shown") run.taken.push(run.cur.result);
    run.cur = null;
    closeMic();
    var t = tally(), inf = run.taken.map(function(r){ return r.inferMs; }).filter(function(x){ return x !== null; });
    $("scRun").hidden = true; $("scDone").hidden = false;
    $("scSummary").textContent = run.taken.length + (run.taken.length === 1 ? " word" : " words") + " read. Right reads accepted: " + t.right.ok + " of " + t.right.n +
      (t.right.none ? " (" + t.right.none + " not judged)" : "") + ". Wrong reads accepted: " + t.wrong.ok + " of " + t.wrong.n +
      (t.wrong.none ? " (" + t.wrong.none + " not judged)" : "") + ". Model time per word: " +
      (inf.length ? "median " + msText(median(inf)) + ", slowest " + msText(Math.max.apply(null, inf)) : "–") + ".";
    showDevice();
  }

  /* ---------------- the results file ---------------- */
  function results(){
    var r = run;
    return {
      schema: SCHEMA,
      tool: "sound-check.html",
      recordedAt: r.startedAt,
      savedAt: new Date().toISOString(),
      listId: LIST_ID,
      script: r.script,
      order: r.order,
      room: r.room,
      model: { repo: M.repo, revision: M.revision, file: M.file, bytes: M.bytes, sha256: M.sha256, checksumMatched: !!(load && load.hashOk), license: M.license },
      verdictRule: { type: "forced choice", margin: P.MARGIN, rule: "right when ll(target) - max ll(competitor) > margin" },
      listening: { echoCancellation: true, noiseSuppression: true, endpoint: ENDPOINT, padMs: PAD_MS, fallbackMs: FALLBACK_MS, minClipMs: MIN_CLIP_MS },
      device: device(),
      runtime: runtime(),
      timings: load ? { cachedModel: load.cached, downloadMs: load.downloadMs, cacheReadMs: load.cacheReadMs, checkMs: load.hashMs, startMs: load.loadMs, firstRunMs: load.warmupMs, cacheError: load.cacheError } : null,
      items: r.taken.concat(r.cur && r.cur.phase === "shown" && r.taken.indexOf(r.cur.result) < 0 ? [r.cur.result] : [])
    };
  }

  function saveResults(){
    if(!run) return;
    var d = results(), stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 13).replace("T", "-");
    var blob = new Blob([JSON.stringify(d, null, 1)], { type: "application/json" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "sound-check-" + LIST_ID + "-" + run.script + "-" + stamp + ".json";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function(){ URL.revokeObjectURL(a.href); }, 2000);
    run.savedCount = d.items.length;   // readings in this file; any taken after it are not saved
  }

  /* ---------------- start up ---------------- */
  function init(){
    showDevice();
    showForget();
    noteScript();
    if(!window.isSecureContext){
      $("scModelLog").textContent = "This page is not on a secure address (https or localhost), so the microphone and the file check will not work.";
      $("scModelLog").classList.add("scErr");
    }
    $("scLoad").addEventListener("click", loadModel);
    $("scForget").addEventListener("click", function(){
      $("scForget").disabled = true;
      forgetCopy().then(function(){ showForget(); $("scModelLog").textContent = model ? "The saved copy is gone. The model stays loaded until this page is closed." : "The saved copy is gone."; });
    });
    $("scScript").addEventListener("change", noteScript);
    $("scOrder").addEventListener("change", noteScript);
    $("scStart").addEventListener("click", start);
    $("scNext").addEventListener("click", next);
    $("scStop").addEventListener("click", stopListening);
    $("scAgain").addEventListener("click", again);
    $("scEnd").addEventListener("click", finish);
    $("scDownload").addEventListener("click", saveResults);
    $("scDownload2").addEventListener("click", saveResults);
    $("scRestart").addEventListener("click", function(){
      run = null;
      $("scDlRow").hidden = true;
      $("scDone").hidden = true; $("scSetup").hidden = false; $("scModel").hidden = false; $("scStart").disabled = !model;
      $("scScriptNote").classList.remove("scErr"); noteScript();
    });
    document.addEventListener("keydown", function(e){
      if(!run || $("scRun").hidden) return;
      if(e.target && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
      var cur = run.cur;
      if(e.key === "Enter"){
        // Enter moves things on: it ends listening, and then moves to the next word.
        // (preventDefault also keeps a focused button from being "clicked" a second time.)
        e.preventDefault();
        if(cur && cur.phase === "listening") stopListening(); else if(cur && cur.phase === "shown") next();
      } else if(e.key === "a" || e.key === "A"){ e.preventDefault(); again(); }
    });
    window.addEventListener("beforeunload", function(e){
      if(run && run.taken.length > run.savedCount){ e.preventDefault(); e.returnValue = ""; }
    });
  }

  EIAuth.ready().then(function(user){
    if(!user) return;
    EIAuth.unlock();
    if(!EIAuth.isTeacher()){ $("scDenied").hidden = false; return; }
    $("scApp").hidden = false;
    init();
  });
})();
