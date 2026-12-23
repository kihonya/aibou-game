/* 『相棒』エンジン核（状態管理・パラメータ・セーブ変換・命名判定）
 * ブラウザと Node の両方で使える素の JavaScript。DOM には触れない。
 * 場面IDは公開後に変えない・消さない（企画書10節の鉄則）。
 */
(function (global) {
  'use strict';

  var SAVE_VERSION = 2;          // セーブ形式の版番号（版1＝試作は引き継がない。下の migrateSave を参照）
  var EXPORT_PREFIX = 'AIBOU1:'; // セーブ移行コードの接頭辞（形式の識別子。版の判定は中身の version で行う）
  var FUNDS_LOW = 15;            // これ未満でAIがトークン不足（省エネ文体）になる
  var ERA_BUDGET_FLOOR = 20;     // 時代の切り替わりで補充される資金の下限（既定値）
  /* 時代ごとの補充下限。根拠は各時代の最大支出ルート（全コストを選ぶ経路の累計）＋余裕2で、
   * 時代2は era2-engine-integration-check.md、時代3は era3-inherited-params-check.md に記録。
   * 時代3の最大支出は、トークン割引（下記）を適用した後の値で計算している。 */
  var ERA_BUDGET_FLOORS = { 2: 20, 3: 27, 4: 36 };
  /* 時代3 第8話で定着する「AIの利用料（消費トークン）の恒久低下」を表すフラグ名。
   * e3_08_01 の setFlags で立ち、以後の資金コストに割引がかかり続ける（時代4以降も）。 */
  var TOKEN_DISCOUNT_FLAG = 'token_discount';

  function defaultParams() {
    return { tech: 10, funds: 30, resources: 10 };
  }

  function createState(startSceneId) {
    return {
      version: SAVE_VERSION,
      era: 1,
      sceneId: startSceneId,
      lineIndex: 0,
      checkpoint: startSceneId,
      params: defaultParams(),
      flags: {},
      names: [],     // {era, name, by, kind, reunion}  kind: 'nickname'（愛称）／'name'（正式な命名）
      partners: [],  // {era, role}
      updatedAt: null
    };
  }

  /* トークン割引が効いているか（時代3 第8話の該当箇所を通過したか）。
   * フラグが無いセーブ（この仕組みより前の版のセーブ含む）では常に false
   * （「なければ初期値」の流儀。SAVE_VERSION は上げない）。 */
  function hasTokenDiscount(state) {
    return !!(state && state.flags && state.flags[TOKEN_DISCOUNT_FLAG] === true);
  }

  /* 資金コストへの割引：半額・切り上げ（最低でも1は払う）。
   * 成本は -1〜-4 の小さい整数が中心で、割合の割引（例：2割）では丸めで
   * 割引が消えてしまう場面が出るため、この形にした。獲得（プラス）にはかけない。 */
  function discountFundsCost(cost) {
    if (typeof cost !== 'number' || cost >= 0) return cost;
    return -Math.ceil(-cost / 2);
  }

  /* 実際に適用される効果を返す。トークン割引が効いていれば資金コストだけを
   * 割り引いた写しを返し、元の effects（シナリオデータ）は書き換えない。
   * 割引が無い・関係ない場合は元のオブジェクトをそのまま返す。
   * 表示側（game.js の effectHint）も同じ関数で数字を出すため、
   * 「表示されるコスト」と「実際に引かれるコスト」は常に一致する。 */
  function effectiveEffects(state, effects) {
    if (!effects || typeof effects.funds !== 'number' || effects.funds >= 0) return effects;
    if (!hasTokenDiscount(state)) return effects;
    var out = {};
    Object.keys(effects).forEach(function (k) { out[k] = effects[k]; });
    out.funds = discountFundsCost(effects.funds);
    return out;
  }

  /* 選択肢の効果を適用する。パラメータは0未満にならない（詰み回避の下限）。
   * 資金コストにはトークン割引（effectiveEffects）が先にかかる。 */
  function applyEffects(state, effects) {
    if (!effects) return state;
    effects = effectiveEffects(state, effects);
    ['tech', 'funds', 'resources'].forEach(function (k) {
      if (typeof effects[k] === 'number') {
        state.params[k] = Math.max(0, state.params[k] + effects[k]);
      }
    });
    if (effects.flags) {
      Object.keys(effects.flags).forEach(function (k) {
        state.flags[k] = effects.flags[k];
      });
    }
    return state;
  }

  /* 資金が少ないときAIはトークン不足で省エネ文体になる（企画書8節）。 */
  function isFundsLow(state) {
    return state.params.funds < FUNDS_LOW;
  }

  /* セリフの資金連動バリアントを選ぶ。line.ai = {rich, poor} */
  function pickAiLine(line, state) {
    if (line.ai) {
      return isFundsLow(state) ? line.ai.poor : line.ai.rich;
    }
    return line.text || '';
  }

  /* 表記ゆれを寄せる：NFKC（半角カナ→全角・全角英字→半角）＋英字小文字化＋空白除去＋ひらがな→カタカナ */
  function normalizeName(name) {
    if (typeof name !== 'string') return '';
    var s = name;
    if (s.normalize) s = s.normalize('NFKC');
    s = s.toLowerCase();
    s = s.replace(/[\s　]/g, '');
    s = s.replace(/[ぁ-ん]/g, function (c) {
      return String.fromCharCode(c.charCodeAt(0) + 0x60);
    });
    return s;
  }

  /* 過去と同じ名前か判定する。再会イベント用。戻り値：一致した過去の記録 or null */
  function checkReunion(names, newName) {
    var n = normalizeName(newName);
    if (!n) return null;
    for (var i = 0; i < names.length; i++) {
      if (normalizeName(names[i].name) === n) return names[i];
    }
    return null;
  }

  function addName(state, era, name, by, kind) {
    var past = checkReunion(state.names, name);
    var rec = { era: era, name: name, by: by, kind: kind || 'name', reunion: !!past };
    state.names.push(rec);
    return rec;
  }

  /* プレイヤーがAIへ正式に付けた名前（kind: 'name' の最新の記録）。
   * 時代1の愛称（kind: 'nickname'）は対象にしない。まだ無ければ null。 */
  function getAiName(state) {
    if (!state || !Array.isArray(state.names)) return null;
    for (var i = state.names.length - 1; i >= 0; i--) {
      if (state.names[i].kind === 'name' && typeof state.names[i].name === 'string' && state.names[i].name) {
        return state.names[i].name;
      }
    }
    return null;
  }

  /* シナリオの中で、正式な命名場面（type: 'naming' かつ kind: 'name'）より
   * 後ろにある場面IDの集合を返す（命名場面そのものは含めない）。
   * 命名場面が無いシナリオでは空集合。時代1の愛称（kind: 'nickname'）では
   * 切り替えないため、対象にしない。
   * 戻り値： {場面ID: true} のオブジェクト。 */
  function scenesAfterNaming(scenario) {
    var out = {};
    if (!scenario || !Array.isArray(scenario.scenes)) return out;
    var byId = {};
    scenario.scenes.forEach(function (sc) { byId[sc.id] = sc; });
    scenario.scenes.forEach(function (sc) {
      if (sc.type !== 'naming' || sc.kind !== 'name') return;
      (function walk(id) {
        if (!id || out[id]) return;
        var n = byId[id];
        if (!n) return;
        out[id] = true;
        if (n.next) walk(n.next);
        (n.choices || []).forEach(function (c) { walk(c.next); });
      })(sc.next);
    });
    return out;
  }

  /* 話者名の解決。命名より後ろの場面では、本文で「支援」と書かれた行の
   * 話者を、プレイヤーが選んだ名前で表示する（本人の決定 2026-12-20）。
   * 命名前・名前がまだ無い・「支援」以外の話者は、そのまま返す。
   * 表示にも全文ログへの記録にも、呼び出し側はこの解決後の名前を使う。 */
  function resolveSpeaker(state, who, afterNaming) {
    if (who !== '支援' || !afterNaming) return who;
    return getAiName(state) || who;
  }

  /* その時代への遷移で使う補充下限。時代別の値（ERA_BUDGET_FLOORS）が
   * 無い時代は既定値 ERA_BUDGET_FLOOR を使う。 */
  function budgetFloorFor(era) {
    return (typeof ERA_BUDGET_FLOORS[era] === 'number') ? ERA_BUDGET_FLOORS[era] : ERA_BUDGET_FLOOR;
  }

  /* 時代の切り替わり（遷移）処理。state は作り直さず、そのまま次の時代へ進める。
   * - era／sceneId／checkpoint を次の時代の開始場面へ移す
   * - 次の時代の相棒（人間）を partners へ登録する
   * - 資金は新時代の開始予算として、その時代の下限（budgetFloorFor）まで
   *   補充する（下限設定方式）。時代1を資金0で終えても時代2の全コスト
   *   （最大支出ルートの累計18）を払い切れるようにするためで、それ以上
   *   貯めてきた場合はそのまま（優位は保たれる）。
   *   補充はこの遷移の瞬間だけ。セーブ読み込み（migrateSave）では行わない。
   */
  function advanceEra(state, nextEra, startSceneId, partnerRole) {
    state.era = nextEra;
    state.sceneId = startSceneId;
    state.lineIndex = 0;
    state.checkpoint = startSceneId;
    addPartner(state, nextEra, partnerRole);
    var floor = budgetFloorFor(nextEra);
    if (state.params.funds < floor) {
      state.params.funds = floor;
    }
    return state;
  }

  /* 読み終えた時代の「読み直し」開始。時代選択（開拓記録）から使う。
   * パラメータは、その時代の開始条件で組み直す：
   * - 時代1は既定値（createState と同じ）から始める
   * - 時代2以降は今の数字を引き継ぎ、資金だけ遷移時と同じ下限トップアップ
   *   （budgetFloorFor）を行う。貯めた分の優位はそのまま保たれる
   * 進行中のフラグは持ち越さない（トークン割引など、その時代の途中で立つ
   * ものは、読み直しでも該当箇所で改めて立つ）。名前と相棒の記録は、
   * その時代より前の時代の分だけ残し、対象の時代以降の分は読み直しの
   * 進行で作り直す（全文ログの「最新の完走分に置き換え」と同じ考え方。
   * 読み終えた記録・トリビア・全文ログは別のストアにあるため、ここでは
   * 一切触れない）。 */
  function startEraReplay(state, era, startSceneId, partnerRole) {
    state.era = era;
    state.sceneId = startSceneId;
    state.lineIndex = 0;
    state.checkpoint = startSceneId;
    if (era <= 1) {
      state.params = defaultParams();
    } else {
      var floor = budgetFloorFor(era);
      if (state.params.funds < floor) state.params.funds = floor;
    }
    state.flags = {};
    state.names = (Array.isArray(state.names) ? state.names : [])
      .filter(function (n) { return n.era < era; });
    state.partners = (Array.isArray(state.partners) ? state.partners : [])
      .filter(function (p) { return p.era < era; });
    addPartner(state, era, partnerRole);
    return state;
  }

  function addPartner(state, era, role) {
    for (var i = 0; i < state.partners.length; i++) {
      if (state.partners[i].era === era) return state.partners[i];
    }
    var rec = { era: era, role: role };
    state.partners.push(rec);
    return rec;
  }

  /* セーブの検証と移行。
   * - 版が新しすぎる場合は {ok:false} （混在起動を防ぐ）
   * - 版1（試作）のセーブは引き継がない。{ok:false, legacy:true} を返し、
   *   呼び出し側が元のセーブを予備枠へ退避してから初期状態で始める。
   * - 欠けた項目は初期値で埋める。既存の現在値は再計算しない。
   * - names／partners の要素は型を検査してから取り込む（移行コード経由の混入対策）。
   */
  function migrateSave(raw) {
    if (!raw || typeof raw !== 'object') {
      return { ok: false, error: 'セーブデータの形式が違います' };
    }
    if (typeof raw.version !== 'number') {
      return { ok: false, error: 'セーブデータに版番号がありません' };
    }
    if (raw.version > SAVE_VERSION) {
      return { ok: false, error: 'セーブデータの版が新しすぎます（version=' + raw.version + '）' };
    }
    if (raw.version < SAVE_VERSION) {
      return { ok: false, legacy: true, error: '旧版（version=' + raw.version + '）のセーブは引き継げません' };
    }
    var base = createState(typeof raw.sceneId === 'string' ? raw.sceneId : 'e1_01_01');
    var out = {
      version: SAVE_VERSION,
      era: typeof raw.era === 'number' ? raw.era : base.era,
      sceneId: base.sceneId,
      lineIndex: typeof raw.lineIndex === 'number' ? raw.lineIndex : 0,
      checkpoint: typeof raw.checkpoint === 'string' ? raw.checkpoint : base.checkpoint,
      params: {
        tech: numOr(raw.params && raw.params.tech, base.params.tech),
        funds: numOr(raw.params && raw.params.funds, base.params.funds),
        resources: numOr(raw.params && raw.params.resources, base.params.resources)
      },
      flags: (raw.flags && typeof raw.flags === 'object' && !Array.isArray(raw.flags)) ? raw.flags : {},
      names: sanitizeNames(raw.names),
      partners: sanitizePartners(raw.partners),
      updatedAt: raw.updatedAt || null
    };
    return { ok: true, state: out, migrated: false };
  }

  function sanitizeNames(list) {
    if (!Array.isArray(list)) return [];
    var out = [];
    list.forEach(function (n) {
      if (!n || typeof n !== 'object' || typeof n.name !== 'string') return;
      out.push({
        era: numOr(n.era, 1),
        name: n.name,
        by: typeof n.by === 'string' ? n.by : '',
        kind: n.kind === 'nickname' ? 'nickname' : 'name',
        reunion: !!n.reunion
      });
    });
    return out;
  }

  function sanitizePartners(list) {
    if (!Array.isArray(list)) return [];
    var out = [];
    list.forEach(function (p) {
      if (!p || typeof p !== 'object' || typeof p.role !== 'string') return;
      out.push({ era: numOr(p.era, 1), role: p.role });
    });
    return out;
  }

  function numOr(v, dflt) {
    return (typeof v === 'number' && isFinite(v)) ? v : dflt;
  }

  /* 幕間トリビアの既読ストア。
   * セーブ（SAVE_VERSION 管理の本体）とは別に持つ端末内の記録で、
   * セーブ形式・移行コードには一切含めない（連載の鉄則：セーブを壊さない）。
   * 形は { unlocked: {triviaId: true}, presented: {...}, read: {...} }。
   * - unlocked：その時代を読み終えて解放された
   * - presented：時代クリア時に幕間への案内を出した
   * - read：本文を開いた
   */
  function createTriviaStore() {
    return { unlocked: {}, presented: {}, read: {} };
  }

  function sanitizeTriviaStore(raw) {
    var out = createTriviaStore();
    if (!raw || typeof raw !== 'object') return out;
    ['unlocked', 'presented', 'read'].forEach(function (kind) {
      var src = raw[kind];
      if (!src || typeof src !== 'object' || Array.isArray(src)) return;
      Object.keys(src).forEach(function (id) {
        if (src[id] === true) out[kind][id] = true;
      });
    });
    return out;
  }

  function triviaHas(store, kind, id) {
    return !!(store && store[kind] && store[kind][id] === true);
  }
  function triviaSet(store, kind, id) {
    if (!store || typeof store !== 'object') return store;
    if (!store[kind] || typeof store[kind] !== 'object') store[kind] = {};
    store[kind][id] = true;
    return store;
  }
  function isTriviaUnlocked(store, id) { return triviaHas(store, 'unlocked', id); }
  function unlockTrivia(store, id) { return triviaSet(store, 'unlocked', id); }
  function isTriviaPresented(store, id) { return triviaHas(store, 'presented', id); }
  function markTriviaPresented(store, id) { return triviaSet(store, 'presented', id); }
  function isTriviaRead(store, id) { return triviaHas(store, 'read', id); }
  function markTriviaRead(store, id) { return triviaSet(store, 'read', id); }

  /* 全文ログストア（時代クリア後に「自分の選んだ道」を読み返すための記録）。
   * セーブ（SAVE_VERSION 管理の本体）とも幕間トリビアの既読ストアとも別に持つ
   * 端末内の記録で、セーブ形式・移行コードには一切含めない（セーブを壊さない）。
   * 形は { done: {era: {era, title, entries, finishedAt}}, current: {era, entries, seen} | null }。
   * - entries：表示した行 {who, text} と、選んだ選択肢 {choice} を、歩いた順に並べたもの。
   *   選ばなかった分岐は含めない（プレイヤーが実際に歩いた道だけを記録する）。
   * - current：進行中の時代の記録。seen は「場面ID:行番号」などのキーで、
   *   中断・再開（場面の頭から表示し直す）でも同じ行が二重に記録されないようにする。
   * - done：時代を読み終えた時点で current を確定させたもの。
   *   同じ時代を再プレイした場合は、完走した時点で最新の完走分に置き換わる。
   *   再プレイの途中（current の蓄積中）は done に触れないので、
   *   完走済みの記録が途中の分で消えることはない。
   */
  function createLogStore() {
    return { done: {}, current: null };
  }

  function sanitizeLogEntry(e) {
    if (!e || typeof e !== 'object' || Array.isArray(e)) return null;
    if (typeof e.choice === 'string') return { choice: e.choice };
    if (typeof e.text === 'string') {
      return { who: typeof e.who === 'string' ? e.who : '', text: e.text };
    }
    return null;
  }

  function sanitizeLogEntries(list) {
    if (!Array.isArray(list)) return [];
    var out = [];
    list.forEach(function (e) {
      var s = sanitizeLogEntry(e);
      if (s) out.push(s);
    });
    return out;
  }

  function sanitizeLogSeen(raw) {
    var out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    Object.keys(raw).forEach(function (k) {
      if (raw[k] === true) out[k] = true;
    });
    return out;
  }

  function sanitizeLogStore(raw) {
    var out = createLogStore();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    if (raw.done && typeof raw.done === 'object' && !Array.isArray(raw.done)) {
      Object.keys(raw.done).forEach(function (key) {
        var era = Number(key);
        var d = raw.done[key];
        if (!isFinite(era) || Math.floor(era) !== era || era < 1) return;
        if (!d || typeof d !== 'object' || Array.isArray(d)) return;
        var entries = sanitizeLogEntries(d.entries);
        if (!entries.length) return;
        out.done[String(era)] = {
          era: era,
          title: typeof d.title === 'string' ? d.title : '',
          entries: entries,
          finishedAt: typeof d.finishedAt === 'string' ? d.finishedAt : null
        };
      });
    }
    var cur = raw.current;
    if (cur && typeof cur === 'object' && !Array.isArray(cur) &&
        typeof cur.era === 'number' && isFinite(cur.era) && cur.era >= 1) {
      out.current = {
        era: cur.era,
        entries: sanitizeLogEntries(cur.entries),
        seen: sanitizeLogSeen(cur.seen)
      };
    }
    return out;
  }

  /* 進行中の記録を用意する。別の時代の途中記録が残っていたら破棄して始める
   * （時代の切り替わりでは必ず logFinalizeEra を通るため、通常は起きない。
   * セーブ読み込み直後などの保険）。 */
  function logEnsureCurrent(store, era) {
    if (!store.current || store.current.era !== era) {
      store.current = { era: era, entries: [], seen: {} };
    }
    if (!store.current.seen || typeof store.current.seen !== 'object') store.current.seen = {};
    if (!Array.isArray(store.current.entries)) store.current.entries = [];
    return store.current;
  }

  /* 表示した行を記録する。key（場面ID:行番号）が記録済みなら二重に足さない。 */
  function logAppendLine(store, era, key, who, text) {
    if (!store || typeof store !== 'object') return store;
    if (!store.done || typeof store.done !== 'object') store.done = {};
    var cur = logEnsureCurrent(store, era);
    if (key) {
      if (cur.seen[key]) return store;
      cur.seen[key] = true;
    }
    cur.entries.push({
      who: typeof who === 'string' ? who : '',
      text: typeof text === 'string' ? text : ''
    });
    return store;
  }

  /* 選んだ選択肢を記録する。key（場面ID:c番号など）が記録済みなら二重に足さない。 */
  function logAppendChoice(store, era, key, label) {
    if (!store || typeof store !== 'object') return store;
    if (!store.done || typeof store.done !== 'object') store.done = {};
    var cur = logEnsureCurrent(store, era);
    if (key) {
      if (cur.seen[key]) return store;
      cur.seen[key] = true;
    }
    cur.entries.push({ choice: typeof label === 'string' ? label : '' });
    return store;
  }

  /* 時代を読み終えたので、進行中の記録を確定させる。
   * 同じ時代の確定済み記録があれば置き換える（再プレイの完走分が最新になる）。
   * 対象の時代の途中記録が無い・空の場合は何もしない（冪等：締めの処理が
   * 重なって呼ばれても、確定済みの記録を消したりはしない）。 */
  function logFinalizeEra(store, era, title) {
    if (!store || typeof store !== 'object') return store;
    var cur = store.current;
    if (!cur || cur.era !== era) return store;
    if (Array.isArray(cur.entries) && cur.entries.length) {
      if (!store.done || typeof store.done !== 'object') store.done = {};
      store.done[String(era)] = {
        era: era,
        title: typeof title === 'string' ? title : '',
        entries: cur.entries,
        finishedAt: new Date().toISOString()
      };
    }
    store.current = null;
    return store;
  }

  /* 進行中の記録だけを破棄する（最初から・セーブ読み込みのとき）。
   * 確定済みの記録（done）は残す。 */
  function logResetCurrent(store) {
    if (!store || typeof store !== 'object') return store;
    store.current = null;
    return store;
  }

  function getEraLog(store, era) {
    if (!store || typeof store !== 'object' || !store.done) return null;
    return store.done[String(era)] || null;
  }
  function hasEraLog(store, era) { return !!getEraLog(store, era); }

  /* 読み終えた時代の記録ストア（時代選択＝読み直しの解放判定）。
   * セーブ（SAVE_VERSION 管理の本体）とも、トリビア／全文ログのストアとも
   * 別に持つ端末内の記録で、セーブ形式・移行コードには一切含めない
   * （セーブを壊さない）。形は { finished: {時代番号: true} }。
   * 判定は現在位置ではなく「一度でも読み終えたか」で行うため、
   * 読み直しの途中で現在位置が巻き戻っても解放は取り消されない。 */
  function createProgressStore() {
    return { finished: {} };
  }

  function sanitizeProgressStore(raw) {
    var out = createProgressStore();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    var src = raw.finished;
    if (!src || typeof src !== 'object' || Array.isArray(src)) return out;
    Object.keys(src).forEach(function (key) {
      var era = Number(key);
      if (!isFinite(era) || Math.floor(era) !== era || era < 1) return;
      if (src[key] === true) out.finished[String(era)] = true;
    });
    return out;
  }

  function isEraFinished(store, era) {
    return !!(store && store.finished && store.finished[String(era)] === true);
  }

  function markEraFinished(store, era) {
    if (!store || typeof store !== 'object') return store;
    if (!store.finished || typeof store.finished !== 'object') store.finished = {};
    store.finished[String(era)] = true;
    return store;
  }

  function finishedEras(store) {
    if (!store || !store.finished || typeof store.finished !== 'object') return [];
    return Object.keys(store.finished)
      .filter(function (k) { return store.finished[k] === true; })
      .map(function (k) { return Number(k); })
      .filter(function (n) { return isFinite(n) && n >= 1; })
      .sort(function (a, b) { return a - b; });
  }

  /* 既存セーブからの初期化：そのセーブが到達している時代より前の時代は、
   * 遷移を経ている以上、読み終えたものとして取り込む（この記録の仕組みが
   * できる前に進めていた読者のため）。既にある記録は消さない（冪等で、
   * 読み込みのたびに呼んでも安全）。 */
  function mergeProgressFromState(store, state) {
    if (!store || typeof store !== 'object') return store;
    if (!store.finished || typeof store.finished !== 'object') store.finished = {};
    if (state && typeof state.era === 'number' && isFinite(state.era)) {
      for (var e = 1; e < state.era; e++) store.finished[String(e)] = true;
    }
    return store;
  }

  /* セーブ移行：文字列コード化（Base64。ブラウザ/Node両対応） */
  function serializeExport(state) {
    var json = JSON.stringify(state);
    var b64;
    if (typeof Buffer !== 'undefined') {
      b64 = Buffer.from(unescape(encodeURIComponent(json)), 'binary').toString('base64');
    } else {
      b64 = btoa(unescape(encodeURIComponent(json)));
    }
    return EXPORT_PREFIX + b64;
  }

  function parseImport(code) {
    if (typeof code !== 'string' || code.indexOf(EXPORT_PREFIX) !== 0) {
      return { ok: false, error: '移行コードの形式が違います' };
    }
    var json;
    try {
      var b64 = code.slice(EXPORT_PREFIX.length).trim();
      if (typeof Buffer !== 'undefined') {
        json = decodeURIComponent(escape(Buffer.from(b64, 'base64').toString('binary')));
      } else {
        json = decodeURIComponent(escape(atob(b64)));
      }
    } catch (e) {
      return { ok: false, error: '移行コードを読み解けませんでした（破損の可能性）' };
    }
    var raw;
    try {
      raw = JSON.parse(json);
    } catch (e2) {
      return { ok: false, error: '移行コードの中身が壊れています' };
    }
    return migrateSave(raw);
  }

  var api = {
    SAVE_VERSION: SAVE_VERSION,
    EXPORT_PREFIX: EXPORT_PREFIX,
    FUNDS_LOW: FUNDS_LOW,
    ERA_BUDGET_FLOOR: ERA_BUDGET_FLOOR,
    ERA_BUDGET_FLOORS: ERA_BUDGET_FLOORS,
    TOKEN_DISCOUNT_FLAG: TOKEN_DISCOUNT_FLAG,
    budgetFloorFor: budgetFloorFor,
    hasTokenDiscount: hasTokenDiscount,
    discountFundsCost: discountFundsCost,
    effectiveEffects: effectiveEffects,
    createState: createState,
    advanceEra: advanceEra,
    startEraReplay: startEraReplay,
    applyEffects: applyEffects,
    isFundsLow: isFundsLow,
    pickAiLine: pickAiLine,
    normalizeName: normalizeName,
    checkReunion: checkReunion,
    addName: addName,
    getAiName: getAiName,
    scenesAfterNaming: scenesAfterNaming,
    resolveSpeaker: resolveSpeaker,
    addPartner: addPartner,
    migrateSave: migrateSave,
    serializeExport: serializeExport,
    parseImport: parseImport,
    createTriviaStore: createTriviaStore,
    sanitizeTriviaStore: sanitizeTriviaStore,
    isTriviaUnlocked: isTriviaUnlocked,
    unlockTrivia: unlockTrivia,
    isTriviaPresented: isTriviaPresented,
    markTriviaPresented: markTriviaPresented,
    isTriviaRead: isTriviaRead,
    markTriviaRead: markTriviaRead,
    createLogStore: createLogStore,
    sanitizeLogStore: sanitizeLogStore,
    logAppendLine: logAppendLine,
    logAppendChoice: logAppendChoice,
    logFinalizeEra: logFinalizeEra,
    logResetCurrent: logResetCurrent,
    getEraLog: getEraLog,
    hasEraLog: hasEraLog,
    createProgressStore: createProgressStore,
    sanitizeProgressStore: sanitizeProgressStore,
    isEraFinished: isEraFinished,
    markEraFinished: markEraFinished,
    finishedEras: finishedEras,
    mergeProgressFromState: mergeProgressFromState
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  global.AibouEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
