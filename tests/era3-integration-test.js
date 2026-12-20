/* 『相棒』時代3 エンジン接続テスト（Node）
 * 実行： node tests/era3-integration-test.js （pilot フォルダで）
 * 時代2接続と同じ型で、時代3の接続（2026-12-20、本人の決定2件を含む）を確認する。
 * - 時代2の終わりから「時代3へ進む」遷移と、資金の下限27への補充
 * - 引き継ぎ検証：時代1・2の全ての終わり方 × 時代3の全ルートで吸収なし
 * - 決定1：命名後の話者表示（本文の「支援」を選んだ名前で表示し、全文ログにもその名前で記録）
 * - 決定2：第8話のトークン恒久低下を数字に接続（以後の資金コストの恒久割引）
 * - トリビア第3回の解放
 * 時代1・2専用の既存テストは回帰用にそのまま残してある。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const E = require(path.join(__dirname, '..', 'engine.js'));

function loadJson(p) { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', p), 'utf8')); }
const era1 = loadJson('scenario/era1.json');
const era2 = loadJson('scenario/era2.json');
const era3 = loadJson('scenario/era3.json');
const trivia1 = loadJson('scenario/trivia1.json');
const trivia2 = loadJson('scenario/trivia2.json');
const trivia3 = loadJson('scenario/trivia3.json');
const gameSrc = fs.readFileSync(path.join(__dirname, '..', 'game.js'), 'utf8');
const swSrc = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log('PASS  ' + name); }
  else { failed++; console.log('FAIL  ' + name); }
}

function sceneMap(scenario) {
  const m = {};
  scenario.scenes.forEach((s) => { m[s.id] = s; });
  return m;
}
const scenes3 = sceneMap(era3);

/* 全ルート列挙（era2-integration-test と同じ形。全場面が step として現れる） */
function eachRoute(scenario, cb) {
  const scenes = sceneMap(scenario);
  (function walk(id, acc) {
    const sc = scenes[id];
    if (sc.choices && sc.choices.length) {
      sc.choices.forEach((c, i) => {
        acc.push({ scene: id, choice: i, effects: c.effects || {} });
        walk(c.next, acc);
        acc.pop();
      });
    } else if (sc.next) {
      acc.push({ scene: id, choice: -1, effects: {} });
      walk(sc.next, acc);
      acc.pop();
    } else {
      acc.push({ scene: id, choice: -2, effects: {} });
      cb(acc.slice());
      acc.pop();
    }
  })(scenario.start, []);
}

function playRoute(scenario, route, initParams) {
  const st = E.createState(scenario.start);
  if (initParams) st.params = JSON.parse(JSON.stringify(initParams));
  E.addPartner(st, scenario.era, scenario.partnerRole);
  route.forEach((step) => { E.applyEffects(st, step.effects); });
  st.sceneId = route[route.length - 1].scene;
  return st;
}

/* ---- 時代1・2の到達可能な最終パラメータ（distinct）を全列挙する ---- */
function eraFinals(scenario, inits) {
  const out = new Map();
  inits.forEach((init) => {
    eachRoute(scenario, (route) => {
      const st = playRoute(scenario, route, init);
      const key = [st.params.tech, st.params.funds, st.params.resources].join(',');
      if (!out.has(key)) out.set(key, st.params);
    });
  });
  return [...out.values()];
}
const finals1 = eraFinals(era1, [null]);
check('時代1の到達可能な最終パラメータは376通り', finals1.length === 376);
const inits2 = finals1.map((p) => {
  const st = E.createState(era1.start);
  st.params = JSON.parse(JSON.stringify(p));
  E.advanceEra(st, era2.era, era2.start, era2.partnerRole); // 時代2への補充（下限20）込み
  return st.params;
});
const finals2 = eraFinals(era2, inits2);
check('時代2の到達可能な最終パラメータは13,335通り', finals2.length === 13335);
const funds2 = finals2.map((p) => p.funds);
check('時代2の最終資金の範囲は 2〜32', Math.min.apply(null, funds2) === 2 && Math.max.apply(null, funds2) === 32);

