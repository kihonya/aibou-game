/* 『相棒』試作：紙芝居UIとエンジン接続（素のJavaScript、外部依存なし） */
(function () {
  'use strict';
  var E = window.AibouEngine;
  var SAVE_KEY = 'aibou-save-v1';
  var BACKUP_KEY = 'aibou-save-backup';

  var scenario = null;
  var scenes = {};
  var state = null;
  var currentScene = null;

  var el = {};
  ['art', 'who', 'text', 'tap-hint', 'choices', 'naming', 'naming-candidates', 'naming-input',
   'naming-free-btn', 'stage', 'p-tech', 'p-funds', 'p-resources',
   'modal-record', 'modal-transfer', 'record-body',
   'btn-record', 'btn-transfer', 'btn-restart',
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
    var raw = null;
    try { raw = localStorage.getItem(SAVE_KEY); } catch (e) {}
    if (!raw) return null;
    var parsed;
    try { parsed = JSON.parse(raw); } catch (e) { return null; }
    if (parsed && typeof parsed.version === 'number' && parsed.version !== E.SAVE_VERSION) {
      backupCurrent(); // 版変換の前に元のセーブを予備枠へ退避（企画書10節）
    }
    var res = E.migrateSave(parsed);
    return res.ok ? res.state : null;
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
    el.art.innerHTML = artSVG(sc.art, scenario.title);
    el.choices.style.display = 'none';
    el.naming.style.display = 'none';
    el['tap-hint'].style.visibility = 'visible';
    if (sc.type === 'naming') E.addPartner(state, scenario.era, scenario.partnerRole);
    renderLine();
    save();
  }

  function renderLine() {
    var sc = currentScene;
    var line = sc.lines[state.lineIndex];
    if (!line) { finishScene(); return; }
    el.who.textContent = line.who || '';
    el.text.textContent = E.pickAiLine(line, state);
  }

  function advance() {
    if (el.choices.style.display !== 'none' || el.naming.style.display !== 'none') return;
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
    el['tap-hint'].style.visibility = 'hidden'; // end場面
  }

  function effectHint(effects) {
    if (!effects) return '';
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
    sc.choices.forEach(function (ch) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'choice';
      var html = (ch.recommend ? '<span class="rec">おすすめ </span>' : '') + escapeHtml(ch.label);
      var hint = effectHint(ch.effects);
      if (hint) html += '<small>' + hint + '</small>';
      b.innerHTML = html;
      b.addEventListener('click', function (ev) {
        ev.stopPropagation();
        E.applyEffects(state, ch.effects);
        renderParams(ch.effects || {});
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
    var rec = E.addName(state, scenario.era, name, scenario.partnerRole);
    if (past && !rec.reunion) rec.reunion = true;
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

  /* ---- 開拓記録 ---- */
  function showRecord() {
    var p = state.params;
    var html = '<table>' +
      '<tr><th>現在の時代</th><td>時代' + state.era + '（' + escapeHtml(scenario.title) + '）</td></tr>' +
      '<tr><th>技術</th><td>' + p.tech + '</td></tr>' +
      '<tr><th>資金</th><td>' + p.funds + (E.isFundsLow(state) ? '（不足気味：AIは省エネ文体）' : '') + '</td></tr>' +
      '<tr><th>資源</th><td>' + p.resources + '</td></tr></table>';
    html += '<h3>歴代の名前</h3>';
    if (!state.names.length) html += '<p>まだ名前はありません。</p>';
    else {
      html += '<table>';
      state.names.forEach(function (n) {
        html += '<tr><td>時代' + n.era + '</td><td>「' + escapeHtml(n.name) + '」' +
          (n.reunion ? ' <span style="color:var(--accent)">再会</span>' : '') +
          '<br><small style="color:var(--muted)">名付け：' + escapeHtml(n.by || '') + '</small></td></tr>';
      });
      html += '</table>';
    }
    html += '<h3>歴代の相棒（人間）</h3>';
    if (!state.partners.length) html += '<p>まだ記録がありません。</p>';
    else {
      html += '<table>';
      state.partners.forEach(function (pt) {
        html += '<tr><td>時代' + pt.era + '</td><td>' + escapeHtml(pt.role) + '</td></tr>';
      });
      html += '</table>';
    }
    el['record-body'].innerHTML = html;
    el['modal-record'].classList.add('open');
  }

  /* ---- セーブ移行 ---- */
  function showTransferMsg(msg) { el['transfer-msg'].textContent = msg; }

  function doImport(rawObjOrCode, isCode) {
    var res = isCode ? E.parseImport(rawObjOrCode) : E.migrateSave(rawObjOrCode);
    if (!res.ok) { showTransferMsg('読み込めませんでした：' + res.error); return; }
    if (!window.confirm('今のセーブに上書きします。よろしいですか？')) {
      showTransferMsg('読み込みをやめました。');
      return;
    }
    backupCurrent(); // 上書き前に現行セーブを退避
    state = res.state;
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) {}
    el['modal-transfer'].classList.remove('open');
    renderParams(null);
    gotoScene(state.sceneId);
    showTransferMsg('');
    alert('セーブを読み込みました。');
  }

  /* ---- 初期化 ---- */
  function init() {
    fetch('scenario/era1.json')
      .then(function (r) { if (!r.ok) throw new Error('scenario load failed'); return r.json(); })
      .then(function (json) {
        scenario = json;
        json.scenes.forEach(function (sc) { scenes[sc.id] = sc; });
        var loaded = load();
        state = loaded || E.createState(scenario.start);
        if (!sceneById(state.sceneId)) state.sceneId = state.checkpoint || scenario.start;
        renderParams(null);
        gotoScene(state.sceneId);
      })
      .catch(function () {
        el.text.textContent = 'シナリオの読み込みに失敗しました。通信環境を確認して、もう一度開いてください。';
      });

    el.stage.addEventListener('click', function () { advance(); });
    el['naming-free-btn'].addEventListener('click', function (ev) {
      ev.stopPropagation();
      decideName(el['naming-input'].value, currentScene);
    });
    el['naming-input'].addEventListener('click', function (ev) { ev.stopPropagation(); });

    el['btn-record'].addEventListener('click', showRecord);
    el['btn-transfer'].addEventListener('click', function () {
      el['modal-transfer'].classList.add('open');
    });
    el['btn-restart'].addEventListener('click', function () {
      if (!window.confirm('最初から始めますか？（今の記録は消えます）')) return;
      backupCurrent();
      state = E.createState(scenario.start);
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
    var refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });
    navigator.serviceWorker.register('sw.js').then(function (reg) {
      function watch(worker) {
        if (!worker) return;
        worker.addEventListener('statechange', function () {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) {
            el['update-banner'].style.display = 'block';
            el['update-banner'].onclick = function () { worker.postMessage({ type: 'SKIP_WAITING' }); };
          }
        });
      }
      if (reg.waiting) watch(reg.waiting);
      reg.addEventListener('updatefound', function () { watch(reg.installing); });
    }).catch(function () { /* SW不可環境でもゲームは動く */ });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
