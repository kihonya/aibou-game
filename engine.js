/* 『相棒』エンジン核（状態管理・パラメータ・セーブ変換・命名判定）
 * ブラウザと Node の両方で使える素の JavaScript。DOM には触れない。
 * 場面IDは公開後に変えない・消さない（企画書10節の鉄則）。
 */
(function (global) {
  'use strict';

  var SAVE_VERSION = 2;          // セーブ形式の版番号（版1＝試作は引き継がない。下の migrateSave を参照）
  var EXPORT_PREFIX = 'AIBOU1:'; // セーブ移行コードの接頭辞（形式の識別子。版の判定は中身の version で行う）
  var FUNDS_LOW = 15;            // これ未満でAIがトークン不足（省エネ文体）になる
  var ERA_BUDGET_FLOOR = 20;     // 時代の切り替わりで補充される資金の下限（新時代の開始予算）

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

  /* 選択肢の効果を適用する。パラメータは0未満にならない（詰み回避の下限）。 */
  function applyEffects(state, effects) {
    if (!effects) return state;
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

  /* 時代の切り替わり（遷移）処理。state は作り直さず、そのまま次の時代へ進める。
   * - era／sceneId／checkpoint を次の時代の開始場面へ移す
   * - 次の時代の相棒（人間）を partners へ登録する
   * - 資金は新時代の開始予算として ERA_BUDGET_FLOOR まで補充する（下限設定方式）。
   *   時代1を資金0で終えても時代2の全コスト（最大支出ルートの累計18）を払い切れる
   *   ようにするためで、それ以上貯めてきた場合はそのまま（優位は保たれる）。
   *   補充はこの遷移の瞬間だけ。セーブ読み込み（migrateSave）では行わない。
   */
  function advanceEra(state, nextEra, startSceneId, partnerRole) {
    state.era = nextEra;
    state.sceneId = startSceneId;
    state.lineIndex = 0;
    state.checkpoint = startSceneId;
    addPartner(state, nextEra, partnerRole);
    if (state.params.funds < ERA_BUDGET_FLOOR) {
      state.params.funds = ERA_BUDGET_FLOOR;
    }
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
    createState: createState,
    advanceEra: advanceEra,
    applyEffects: applyEffects,
    isFundsLow: isFundsLow,
    pickAiLine: pickAiLine,
    normalizeName: normalizeName,
    checkReunion: checkReunion,
    addName: addName,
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
    markTriviaRead: markTriviaRead
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  global.AibouEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