/* ---- 遷移と補充：時代2の終わり → 時代3へ進む ---- */
check('時代3の下限は27（budgetFloorFor）', E.budgetFloorFor(3) === 27 && E.ERA_BUDGET_FLOORS[3] === 27);
check('時代2の下限は20のまま（budgetFloorFor）', E.budgetFloorFor(2) === 20);
{
  const worst = finals2.reduce((a, b) => (a.funds <= b.funds ? a : b));
  const st = E.createState(era2.start);
  st.params = JSON.parse(JSON.stringify(worst));
  E.addName(st, 1, 'ケイサン', era1.partnerRole, 'nickname');
  E.addName(st, 2, 'ノア', era2.partnerRole, 'nickname');
  const techBefore = st.params.tech, resBefore = st.params.resources;
  E.advanceEra(st, era3.era, era3.start, era3.partnerRole);
  check('遷移後 era が 3 になる', st.era === 3);
  check('遷移後 sceneId／checkpoint が e3_01_01 になる',
    st.sceneId === 'e3_01_01' && st.checkpoint === 'e3_01_01' && st.lineIndex === 0);
  check('遷移で時代3の相棒「AIの育成責任者」が登録される',
    st.partners.some((p) => p.era === 3 && p.role === 'AIの育成責任者'));
  check('時代1・2の名前（names）が引き継がれる', st.names.length === 2);
  check('技術・資源は遷移で変わらない', st.params.tech === techBefore && st.params.resources === resBefore);
  check('資金2の引き継ぎは下限27まで補充される', worst.funds === 2 && st.params.funds === 27);
}
{
  const rich = E.createState(era2.start);
  rich.params.funds = 32; // 時代2の最大貯蓄
  E.advanceEra(rich, era3.era, era3.start, era3.partnerRole);
  check('資金を貯めた引き継ぎは補充されず優位が保たれる（32のまま）', rich.params.funds === 32);
}
check('game.js が時代3シナリオとトリビア第3回を読み込む',
  gameSrc.includes("'scenario/era3.json'") && gameSrc.includes("'scenario/trivia3.json'"));

/* ---- 引き継ぎ検証：全ての終わり方 × 時代3の全ルートで、資金が一度も払い切れなくならない ----
 * 資金の推移は開始資金だけで決まる（選択肢の効果は固定）ため、時代2の全終わり方から
 * 遷移した後の distinct な開始資金ごとに、全1,536ルートを再生する。
 * 割引はエンジンの effectiveEffects で計算し、場面入場時の setFlags（e3_08_01）も
 * game.js の gotoScene と同じ順序で適用する。残高は下限0で丸めずに追い、
 * マイナスになる＝コストが吸収される、として検出する。 */
function simulateEra3Funds(startFunds, withTopup) {
  let absorbed = false, reachedEnd = true, routes = 0;
  eachRoute(era3, (route) => {
    routes++;
    const st = E.createState(era3.start);
    st.params.funds = withTopup ? Math.max(startFunds, E.budgetFloorFor(3)) : startFunds;
    let bal = st.params.funds;
    route.forEach((step) => {
      const sc = scenes3[step.scene];
      if (sc.setFlags) E.applyEffects(st, { flags: sc.setFlags }); // 場面入場時のフラグ（割引の発動）
      const eff = E.effectiveEffects(st, step.effects);
      if (typeof eff.funds === 'number') {
        bal += eff.funds;
        if (bal < 0) absorbed = true;
      }
    });
    if (route[route.length - 1].scene !== 'e3_09_08') reachedEnd = false;
  });
  return { absorbed: absorbed, reachedEnd: reachedEnd, routes: routes };
}
{
  const startFundsSet = [...new Set(finals2.map((p) => Math.max(p.funds, E.budgetFloorFor(3))))].sort((a, b) => a - b);
  check('補充後の distinct な開始資金は 27,28,29,30,32 の5通り（時代2の最終資金に31は無い）',
    startFundsSet.join(',') === '27,28,29,30,32');
  let allOk = true, routeCount = 0;
  startFundsSet.forEach((f) => {
    const r = simulateEra3Funds(f, false);
    routeCount = r.routes;
    if (r.absorbed || !r.reachedEnd) allOk = false;
  });
  check('時代3のルート数は1,536', routeCount === 1536);
  check('全引き継ぎ×全ルートで資金がマイナスにならない（下限0への吸収なし）', allOk);
  const noTopup = simulateEra3Funds(2, false);
  check('補充なし・資金2開始では吸収が起きる（検証の前提確認）', noTopup.absorbed === true);
  const floor20 = simulateEra3Funds(20, false);
  check('下限20のままでは吸収が残る（下限27の根拠）', floor20.absorbed === true);
}

