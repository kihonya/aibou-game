/* 『相棒』パイロット版：紙芝居UIとエンジン接続（素のJavaScript、外部依存なし） */
(function () {
  'use strict';
  var E = window.AibouEngine;
  var SAVE_KEY = 'aibou-save-v2';       // セーブ形式 版2 用の保存キー
  var LEGACY_KEY = 'aibou-save-v1';     // 版1（試作）の保存キー。引き継がず退避する
  var BACKUP_KEY = 'aibou-save-backup';
  /* 幕間トリビアの既読ストアは、セーブとは別のキーで持つ（セーブ形式を変えないため）。
   * セーブ移行コードにも含まれない、端末内だけの記録。 */
  var TRIVIA_KEY = 'aibou-trivia-v1';
  /* 全文ログ（時代クリア後に自分の選んだ道を読み返す記録）も、セーブとは別の
   * キーで持つ端末内の記録。セーブ形式（版2）・移行コードには含めない。 */
  var LOG_KEY = 'aibou-log-v1';
  /* 読み終えた時代の記録（時代選択＝読み直しの解放判定）も、セーブとは別の
   * キーで持つ端末内の記録。現在位置ではなく「一度でも読み終えたか」で判定し、
   * セーブ形式（版2）・移行コードには含めない。 */
  var PROGRESS_KEY = 'aibou-progress-v1';
  var TRIVIA_FILES = ['scenario/trivia1.json', 'scenario/trivia2.json', 'scenario/trivia3.json', 'scenario/trivia4.json']; // scenario/ 配下＝SWのネットワーク優先の対象
  var SCENARIO_FILES = ['scenario/era1.json', 'scenario/era2.json', 'scenario/era3.json', 'scenario/era4.json']; // 時代ごとのシナリオ（連載で増える）

  var scenario = null;   // 現在の時代のシナリオ
  var scenarios = {};    // era -> シナリオ（読み込めたものだけ）
  var scenes = {};       // 全時代ぶんの場面（場面IDは時代プレフィックスで一意）
  var state = null;
  var currentScene = null;
  var logLines = [];   // 読み返し用：表示した行の履歴（セーブには含めない）
  var lastLogKey = '';
  var afterNamingKeys = {}; // '時代:場面ID' -> true。正式な命名より後ろの場面（話者名の切り替え対象）
  var triviaList = []; // 読み込めた幕間トリビアのデータ
  var triviaStore = E.createTriviaStore();
  var logStore = E.createLogStore(); // 全文ログ（自分の選んだ道の記録）
  var progressStore = E.createProgressStore(); // 読み終えた時代の記録（時代選択の解放判定）
  var pendingReplayEra = null; // 読み直しの確認モーダルで対象になっている時代
  var pendingInterlude = null; // 案内表示中のトリビア
  var endNoticeShown = false; // 最終場面のシステム案内をこの場面訪問で出したか

  var el = {};
  ['art', 'who', 'text', 'tap-hint', 'choices', 'naming', 'naming-candidates', 'naming-input',
   'naming-free-btn', 'stage', 'p-tech', 'p-funds', 'p-resources', 'position',
   'interlude', 'interlude-text', 'btn-interlude-read', 'btn-interlude-later',
   'sysnote', 'btn-sysnote-close',
   'era-next', 'era-next-text', 'btn-era-next',
   'modal-trivia', 'trivia-title', 'trivia-body',
   'modal-fulllog', 'fulllog-title', 'fulllog-body',
   'modal-record', 'modal-transfer', 'record-body', 'modal-log', 'log-body',
   'modal-era-confirm', 'era-confirm-text', 'btn-era-confirm-yes',
   'modal-howto',
   'btn-record', 'btn-transfer', 'btn-restart', 'btn-log', 'btn-howto',
   'btn-export-file', 'btn-export-code', 'export-code',
   'import-code', 'btn-import-code', 'btn-import-file', 'import-file',
   'transfer-msg', 'update-banner'].forEach(function (id) {
    el[id] = document.getElementById(id);
  });

  /* ---- 挿絵プレースホルダ（本番の挿絵は後工程で制作。ここはインラインSVG） ---- */
  function artSVG(kind, label) {
    var shapes = {
      sputnik: '<circle cx="200" cy="105" r="26" fill="#ffc857"/><rect x="120" y="98" width="52" height="10" fill="#a9b6cc" transform="rotate(-18 146 103)"/><rect x="228" y="98" width="52" height="10" fill="#a9b6cc" transform="rotate(-18 254 103)"/><circle cx="70" cy="40" r="2" fill="#fff"/><circle cx="320" cy="60" r="2" fill="#fff"/><circle cx="290" cy="30" r="2" fill="#fff"/>',
      calcroom: '<rect x="90" y="60" width="220" height="110" rx="6" fill="#33456b"/><rect x="105" y="75" width="60" height="40" fill="#101828"/><rect x="180" y="75" width="60" height="40" fill="#101828"/><circle cx="120" cy="140" r="6" fill="#ffc857"/><circle cx="145" cy="140" r="6" fill="#a9b6cc"/><circle cx="170" cy="140" r="6" fill="#a9b6cc"/><rect x="255" y="75" width="40" height="80" fill="#101828"/>',
      gagarin: '<circle cx="200" cy="95" r="52" fill="#3f6fb5"/><path d="M160 70 Q200 40 245 68" stroke="#7fb2e5" stroke-width="6" fill="none"/><circle cx="330" cy="45" r="3" fill="#fff"/><circle cx="60" cy="60" r="2" fill="#fff"/>',
      mainframe: '<rect x="110" y="45" width="180" height="140" rx="8" fill="#33456b"/><rect x="128" y="62" width="144" height="52" fill="#0b1220"/><text x="200" y="95" font-size="17" fill="#7fe0a8" text-anchor="middle" font-family="monospace">ｹｲｻﾝﾁｭｳ…</text><circle cx="140" cy="140" r="7" fill="#ffc857"/><circle cx="168" cy="140" r="7" fill="#a9b6cc"/><circle cx="196" cy="140" r="7" fill="#a9b6cc"/><rect x="230" y="128" width="42" height="24" fill="#0b1220"/>',
      launchpad: '<path d="M200 30 L222 120 L178 120 Z" fill="#a9b6cc"/><rect x="186" y="120" width="28" height="50" fill="#7c8dab"/><path d="M192 170 Q200 205 208 170 Z" fill="#ffc857"/><rect x="90" y="168" width="220" height="8" fill="#33456b"/>',
      moon: '<circle cx="200" cy="110" r="62" fill="#cfd6e4"/><circle cx="175" cy="90" r="12" fill="#aeb8cc"/><circle cx="225" cy="130" r="9" fill="#aeb8cc"/><rect x="196" y="52" width="4" height="26" fill="#7c8dab"/><path d="M200 52 L224 58 L200 64 Z" fill="#ffc857"/>',
      record: '<rect x="130" y="45" width="140" height="150" rx="6" fill="#e8ecf4"/><rect x="148" y="70" width="104" height="8" fill="#7c8dab"/><rect x="148" y="92" width="104" height="8" fill="#7c8dab"/><rect x="148" y="114" width="80" height="8" fill="#7c8dab"/><rect x="148" y="146" width="104" height="8" fill="#ffc857"/>'
    };
    var inner = shapes[kind] || shapes.record;
    return '<svg viewBox="0 0 400 225" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="' + label + '">' +
      '<rect width="400" height="225" fill="#141f38"/>' + inner +
      '<text x="200" y="212" font-size="11" fill="#a9b6cc" text-anchor="middle">挿絵プレースホルダ：' + label + '</text></svg>';
  }

  /* ---- 本番挿絵：場面に img があればその画像、無ければプレースホルダ ---- */
  var preloadedArt = {};
  function showArt(sc) {
    if (sc.img) {
      el.art.innerHTML = '<img src="' + escapeHtml(sc.img) + '" alt="" ' +
        'style="width:100%;height:100%;object-fit:cover;display:block">';
    } else {
      el.art.innerHTML = artSVG(sc.art, scenario.title);
    }
  }
  /* 次の場面（next と選択肢の行き先）の画像を先読みして、切り替えを滑らかにする */
  function preloadNextArt(sc) {
    var targets = [];
    if (sc.next) targets.push(sc.next);
    (sc.choices || []).forEach(function (c) { targets.push(c.next); });
    targets.forEach(function (id) {
      var n = sceneById(id);
      if (n && n.img && !preloadedArt[n.img]) {
        preloadedArt[n.img] = true;
        var im = new Image();
        im.src = n.img;
      }
    });
  }

  /* ---- セーブ ---- */
  function save() {
    state.updatedAt = new Date().toISOString();
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) { /* 保存不可環境では黙って続行 */ }
  }
  function backupCurrent() {
    try {
      var cur = localStorage.getItem(SAVE_KEY);
      if (cur) localStorage.setItem(BACKUP_KEY, cur);
    } catch (e) {}
  }
  function load() {
    // 版1（試作）のセーブが残っていたら、引き継がず予備枠へ退避して消す（企画書10節）
    try {
      var legacy = localStorage.getItem(LEGACY_KEY);
      if (legacy) {
        localStorage.setItem(BACKUP_KEY, legacy);
        localStorage.removeItem(LEGACY_KEY);
      }
    } catch (e) {}
    var raw = null;
    try { raw = localStorage.getItem(SAVE_KEY); } catch (e) {}
    if (!raw) return null;
    var parsed;
    try { parsed = JSON.parse(raw); } catch (e) {
      backupCurrent(); // 破損したセーブは、上書きする前に必ず退避する
      return null;
    }
    var res = E.migrateSave(parsed);
    if (!res.ok) {
      backupCurrent(); // 変換できないセーブも、上書きする前に必ず退避する
      return null;
    }
    return res.state;
  }

  /* ---- 幕間トリビアの既読ストア（セーブとは別キー。壊れていたら初期化して続行） ---- */
  function loadTriviaStore() {
    var raw = null;
    try { raw = localStorage.getItem(TRIVIA_KEY); } catch (e) {}
    if (!raw) return E.createTriviaStore();
    try { return E.sanitizeTriviaStore(JSON.parse(raw)); }
    catch (e) { return E.createTriviaStore(); }
  }
  function saveTriviaStore() {
    try { localStorage.setItem(TRIVIA_KEY, JSON.stringify(triviaStore)); } catch (e) {}
  }
  /* ---- 全文ログストア（セーブとは別キー。壊れていたら初期化して続行） ---- */
  function loadLogStore() {
    var raw = null;
    try { raw = localStorage.getItem(LOG_KEY); } catch (e) {}
    if (!raw) return E.createLogStore();
    try { return E.sanitizeLogStore(JSON.parse(raw)); }
    catch (e) { return E.createLogStore(); }
  }
  function saveLogStore() {
    try { localStorage.setItem(LOG_KEY, JSON.stringify(logStore)); } catch (e) {}
  }
  /* ---- 読み終えた時代の記録ストア（セーブとは別キー。壊れていたら初期化して続行） ---- */
  function loadProgressStore() {
    var raw = null;
    try { raw = localStorage.getItem(PROGRESS_KEY); } catch (e) {}
    if (!raw) return E.createProgressStore();
    try { return E.sanitizeProgressStore(JSON.parse(raw)); }
    catch (e) { return E.createProgressStore(); }
  }
  function saveProgressStore() {
    try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(progressStore)); } catch (e) {}
  }
  /* 場面ID（e1_05_02 形式）から時代番号を導出する（updatePosition と同じ流儀） */
  function eraOfScene(id) {
    var m = /^e(\d+)_/.exec(id || '');
    return m ? parseInt(m[1], 10) : (state ? state.era : 1);
  }

  function triviaForScene(sceneId) {
    for (var i = 0; i < triviaList.length; i++) {
      if (triviaList[i].afterScene === sceneId) return triviaList[i];
    }
    return null;
  }

  /* ---- 表示 ---- */
  function renderParams(changed) {
    var map = { tech: el['p-tech'], funds: el['p-funds'], resources: el['p-resources'] };
    Object.keys(map).forEach(function (k) {
      var box = map[k];
      var v = box.querySelector('.v');
      var before = v.textContent;
      v.textContent = state.params[k];
      box.classList.toggle('low', k === 'funds' && E.isFundsLow(state));
      if (changed && changed[k] && before !== String(state.params[k])) {
        v.classList.remove('changed');
        void v.offsetWidth;
        v.classList.add('changed');
        setTimeout(function () { v.classList.remove('changed'); }, 500);
      }
    });
  }

  function sceneById(id) { return scenes[id] || null; }

  /* 現在の state が属する時代のシナリオを、表示・記録用の scenario に合わせる。
   * セーブ読み込み／移行で時代が変わったときに呼ぶ（時代2の途中のセーブで
   * 再訪した読者が、時代1のシナリオ前提に戻されないようにするため）。 */
  function syncScenarioToState() {
    if (state && scenarios[state.era]) scenario = scenarios[state.era];
  }

  /* 正式な命名（kind: 'name'）より後ろの場面の一覧を作る。
   * 命名のある時代では、その命名場面より後ろの場面（engine.js の
   * scenesAfterNaming）。命名より後の時代は全場面が対象になる。
   * この一覧にある場面では、本文の話者「支援」を選んだ名前で表示する。 */
  function buildAfterNamingKeys() {
    afterNamingKeys = {};
    var namingEra = null;
    Object.keys(scenarios).forEach(function (k) {
      var sc = scenarios[k];
      var has = sc.scenes.some(function (s) { return s.type === 'naming' && s.kind === 'name'; });
      if (has && (namingEra === null || sc.era < namingEra)) namingEra = sc.era;
    });
    if (namingEra === null) return;
    Object.keys(scenarios).forEach(function (k) {
      var sc = scenarios[k];
      if (sc.era < namingEra) return;
      var after = (sc.era === namingEra) ? E.scenesAfterNaming(sc) : null;
      sc.scenes.forEach(function (s) {
        if (sc.era > namingEra || (after && after[s.id])) {
          afterNamingKeys[sc.era + ':' + s.id] = true;
        }
      });
    });
  }

  function gotoScene(id) {
    var sc = sceneById(id);
    if (!sc) { // 今いる場面が無くなっていたらチェックポイントへ戻る（企画書10節）
      sc = sceneById(state.checkpoint) || sceneById(scenario.start);
      id = sc.id;
    }
    state.sceneId = id;
    state.lineIndex = 0;
    if (sc.checkpoint) state.checkpoint = id;
    currentScene = sc;
    updatePosition(sc);
    showArt(sc);
    preloadNextArt(sc);
    el.choices.style.display = 'none';
    el.naming.style.display = 'none';
    el.interlude.style.display = 'none';
    pendingInterlude = null;
    el.sysnote.style.display = 'none';
    el['era-next'].style.display = 'none';
    endNoticeShown = false;
    el['tap-hint'].style.visibility = 'visible';
    if (sc.type === 'naming') E.addPartner(state, scenario.era, scenario.partnerRole);
    // 場面に入った時点で立つフラグ（時代3 第8話のトークン恒久低下など）。
    // 何度入り直しても同じ結果になる（フラグを立てるだけ）ので冪等。
    if (sc.setFlags) E.applyEffects(state, { flags: sc.setFlags });
    renderLine();
    save();
  }

  /* 現在位置：場面ID（e1_05_02 形式）から話番号を導出して常時表示する */
  function updatePosition(sc) {
    var m = /^e(\d+)_(\d+)_/.exec(sc.id);
    if (m) {
      el.position.textContent = '時代' + parseInt(m[1], 10) + ' 第' + parseInt(m[2], 10) + '話';
    } else {
      el.position.textContent = '';
    }
  }

  function renderLine() {
    var sc = currentScene;
    var line = sc.lines[state.lineIndex];
    if (!line) { finishScene(); return; }
    var text = E.pickAiLine(line, state);
    // 命名より後ろの場面では、話者「支援」を選んだ名前で表示する
    // （engine.js の resolveSpeaker。表示・履歴・全文ログで同じ名前を使う）
    var who = E.resolveSpeaker(state, line.who || '',
      !!afterNamingKeys[eraOfScene(sc.id) + ':' + sc.id]);
    el.who.textContent = who;
    el.text.textContent = text;
    // 読み返し用に履歴へ貯める（同じ行の再表示は重ねない）
    var key = sc.id + ':' + state.lineIndex;
    if (key !== lastLogKey) {
      lastLogKey = key;
      logLines.push({ who: who, text: text });
      // 全文ログ（端末内に残る記録）にも同じ行を貯める。中断・再開で場面の頭から
      // 表示し直しても、記録側のキーで二重記録を防ぐ（engine.js の logAppendLine）
      E.logAppendLine(logStore, eraOfScene(sc.id), key, who, text);
      saveLogStore();
    }
  }

  function showLog() {
    if (!logLines.length) {
      el['log-body'].innerHTML = '<p>まだ表示した文章がありません。</p>';
    } else {
      el['log-body'].innerHTML = logLines.map(function (l) {
        return '<p>' + (l.who ? '<span class="log-who">' + escapeHtml(l.who) + '</span><br>' : '') +
          escapeHtml(l.text) + '</p>';
      }).join('');
    }
    el['modal-log'].classList.add('open');
  }

  function advance() {
    if (el.choices.style.display !== 'none' || el.naming.style.display !== 'none' ||
        el.interlude.style.display !== 'none' || el.sysnote.style.display !== 'none' ||
        el['era-next'].style.display !== 'none') return;
    state.lineIndex++;
    if (state.lineIndex < currentScene.lines.length) {
      renderLine();
      save();
    } else {
      finishScene();
    }
  }

  function finishScene() {
    var sc = currentScene;
    if (sc.type === 'naming') { showNaming(sc); return; }
    if (sc.choices && sc.choices.length) { showChoices(sc); return; }
    if (sc.next) { gotoScene(sc.next); return; }
    handleEndScene(sc); // end場面
  }

  /* 時代の最終場面を読み終えたら：システム案内を出し、幕間トリビアを解放（初回だけ案内も出す）。
   * 次の時代のシナリオが読み込めていれば、続けて「次の時代へ進む」導線も出す（自動では進まない）。 */
  function handleEndScene(sc) {
    el['tap-hint'].style.visibility = 'hidden';
    // 時代を読み終えたので、全文ログをこの時代の分として確定させる
    // （再プレイの完走では最新の完走分に置き換わる。logFinalizeEra は冪等）
    E.logFinalizeEra(logStore, eraOfScene(sc.id), scenario.title);
    saveLogStore();
    // 読み終えた記録も残す（時代選択＝読み直しの解放判定。現在位置ではなく
    // 「一度でも読み終えたか」で持つため、読み直しで巻き戻っても消えない）
    E.markEraFinished(progressStore, eraOfScene(sc.id));
    saveProgressStore();
    showSysNote();
    var tr = triviaForScene(sc.id);
    if (tr) {
      E.unlockTrivia(triviaStore, tr.id);
      if (!E.isTriviaPresented(triviaStore, tr.id)) {
        E.markTriviaPresented(triviaStore, tr.id);
        saveTriviaStore();
        showInterlude(tr);
      } else {
        saveTriviaStore();
      }
    }
    showEraNext();
  }

  /* 次の時代がある場合だけ、その時代へのボタンを出す */
  function showEraNext() {
    var next = scenarios[state.era + 1];
    if (!next) return;
    el['era-next-text'].textContent = '時代' + state.era + 'は、ここまでです。' +
      '次の時代「' + next.title + '」が始まります。記録と数字は、そのまま引き継がれます。';
    el['era-next'].style.display = 'flex';
    el['btn-era-next'].textContent = '時代' + next.era + 'へ進む';
  }

  /* 時代の切り替わり：state は保ったまま次の時代へ（パラメータ・名前は引き継ぎ、
   * 資金は新時代の開始予算として下限まで補充される。engine.js の advanceEra を参照） */
  function advanceToNextEra() {
    var next = scenarios[state.era + 1];
    if (!next) return;
    // 時代の切り替わりでも、前の時代の全文ログを確定させてから進む
    // （通常は最終場面で確定済みで、これは保険。logFinalizeEra は冪等）
    E.logFinalizeEra(logStore, state.era, scenario.title);
    saveLogStore();
    E.markEraFinished(progressStore, state.era); // 読み終えた記録も同様に保険で残す
    saveProgressStore();
    E.advanceEra(state, next.era, next.start, next.partnerRole);
    scenario = next;
    el['era-next'].style.display = 'none';
    el.sysnote.style.display = 'none';
    renderParams(null);
    gotoScene(next.start);
  }

  /* 最終場面の締めに、ゲーム機能の案内をシステム表示として出す（本文の外。M9対応）。
   * 場面を訪れるたびに1回だけ出し、閉じた後のタップで出し直さない。 */
  function showSysNote() {
    if (endNoticeShown) return;
    endNoticeShown = true;
    el.sysnote.style.display = 'flex';
  }

  function showInterlude(tr) {
    pendingInterlude = tr;
    el['interlude-text'].innerHTML = '時代' + tr.afterEra + 'を読み終えました。' +
      '<strong>幕間トリビア 第' + tr.no + '回「' + escapeHtml(tr.title) + '」</strong>を' +
      '開拓記録に加えました。';
    el.interlude.style.display = 'flex';
  }

  function showTrivia(id) {
    var tr = null;
    triviaList.forEach(function (t) { if (t.id === id) tr = t; });
    if (!tr) return;
    E.markTriviaRead(triviaStore, tr.id);
    saveTriviaStore();
    el['trivia-title'].textContent = '幕間トリビア 第' + tr.no + '回「' + tr.title + '」';
    el['trivia-body'].innerHTML = tr.lines.map(function (l) {
      return '<p>' + (l.who ? '<span class="trivia-who">' + escapeHtml(l.who) + '</span><br>' : '') +
        escapeHtml(l.text) + '</p>';
    }).join('');
    el['modal-trivia'].classList.add('open');
  }

  /* 全文ログの閲覧：確定済みの記録を、歩いた順にそのまま通して表示する */
  function showFullLog(era) {
    var entry = E.getEraLog(logStore, era);
    if (!entry) return;
    var title = entry.title || (scenarios[era] ? scenarios[era].title : '');
    el['fulllog-title'].textContent = '時代' + era + '「' + eraShortTitle(era, title) + '」全文ログ';
    el['fulllog-body'].innerHTML = entry.entries.map(function (e) {
      if (typeof e.choice === 'string') {
        return '<p class="log-choice">▶ ' + escapeHtml(e.choice) + '</p>';
      }
      return '<p>' + (e.who ? '<span class="log-who">' + escapeHtml(e.who) + '</span><br>' : '') +
        escapeHtml(e.text) + '</p>';
    }).join('');
    el['modal-fulllog'].classList.add('open');
  }

  function effectHint(effects) {
    if (!effects) return '';
    effects = E.effectiveEffects(state, effects); // トークン割引後の数字を表示する（実際の適用と一致させる）
    var names = { tech: '技術', funds: '資金', resources: '資源' };
    var parts = [];
    Object.keys(names).forEach(function (k) {
      if (effects[k]) parts.push(names[k] + (effects[k] > 0 ? '+' : '') + effects[k]);
    });
    if (effects.flags) parts.push('記録に変化');
    return parts.join(' ／ ');
  }

  function showChoices(sc) {
    el['tap-hint'].style.visibility = 'hidden';
    var box = el.choices;
    box.innerHTML = '';
    sc.choices.forEach(function (ch, idx) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'choice';
      var html = (ch.recommend ? '<span class="rec">おすすめ </span>' : '') + escapeHtml(ch.label);
      var hint = sc.hideEffects ? '' : effectHint(ch.effects); // hideEffects の場面では数字を出さない
      if (hint) html += '<small>' + hint + '</small>';
      b.innerHTML = html;
      b.addEventListener('click', function (ev) {
        ev.stopPropagation();
        E.applyEffects(state, ch.effects);
        renderParams(ch.effects || {});
        // 全文ログに「選んだ選択肢」を残す（選ばなかった分岐は残さない）
        E.logAppendChoice(logStore, eraOfScene(sc.id), sc.id + ':c' + idx, ch.label);
        saveLogStore();
        gotoScene(ch.next);
      });
      box.appendChild(b);
    });
    box.style.display = 'flex';
  }

  function showNaming(sc) {
    el['tap-hint'].style.visibility = 'hidden';
    var wrap = el['naming-candidates'];
    wrap.innerHTML = '';
    sc.candidates.forEach(function (name) {
      var b = document.createElement('button');
        b.type = 'button';
        b.className = 'choice';
      var note = (sc.candidateNotes && sc.candidateNotes[name]) || '';
      b.innerHTML = '「' + escapeHtml(name) + '」' + (note ? '<small>' + escapeHtml(note) + '</small>' : '');
      b.addEventListener('click', function (ev) { ev.stopPropagation(); decideName(name, sc); });
      wrap.appendChild(b);
    });
    el['naming-input'].value = '';
    el.naming.style.display = 'flex';
  }

  function decideName(name, sc) {
    name = (name || '').trim();
    if (!name) { alert('名前を入力してください'); return; }
    var past = E.checkReunion(state.names, name);
    var rec = E.addName(state, scenario.era, name, scenario.partnerRole, sc.kind);
    if (past && !rec.reunion) rec.reunion = true;
    // 全文ログに命名の決定も残す（自分の選んだ道の一部として）
    E.logAppendChoice(logStore, eraOfScene(sc.id), sc.id + ':name', '「' + name + '」と名付けた');
    saveLogStore();
    if (past) {
      alert('その名前は、時代' + past.era + 'で呼ばれていた名前です。\n（再会イベント：本編では特別な場面と回想話が開きます）');
    }
    save();
    gotoScene(sc.next);
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* 時代の題名データ（scenario.title）は先頭に「時代N 」を含む
   * （例：「時代1 黎明と月へ」）。表示側で「時代N」を前置する箇所では、
   * 題名側の先頭の「時代N 」を取り除いてから使い、「時代N」が二重に
   * 出ないようにする。題名データ自体は変更しない。 */
  function eraShortTitle(era, title) {
    var s = String(title == null ? '' : title);
    var prefix = '時代' + era;
    if (s.indexOf(prefix) === 0) {
      s = s.slice(prefix.length).replace(/^[ 　]+/, '');
    }
    return s;
  }

  /* ---- 開拓記録 ---- */
  function showRecord() {
    var p = state.params;
    var html = '<p style="color:var(--muted)">歴代の名前と歴代の相棒は、この記録で確かめられます。別の端末へ移るときは、画面下の「セーブ移行」から記録を持っていけます。</p>' +
      '<table>' +
      '<tr><th>現在の時代</th><td>時代' + state.era + '（' + escapeHtml(eraShortTitle(state.era, scenario.title)) + '）</td></tr>' +
      '<tr><th>技術</th><td>' + p.tech + '</td></tr>' +
      '<tr><th>資金</th><td>' + p.funds + (E.isFundsLow(state) ? '（不足気味：AIは省エネ文体）' : '') + '</td></tr>' +
      '<tr><th>資源</th><td>' + p.resources + '</td></tr></table>';
    html += '<h3>歴代の名前</h3>';
    if (!state.names.length) html += '<p>まだ名前はありません。</p>';
    else {
      html += '<table>';
      state.names.forEach(function (n) {
        html += '<tr><td>時代' + escapeHtml(String(n.era)) + '</td><td>「' + escapeHtml(n.name) + '」' +
          (n.kind === 'nickname' ? ' <span style="color:var(--accent)">愛称</span>' : '') +
          (n.reunion ? ' <span style="color:var(--accent)">再会</span>' : '') +
          '<br><small style="color:var(--muted)">' +
          (n.kind === 'nickname' ? '愛称を決めた人：' : '名付け：') + escapeHtml(n.by || '') + '</small></td></tr>';
      });
      html += '</table>';
    }
    html += '<h3>歴代の相棒（人間）</h3>';
    if (!state.partners.length) html += '<p>まだ記録がありません。</p>';
    else {
      html += '<table>';
      state.partners.forEach(function (pt) {
        html += '<tr><td>時代' + escapeHtml(String(pt.era)) + '</td><td>' + escapeHtml(pt.role) + '</td></tr>';
      });
      html += '</table>';
    }
    /* 時代を選ぶ：読み終えた時代は、ここから最初から読み直せる。
     * 判定は「一度でも読み終えたか」（progressStore）で行い、現在位置では
     * 行わない。まだ到達していない時代は選べない旨を出す。 */
    var eraNums = Object.keys(scenarios).map(function (k) { return parseInt(k, 10); })
      .sort(function (a, b) { return a - b; });
    html += '<h3>時代を選ぶ</h3>';
    eraNums.forEach(function (n) {
      var eraTitle = eraShortTitle(n, scenarios[n].title);
      if (E.isEraFinished(progressStore, n)) {
        html += '<button class="btn" data-replay="' + n + '" type="button">' +
          '時代' + n + '「' + escapeHtml(eraTitle) + '」を読み直す</button>';
        if (n === state.era) {
          html += '<p>時代' + n + 'は、いま読んでいる時代です。読み直すと、この時代の最初からになります。</p>';
        }
      } else if (n === state.era) {
        html += '<p>時代' + n + '「' + escapeHtml(eraTitle) + '」は、いま読んでいる時代です' +
          '（読み終えると、ここから読み直せるようになります）。</p>';
      } else {
        html += '<p>時代' + n + '「' + escapeHtml(eraTitle) + '」には、まだ到達していません。</p>';
      }
    });
    /* 幕間トリビア：解放済みのものだけ、読み返しの入り口を出す。
     * triviaList は読み込み完了順に積まれるため、表示時に回数の昇順へ
     * 並べ替える（ストア側の並びには依存しない）。 */
    var unlockedTrivia = triviaList.filter(function (t) { return E.isTriviaUnlocked(triviaStore, t.id); })
      .sort(function (a, b) { return a.no - b.no; });
    if (unlockedTrivia.length) {
      html += '<h3>幕間トリビア</h3>';
      unlockedTrivia.forEach(function (t) {
        html += '<button class="btn" data-trivia="' + escapeHtml(t.id) + '" type="button">' +
          '第' + t.no + '回「' + escapeHtml(t.title) + '」を読む' +
          (E.isTriviaRead(triviaStore, t.id) ? '' : '（未読）') + '</button>';
      });
    }
    /* 全文ログ：読み終えた時代は、自分の選んだ道を通して読み返せる。
     * 記録が無い時代は、その旨が分かる表示にする（この仕組みができる前に
     * 読み終えた時代は、記録が残っていないのが仕様として正しい）。 */
    html += '<h3>全文ログ（自分の選んだ道）</h3>';
    eraNums.forEach(function (n) {
      var entry = E.getEraLog(logStore, n);
      var eraTitle = eraShortTitle(n, scenarios[n].title);
      if (entry) {
        html += '<button class="btn" data-fulllog="' + n + '" type="button">' +
          '時代' + n + '「' + escapeHtml(eraTitle) + '」の全文ログを読む</button>';
      } else if (n < state.era) {
        html += '<p>時代' + n + '「' + escapeHtml(eraTitle) + '」の全文ログはありません' +
          '（この記録の仕組みができる前に読み終えた時代は、記録が残っていません）。</p>';
      } else {
        html += '<p>時代' + n + '「' + escapeHtml(eraTitle) + '」の全文ログはまだありません' +
          '（読み終えると、ここから読み返せます）。</p>';
      }
    });
    el['record-body'].innerHTML = html;
    el['record-body'].querySelectorAll('[data-trivia]').forEach(function (b) {
      b.addEventListener('click', function () {
        el['modal-record'].classList.remove('open');
        showTrivia(b.getAttribute('data-trivia'));
      });
    });
    el['record-body'].querySelectorAll('[data-fulllog]').forEach(function (b) {
      b.addEventListener('click', function () {
        el['modal-record'].classList.remove('open');
        showFullLog(parseInt(b.getAttribute('data-fulllog'), 10));
      });
    });
    el['record-body'].querySelectorAll('[data-replay]').forEach(function (b) {
      b.addEventListener('click', function () {
        var era = parseInt(b.getAttribute('data-replay'), 10);
        el['modal-record'].classList.remove('open');
        openEraConfirm(era);
      });
    });
    el['modal-record'].classList.add('open');
  }

  /* ---- 時代の読み直し ---- */
  /* 読み直しの開始前に確認を挟む：進行中の位置は置き換わるが、
   * 読み終えた記録・トリビア・全文ログは残ることを先に伝える。 */
  function openEraConfirm(era) {
    var target = scenarios[era];
    if (!target || !E.isEraFinished(progressStore, era)) return;
    pendingReplayEra = era;
    el['era-confirm-text'].textContent =
      '時代' + era + '「' + eraShortTitle(era, target.title) + '」を、最初から読み直します。' +
      'いま読んでいる途中の進行位置（時代' + state.era + '）は、読み直しに置き換わります。' +
      '読み終えた時代の記録・幕間トリビア・全文ログは、そのまま残ります。';
    el['modal-era-confirm'].classList.add('open');
  }

  /* 読み直しの開始：選んだ時代の最初の場面から、その時代の開始条件で始める
   * （パラメータの組み直しは engine.js の startEraReplay。命名も再プレイとして
   * 扱われ、選んだ名前は新しい記録になる）。 */
  function startEraReplay(era) {
    var target = scenarios[era];
    if (!target) return;
    E.logResetCurrent(logStore); saveLogStore(); // 進行中の全文ログは破棄（確定済みは残す）
    E.startEraReplay(state, era, target.start, target.partnerRole);
    scenario = target;
    logLines = []; lastLogKey = '';
    renderParams(null);
    gotoScene(target.start);
  }

  /* ---- セーブ移行 ---- */
  function showTransferMsg(msg) { el['transfer-msg'].textContent = msg; }

  function doImport(rawObjOrCode, isCode) {
    var res = isCode ? E.parseImport(rawObjOrCode) : E.migrateSave(rawObjOrCode);
    if (!res.ok && res.legacy) {
      // 旧版（試作）のセーブは引き継がない。退避してから初期状態で始める
      if (!window.confirm('旧版（試作）のセーブです。引き継げないため、今のセーブを退避して最初から始めます。よろしいですか？')) {
        showTransferMsg('読み込みをやめました。');
        return;
      }
      backupCurrent();
      scenario = scenarios[1] || scenario;
      state = E.createState(scenario.start);
      logLines = []; lastLogKey = '';
      E.logResetCurrent(logStore); saveLogStore(); // 進行中の全文ログは破棄（確定済みは残す）
      save();
      el['modal-transfer'].classList.remove('open');
      renderParams(null);
      gotoScene(state.sceneId);
      showTransferMsg('');
      alert('旧版のセーブは引き継げないため、最初から始めました（元のセーブは退避済みです）。');
      return;
    }
    if (!res.ok) { showTransferMsg('読み込めませんでした：' + res.error); return; }
    if (!window.confirm('今のセーブに上書きします。よろしいですか？')) {
      showTransferMsg('読み込みをやめました。');
      return;
    }
    backupCurrent(); // 上書き前に現行セーブを退避
    state = res.state;
    syncScenarioToState(); // 読み込んだセーブの時代にシナリオを合わせる
    logLines = []; lastLogKey = '';
    E.logResetCurrent(logStore); saveLogStore(); // 進行中の全文ログは破棄（確定済みは残す）
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) {}
    el['modal-transfer'].classList.remove('open');
    renderParams(null);
    gotoScene(state.sceneId);
    showTransferMsg('');
    alert('セーブを読み込みました。');
  }

  /* ---- 初期化 ---- */
  function init() {
    triviaStore = loadTriviaStore();
    logStore = loadLogStore();
    progressStore = loadProgressStore();
    // 幕間トリビアは本体とは別に読み込む（失敗してもゲームは続行する）
    TRIVIA_FILES.forEach(function (url) {
      fetch(url)
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (json) { if (json && json.id && Array.isArray(json.lines)) triviaList.push(json); })
        .catch(function () { /* トリビアが無くても本編は動く */ });
    });
    // 全時代のシナリオを読み込む（時代2以降が読めなくても時代1は遊べるよう、個別に許容する）
    Promise.all(SCENARIO_FILES.map(function (url) {
      return fetch(url)
        .then(function (r) { return r.ok ? r.json() : null; })
        .catch(function () { return null; });
    })).then(function (jsons) {
      jsons.forEach(function (json) {
        if (!json || !Array.isArray(json.scenes)) return;
        scenarios[json.era] = json;
        json.scenes.forEach(function (sc) { scenes[sc.id] = sc; });
      });
      if (!scenarios[1]) throw new Error('scenario load failed');
      buildAfterNamingKeys(); // 命名より後ろの場面の一覧（話者名の切り替え用）
      scenario = scenarios[1];
      var loaded = load();
      state = loaded || E.createState(scenario.start);
      syncScenarioToState(); // セーブが属する時代のシナリオで始める（時代2の途中のセーブを時代1へ戻さない）
      if (!sceneById(state.sceneId)) state.sceneId = state.checkpoint || scenario.start;
      if (!sceneById(state.sceneId)) state.sceneId = scenario.start;
      // 読み終えた記録の初期化：この仕組みより前に進めていたセーブでは、
      // 到達済みの時代を読み終えたものとして取り込む（既存の記録は消さない）
      E.mergeProgressFromState(progressStore, state);
      saveProgressStore();
      renderParams(null);
      gotoScene(state.sceneId);
    }).catch(function () {
      el.text.textContent = 'シナリオの読み込みに失敗しました。通信環境を確認して、もう一度開いてください。';
    });

    el.stage.addEventListener('click', function () { advance(); });
    // ダブルタップズーム対策の補助：ステージ上の dblclick 既定動作を抑える（CSS の touch-action と併用）
    el.stage.addEventListener('dblclick', function (ev) { ev.preventDefault(); });
    // キーボードでも場面送りできるようにする（Space／Enter／→／↓）
    document.addEventListener('keydown', function (ev) {
      if (ev.key !== ' ' && ev.key !== 'Enter' && ev.key !== 'ArrowRight' && ev.key !== 'ArrowDown') return;
      var t = ev.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'BUTTON')) return;
      if (document.querySelector('.modal.open')) return;
      if (!state || !currentScene) return;
      ev.preventDefault();
      advance();
    });
    el['btn-interlude-read'].addEventListener('click', function (ev) {
      ev.stopPropagation();
      var tr = pendingInterlude;
      el.interlude.style.display = 'none';
      pendingInterlude = null;
      if (tr) showTrivia(tr.id);
    });
    el['btn-interlude-later'].addEventListener('click', function (ev) {
      ev.stopPropagation();
      el.interlude.style.display = 'none';
      pendingInterlude = null;
    });
    el['btn-sysnote-close'].addEventListener('click', function (ev) {
      ev.stopPropagation();
      el.sysnote.style.display = 'none';
    });
    el['btn-era-next'].addEventListener('click', function (ev) {
      ev.stopPropagation();
      advanceToNextEra();
    });
    el['btn-era-confirm-yes'].addEventListener('click', function (ev) {
      ev.stopPropagation();
      el['modal-era-confirm'].classList.remove('open');
      if (pendingReplayEra !== null) {
        var era = pendingReplayEra;
        pendingReplayEra = null;
        startEraReplay(era);
      }
    });
    el['naming-free-btn'].addEventListener('click', function (ev) {
      ev.stopPropagation();
      decideName(el['naming-input'].value, currentScene);
    });
    el['naming-input'].addEventListener('click', function (ev) { ev.stopPropagation(); });

    el['btn-howto'].addEventListener('click', function () {
      el['modal-howto'].classList.add('open');
    });
    el['btn-log'].addEventListener('click', showLog);
    el['btn-record'].addEventListener('click', showRecord);
    el['btn-transfer'].addEventListener('click', function () {
      el['modal-transfer'].classList.add('open');
    });
    el['btn-restart'].addEventListener('click', function () {
      if (!window.confirm('最初から始めますか？（今の記録は消えます）')) return;
      backupCurrent();
      scenario = scenarios[1] || scenario; // 最初から＝時代1から
      state = E.createState(scenario.start);
      logLines = []; lastLogKey = '';
      E.logResetCurrent(logStore); saveLogStore(); // 進行中の全文ログは破棄（確定済みは残す）
      save();
      renderParams(null);
      gotoScene(scenario.start);
    });
    document.querySelectorAll('[data-close]').forEach(function (b) {
      b.addEventListener('click', function () {
        b.closest('.modal').classList.remove('open');
      });
    });

    el['btn-export-file'].addEventListener('click', function () {
      var blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'aibou-save.json';
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
      showTransferMsg('ファイルで書き出しました。');
    });
    el['btn-export-code'].addEventListener('click', function () {
      el['export-code'].value = E.serializeExport(state);
      el['export-code'].select();
      showTransferMsg('移行コードを出しました。コピーして別の端末で読み込めます。');
    });
    el['btn-import-code'].addEventListener('click', function () {
      doImport(el['import-code'].value, true);
    });
    el['btn-import-file'].addEventListener('click', function () { el['import-file'].click(); });
    el['import-file'].addEventListener('change', function () {
      var f = el['import-file'].files[0];
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () {
        try { doImport(JSON.parse(String(reader.result)), false); }
        catch (e) { showTransferMsg('ファイルの中身が壊れています。'); }
      };
      reader.readAsText(f);
    });

    registerServiceWorker();
  }

  /* ---- PWA：新版が出たら知らせてから切り替える（企画書9節） ---- */
  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    var hadController = !!navigator.serviceWorker.controller;
    var refreshing = false;
    var pendingWorker = null; // バナー表示時点の待機ワーカー（タップまでに差し替わることがある）
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (!hadController) return; // 初回登録時の claim では再読み込みしない
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });
    navigator.serviceWorker.register('sw.js').then(function (reg) {
      function showBanner(worker) {
        pendingWorker = worker;
        el['update-banner'].style.display = 'block';
        el['update-banner'].onclick = function () {
          // 表示時のワーカーは、その後の新版で redundant（失効）になっていることがある。
          // redundant なワーカーへの postMessage は黙って捨てられ、タップが無反応になるため、
          // タップ時点の最新の待機ワーカーへ送り直す
          if (pendingWorker) pendingWorker.postMessage({ type: 'SKIP_WAITING' });
          if (navigator.serviceWorker.getRegistration) {
            navigator.serviceWorker.getRegistration().then(function (reg2) {
              if (reg2 && reg2.waiting && reg2.waiting !== pendingWorker) {
                pendingWorker = reg2.waiting;
                reg2.waiting.postMessage({ type: 'SKIP_WAITING' });
              }
            }).catch(function () {});
          }
          // それでも切り替わらなければ、再読み込みで登録から立て直す
          // （再読み込み後の登録で待機ワーカーが拾い直され、バナーが正しく結び直される）
          setTimeout(function () { if (!refreshing) window.location.reload(); }, 1500);
        };
      }
      function watch(worker) {
        if (!worker) return;
        worker.addEventListener('statechange', function () {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) {
            showBanner(worker);
          }
        });
      }
      // すでに待機中の新版がある場合は、待たずにすぐ知らせる
      if (reg.waiting && navigator.serviceWorker.controller) showBanner(reg.waiting);
      if (reg.waiting) watch(reg.waiting);
      reg.addEventListener('updatefound', function () { watch(reg.installing); });
      // ページが再び表示されたときに新版を確認する。
      // チェック後に待機中の新版がいればバナーを結び直すこと。チェックだけだと、
      // 裏で入った新版にバナーが結ばれず（または古いワーカーに結ばれたままになり）、
      // バナーが出ない・タップが無反応になる
      function checkUpdate() {
        var p;
        try { p = reg.update(); } catch (e) { return; }
        if (p && typeof p.then === 'function') {
          p.then(function () {
            if (reg.waiting && navigator.serviceWorker.controller) showBanner(reg.waiting);
          }).catch(function () {});
        }
      }
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible') checkUpdate();
      });
      window.addEventListener('focus', checkUpdate);
    }).catch(function () { /* SW不可環境でもゲームは動く */ });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