/* ---- 決定2：トークン恒久低下の割引 ---- */
check('割引の形：半額・切り上げ・最低1（-1→-1, -2→-1, -3→-2, -4→-2, -5→-3）',
  E.discountFundsCost(-1) === -1 && E.discountFundsCost(-2) === -1 &&
  E.discountFundsCost(-3) === -2 && E.discountFundsCost(-4) === -2 && E.discountFundsCost(-5) === -3);
check('割引は獲得と0にはかからない（+3→+3, 0→0）',
  E.discountFundsCost(3) === 3 && E.discountFundsCost(0) === 0);
{
  const st = E.createState(era3.start);
  st.params.funds = 10;
  E.applyEffects(st, { funds: -4 });
  check('フラグが無ければ割引はかからない（-4 のまま）', st.params.funds === 6 && !E.hasTokenDiscount(st));
  E.applyEffects(st, { flags: { token_discount: true } });
  check('フラグが立つと hasTokenDiscount が true になる', E.hasTokenDiscount(st));
  E.applyEffects(st, { funds: -4 });
  check('割引ありでは -4 が -2 になる', st.params.funds === 4);
  E.applyEffects(st, { funds: 1, tech: 5 });
  check('割引ありでも獲得はそのまま・技術は無関係（+1／+5）', st.params.funds === 5 && st.params.tech === 15);
  const effSrc = { funds: -3, flags: { x: true } };
  const eff = E.effectiveEffects(st, effSrc);
  check('effectiveEffects は元の effects を書き換えない', effSrc.funds === -3 && eff.funds === -2 && eff.flags.x === true);
}
check('e3_08_01 に割引発動の setFlags がある',
  scenes3.e3_08_01.setFlags && scenes3.e3_08_01.setFlags[E.TOKEN_DISCOUNT_FLAG] === true);
check('game.js が場面入場時に setFlags を適用する', gameSrc.includes('sc.setFlags'));
check('game.js の効果表示が effectiveEffects で割引後の数字を出す', gameSrc.includes('E.effectiveEffects(state, effects)'));
{
  // 最大支出ルートをエンジン実物で再生：割引後の累計支出は25、開始27なら最終資金は2
  const st = E.createState(era3.start);
  st.params.funds = 27;
  let lastScene = null;
  eachRoute(era3, () => {});
  // 最大支出ルートは「各選択で資金コスト最大の選択肢」をたどって作る
  (function walk(id) {
    const sc = scenes3[id];
    if (sc.setFlags) E.applyEffects(st, { flags: sc.setFlags });
    lastScene = id;
    if (sc.choices && sc.choices.length) {
      let best = sc.choices[0];
      sc.choices.forEach((c) => {
        const cur = E.effectiveEffects(st, c.effects || {}).funds || 0;
        const bst = E.effectiveEffects(st, best.effects || {}).funds || 0;
        if (cur < bst) best = c;
      });
      E.applyEffects(st, best.effects);
      walk(best.next);
    } else if (sc.next) {
      walk(sc.next);
    }
  })(era3.start);
  check('最大支出ルートでも end（e3_09_08）へ届く', lastScene === 'e3_09_08');
  check('最大支出ルートの最終資金は2（開始27 − 割引後の累計支出25）', st.params.funds === 2);
}
{
  // 割引は時代をまたいでも残る（時代4以降も効く設計の確認。遷移でフラグは消えない）
  const st = E.createState(era3.start);
  E.applyEffects(st, { flags: { token_discount: true } });
  E.advanceEra(st, 4, 'e4_01_01', '（時代4の相棒）');
  st.params.funds = 20;
  E.applyEffects(st, { funds: -4 });
  check('時代4へ遷移した後も割引が効き続ける', E.hasTokenDiscount(st) && st.params.funds === 18);
}

/* ---- 割引フラグを持つセーブの読み込み（後方互換：SAVE_VERSION は2のまま） ---- */
{
  const save = {
    version: 2, era: 3, sceneId: 'e3_08_04', lineIndex: 0, checkpoint: 'e3_08_01',
    params: { tech: 80, funds: 10, resources: 30 },
    flags: { token_discount: true, promise_line: true },
    names: [{ era: 3, name: 'ミル', by: era3.partnerRole, kind: 'name', reunion: false }],
    partners: [{ era: 3, role: era3.partnerRole }], updatedAt: '2026-12-20T00:00:00.000Z'
  };
  const res = E.migrateSave(JSON.parse(JSON.stringify(save)));
  check('割引フラグ持ちの版2セーブが移行できる', res.ok === true);
  check('移行後も割引フラグと場面が保持される',
    res.ok && E.hasTokenDiscount(res.state) && res.state.sceneId === 'e3_08_04' && res.state.params.funds === 10);
  check('読み込みでは資金補充は起きない（補充は遷移の瞬間だけ）', res.ok && res.state.params.funds === 10);
  const back = E.parseImport(E.serializeExport(res.state));
  check('移行コードの往復でも割引フラグが保たれる', back.ok === true && E.hasTokenDiscount(back.state));
  const noFlags = JSON.parse(JSON.stringify(save));
  delete noFlags.flags;
  const res2 = E.migrateSave(noFlags);
  check('フラグ項目のない版2セーブは割引なしで補完される（なければ初期値）',
    res2.ok === true && !E.hasTokenDiscount(res2.state));
  check('SAVE_VERSION は2のまま', E.SAVE_VERSION === 2);
}

/* ---- 決定1：命名後の話者表示 ---- */
{
  const after = E.scenesAfterNaming(era3);
  const afterIds = Object.keys(after);
  check('命名より後ろの場面は18場面', afterIds.length === 18);
  check('命名場面そのもの（e3_07_07）は対象に含めない', !after.e3_07_07);
  check('命名直後（e3_07_08）と第8・9話の場面が対象になる',
    !!after.e3_07_08 && !!after.e3_08_03 && !!after.e3_09_05 && !!after.e3_09_08);
  check('命名より前の場面は対象に含めない', !after.e3_07_06 && !after.e3_04_05 && !after.e3_01_01);
  check('時代1（愛称のみ）では切り替え対象は無い', Object.keys(E.scenesAfterNaming(era1)).length === 0);
  check('時代2（命名場面なし）では切り替え対象は無い', Object.keys(E.scenesAfterNaming(era2)).length === 0);
  // 本文データ側：命名より後ろで「支援」の行は4行だけ（事前検証と一致）
  let shienAfter = 0, shienBefore = 0;
  era3.scenes.forEach((sc) => {
    (sc.lines || []).forEach((l) => {
      if (l.who !== '支援') return;
      if (after[sc.id]) shienAfter++; else shienBefore++;
    });
  });
  check('命名より後ろの「支援」行は4行（前は7行）', shienAfter === 4 && shienBefore === 7);
}
{
  const st = E.createState(era3.start);
  check('命名前は「支援」のまま', E.resolveSpeaker(st, '支援', true) === '支援');
  E.addName(st, 3, 'ミル', era3.partnerRole, 'name');
  check('候補名「ミル」で命名後は話者が切り替わる', E.resolveSpeaker(st, '支援', true) === 'ミル');
  check('命名より前の場面では切り替わらない', E.resolveSpeaker(st, '支援', false) === '支援');
  check('「支援」以外の話者は切り替わらない', E.resolveSpeaker(st, '成瀬', true) === '成瀬');
  const st2 = E.createState(era3.start);
  E.addName(st2, 3, 'ホシ', era3.partnerRole, 'name'); // 自由入力の名前
  check('自由入力の名前でも切り替わる', E.resolveSpeaker(st2, '支援', true) === 'ホシ');
  const st3 = E.createState(era1.start);
  E.addName(st3, 1, 'ケイサン', era1.partnerRole, 'nickname');
  check('時代1の愛称（nickname）では切り替わらない', E.getAiName(st3) === null && E.resolveSpeaker(st3, '支援', true) === '支援');
}
check('game.js が renderLine で resolveSpeaker を使う', gameSrc.includes('E.resolveSpeaker(state, line.who'));
check('game.js が命名後の場面一覧（buildAfterNamingKeys）を作る', gameSrc.includes('buildAfterNamingKeys'));

/* ---- トリビア第3回の解放 ---- */
{
  check('トリビア第3回は e3_09_08 の後に紐づく', trivia3.afterScene === 'e3_09_08' && trivia3.afterEra === 3 && trivia3.id === 'trivia3');
  check('時代3の最終場面 e3_09_08 は type:end', scenes3.e3_09_08.type === 'end');
  let allEnd = true;
  eachRoute(era3, (route) => { if (route[route.length - 1].scene !== 'e3_09_08') allEnd = false; });
  check('時代3の全ルートが e3_09_08（type:end）へ届く', allEnd);
  const store = E.createTriviaStore();
  E.unlockTrivia(store, trivia1.id);
  E.markTriviaRead(store, trivia1.id);
  E.unlockTrivia(store, trivia2.id);
  E.markTriviaRead(store, trivia2.id);
  E.unlockTrivia(store, trivia3.id); // handleEndScene が e3_09_08 で行う解放と同じ操作
  const restored = E.sanitizeTriviaStore(JSON.parse(JSON.stringify(store)));
  check('トリビア第3回が解放される', E.isTriviaUnlocked(restored, 'trivia3'));
  check('第1・2回の解放・既読状態が壊れない',
    E.isTriviaUnlocked(restored, 'trivia1') && E.isTriviaRead(restored, 'trivia1') &&
    E.isTriviaUnlocked(restored, 'trivia2') && E.isTriviaRead(restored, 'trivia2'));
}

/* ---- 全文ログに時代3が記録される（命名後の行は選んだ名前で） ---- */
{
  const store = E.createLogStore();
  E.logAppendLine(store, 3, 'e3_04_05:4', '支援', '（命名前の行）');
  E.logAppendChoice(store, 3, 'e3_07_07:name', '「ミル」と名付けた');
  E.logAppendLine(store, 3, 'e3_08_03:4', 'ミル', '記録は、揃えておきました。……昨夜は、よく眠れましたか');
  E.logFinalizeEra(store, 3, era3.title);
  const entry = E.getEraLog(store, 3);
  check('時代3の全文ログが確定する', !!entry && entry.era === 3);
  check('命名後の行は選んだ名前（ミル）で記録される',
    !!entry && entry.entries.some((e) => e.who === 'ミル'));
  check('命名前の行は「支援」のまま記録される',
    !!entry && entry.entries.some((e) => e.who === '支援'));
  check('命名の決定もログに残る',
    !!entry && entry.entries.some((e) => e.choice === '「ミル」と名付けた'));
  const restored = E.sanitizeLogStore(JSON.parse(JSON.stringify(store)));
  check('全文ログは保存・復元で時代3分が保たれる', E.hasEraLog(restored, 3));
  check('game.js の全文ログ記録が解決後の話者名を使う',
    gameSrc.includes('E.logAppendLine(logStore, eraOfScene(sc.id), key, who, text)'));
}

/* ---- 接続の配線（ソースレベルの確認） ---- */
check('sw.js の CACHE_VERSION が aibou-v26 に上がっている', swSrc.includes("CACHE_VERSION = 'aibou-v26'"));
check('sw.js の事前キャッシュに era3／trivia3 が含まれる',
  swSrc.includes("'./scenario/era3.json'") && swSrc.includes("'./scenario/trivia3.json'"));

console.log('\n結果: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
