/* 『相棒』時代4 エンジン接続テスト（Node）
 * 実行： node tests/era4-integration-test.js （pilot フォルダで）
 * 時代3接続と同じ型で、時代4の接続（2026-12-24、資金の下限36は本人の決定）を確認する。
 * - 時代3の終わりから「時代4へ進む」遷移と、資金の下限36への補充
 * - 引き継ぎ検証：時代3の全ての終わり方 × 時代4の全ルートで吸収なし
 *   （初回プレイ＝トークン割引あり／読み直し＝割引なし、の両方で確認する）
 * - 時代選択（開拓記録）に時代4が出て、読み直し開始でも下限36が効くこと
 * - トリビア第4回の解放
 * 時代1〜3専用の既存テストは回帰用にそのまま残してある。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const E = require(path.join(__dirname, '..', 'engine.js'));

function loadJson(p) { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', p), 'utf8')); }
const era1 = loadJson('scenario/era1.json');
const era2 = loadJson('scenario/era2.json');
const era3 = loadJson('scenario/era3.json');
const era4 = loadJson('scenario/era4.json');
const trivia1 = loadJson('scenario/trivia1.json');
const trivia2 = loadJson('scenario/trivia2.json');
const trivia3 = loadJson('scenario/trivia3.json');
const trivia4 = loadJson('scenario/trivia4.json');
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
const scenes4 = sceneMap(era4);

/* 全ルート列挙（era3-integration-test と同じ形。全場面が step として現れる） */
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

/* ---- 時代3の到達可能な最終資金（distinct）を求める ----
 * 時代3は下限27の補充で全ルート吸収なし（era3-integration-test で証明済み）ため、
 * 資金の推移はクランプなしの単純加算になる。よって最終資金は
 * 「補充後の開始資金（27,28,29,30,32 の5通り）＋ ルートごとの資金増減」で尽くせる。
 * 増減はエンジンの effectiveEffects（第8話以降の割引込み）と場面入場時の
 * setFlags を game.js の gotoScene と同じ順序で適用して計算する。 */
function era3RouteFundsDeltas() {
  const deltas = new Set();
  let routes = 0, allPassDiscountScene = true;
  eachRoute(era3, (route) => {
    routes++;
    if (!route.some((s) => s.scene === 'e3_08_01')) allPassDiscountScene = false;
    const st = E.createState(era3.start);
    let bal = 0;
    route.forEach((step) => {
      const sc = scenes3[step.scene];
      if (sc.setFlags) E.applyEffects(st, { flags: sc.setFlags });
      const eff = E.effectiveEffects(st, step.effects);
      if (typeof eff.funds === 'number') bal += eff.funds;
    });
    deltas.add(bal);
  });
  return { deltas: [...deltas], routes: routes, allPassDiscountScene: allPassDiscountScene };
}
const d3 = era3RouteFundsDeltas();
check('時代3のルート数は1,536', d3.routes === 1536);
check('時代3の全ルートが割引発動場面 e3_08_01 を通る（時代4は割引を引き継ぐ）', d3.allPassDiscountScene);
const finals3Funds = new Set();
[27, 28, 29, 30, 32].forEach((f) => { d3.deltas.forEach((d) => finals3Funds.add(f + d)); });
const f3 = [...finals3Funds].sort((a, b) => a - b);
check('時代3の最終資金は 2〜28 の全値（27通り）',
  f3.length === 27 && f3[0] === 2 && f3[f3.length - 1] === 28);

/* ---- 遷移と補充：時代3の終わり → 時代4へ進む ---- */
check('時代4の下限は36（budgetFloorFor）', E.budgetFloorFor(4) === 36 && E.ERA_BUDGET_FLOORS[4] === 36);
check('時代2・3の下限は不変（20／27）', E.budgetFloorFor(2) === 20 && E.budgetFloorFor(3) === 27);
{
  const st = E.createState(era3.start);
  st.params = { tech: 100, funds: 2, resources: 40 }; // 時代3の最悪の終わり方（資金2）
  E.addName(st, 1, 'ケイサン', era1.partnerRole, 'nickname');
  E.addName(st, 2, 'ノア', era2.partnerRole, 'nickname');
  E.addName(st, 3, 'ミル', era3.partnerRole, 'name');
  E.applyEffects(st, { flags: { token_discount: true } }); // 時代3第8話で立った割引
  E.advanceEra(st, era4.era, era4.start, era4.partnerRole);
  check('遷移後 era が 4 になる', st.era === 4);
  check('遷移後 sceneId／checkpoint が e4_01_01 になる',
    st.sceneId === 'e4_01_01' && st.checkpoint === 'e4_01_01' && st.lineIndex === 0);
  check('遷移で時代4の相棒「月面採掘のリーダー」が登録される',
    st.partners.some((p) => p.era === 4 && p.role === '月面採掘のリーダー'));
  check('時代1〜3の名前（names）が引き継がれる', st.names.length === 3);
  check('技術・資源は遷移で変わらない', st.params.tech === 100 && st.params.resources === 40);
  check('資金2の引き継ぎは下限36まで補充される', st.params.funds === 36);
  check('トークン割引は遷移後も引き継がれる', E.hasTokenDiscount(st));
}
{
  const rich = E.createState(era3.start);
  rich.params.funds = 28; // 時代3の最大の終わり方でも下限36に届かない
  E.advanceEra(rich, era4.era, era4.start, era4.partnerRole);
  check('時代3の最大資金28でも下限36まで補充される（全引き継ぎが36開始になる）', rich.params.funds === 36);
  const starts = [...new Set(f3.map((f) => Math.max(f, E.budgetFloorFor(4))))];
  check('補充後の distinct な開始資金は 36 の1通りだけ', starts.length === 1 && starts[0] === 36);
}
check('game.js が時代4シナリオとトリビア第4回を読み込む',
  gameSrc.includes("'scenario/era4.json'") && gameSrc.includes("'scenario/trivia4.json'"));

/* ---- 引き継ぎ検証：時代4の全ルートで、資金が一度も払い切れなくならない ----
 * 残高は下限0で丸めずに追い、マイナスになる＝コストが吸収される、として検出する。
 * 初回プレイは時代3の割引を引き継ぐが、読み直し（startEraReplay）はフラグを
 * 消すため割引なしで時代4を遊ぶことになる。下限36は割引なし前提で決めた値なので、
 * 両方の条件で吸収なしを確認する。 */
function simulateEra4Funds(startFunds, withDiscount) {
  let absorbed = false, reachedEnd = true, routes = 0, minBal = Infinity;
  eachRoute(era4, (route) => {
    routes++;
    const st = E.createState(era4.start);
    if (withDiscount) E.applyEffects(st, { flags: { token_discount: true } });
    let bal = startFunds;
    route.forEach((step) => {
      const sc = scenes4[step.scene];
      if (sc.setFlags) E.applyEffects(st, { flags: sc.setFlags });
      const eff = E.effectiveEffects(st, step.effects);
      if (typeof eff.funds === 'number') {
        bal += eff.funds;
        if (bal < minBal) minBal = bal;
        if (bal < 0) absorbed = true;
      }
    });
    if (route[route.length - 1].scene !== 'e4_08_08') reachedEnd = false;
  });
  return { absorbed: absorbed, reachedEnd: reachedEnd, routes: routes, minBal: minBal };
}
{
  const r = simulateEra4Funds(36, true);
  check('時代4のルート数は256', r.routes === 256);
  check('時代4の全ルートが e4_08_08（type:end）へ届く', r.reachedEnd);
  check('割引あり（初回プレイ）・開始36で吸収なし', !r.absorbed);
  check('割引あり・開始36の最小残高は17', r.minBal === 17);
  const r2 = simulateEra4Funds(36, false);
  check('割引なし（読み直し）・開始36でも吸収なし', !r2.absorbed && r2.reachedEnd);
  check('割引なし・開始36の最小残高は0（下限36が過不足ない値）', r2.minBal === 0);
  check('割引なし・開始35では吸収が起きる（下限36の根拠）', simulateEra4Funds(35, false).absorbed === true);
  check('割引なし・開始30（初期値の素通し）では吸収が起きる', simulateEra4Funds(30, false).absorbed === true);
  check('補充なし・時代3最低の資金2では割引ありでも吸収が起きる（補充の必要性）',
    simulateEra4Funds(2, true).absorbed === true);
}

/* ---- 時代選択（開拓記録）に時代4が出る／読み直し開始 ---- */
{
  const store = E.createProgressStore();
  check('初期状態では時代4は読み終えていない', !E.isEraFinished(store, 4));
  E.markEraFinished(store, 4);
  const restored = E.sanitizeProgressStore(JSON.parse(JSON.stringify(store)));
  check('時代4の読み終え記録が保存・復元で保たれる', E.isEraFinished(restored, 4));
  check('finishedEras に時代4が含まれる', E.finishedEras(restored).indexOf(4) >= 0);
}
check('game.js の時代選択は読み込んだシナリオ一覧から時代を並べる（時代4が自動で出る）',
  gameSrc.includes('Object.keys(scenarios)') && gameSrc.includes('E.isEraFinished(progressStore, n)'));
{
  const st = E.createState(era4.start);
  st.params = { tech: 120, funds: 5, resources: 50 };
  E.addName(st, 3, 'ミル', era3.partnerRole, 'name');
  E.addName(st, 4, '（時代4で付けた名前）', era4.partnerRole, 'name');
  E.applyEffects(st, { flags: { token_discount: true } });
  E.startEraReplay(st, era4.era, era4.start, era4.partnerRole);
  check('読み直し開始で時代4の頭（e4_01_01）に戻る', st.era === 4 && st.sceneId === 'e4_01_01' && st.checkpoint === 'e4_01_01');
  check('読み直しでも資金は下限36まで補充される', st.params.funds === 36);
  check('読み直しではフラグが消える（割引は時代3側で改めて立つ）', !E.hasTokenDiscount(st));
  check('読み直しでは時代4以降の名前は作り直され、時代3までの名前が残る',
    st.names.length === 1 && st.names[0].era === 3);
  check('読み直しで時代4の相棒が登録される',
    st.partners.some((p) => p.era === 4 && p.role === '月面採掘のリーダー'));
}

/* ---- トリビア第4回の解放 ---- */
{
  check('トリビア第4回は e4_08_08 の後に紐づく', trivia4.afterScene === 'e4_08_08' && trivia4.afterEra === 4 && trivia4.id === 'trivia4');
  check('トリビア第4回の回数は4', trivia4.no === 4);
  check('時代4の最終場面 e4_08_08 は type:end', scenes4.e4_08_08.type === 'end');
  let allEnd = true;
  eachRoute(era4, (route) => { if (route[route.length - 1].scene !== 'e4_08_08') allEnd = false; });
  check('時代4の全ルートが e4_08_08（type:end）へ届く', allEnd);
  const store = E.createTriviaStore();
  [trivia1, trivia2, trivia3].forEach((t) => { E.unlockTrivia(store, t.id); E.markTriviaRead(store, t.id); });
  E.unlockTrivia(store, trivia4.id); // handleEndScene が e4_08_08 で行う解放と同じ操作
  const restored = E.sanitizeTriviaStore(JSON.parse(JSON.stringify(store)));
  check('トリビア第4回が解放される', E.isTriviaUnlocked(restored, 'trivia4'));
  check('第1〜3回の解放・既読状態が壊れない',
    [trivia1, trivia2, trivia3].every((t) => E.isTriviaUnlocked(restored, t.id) && E.isTriviaRead(restored, t.id)));
}

/* ---- 全文ログに時代4が記録される ---- */
{
  const store = E.createLogStore();
  E.logAppendLine(store, 4, 'e4_01_01:0', '宮田', '（時代4の行）');
  E.logAppendChoice(store, 4, 'e4_02_03:choice', '掘削を続ける');
  E.logFinalizeEra(store, 4, era4.title);
  const entry = E.getEraLog(store, 4);
  check('時代4の全文ログが確定する', !!entry && entry.era === 4 && entry.title === era4.title);
  const restored = E.sanitizeLogStore(JSON.parse(JSON.stringify(store)));
  check('全文ログは保存・復元で時代4分が保たれる', E.hasEraLog(restored, 4));
}

/* ---- 時代4の途中のセーブの読み込み（後方互換：SAVE_VERSION は2のまま） ---- */
{
  const save = {
    version: 2, era: 4, sceneId: 'e4_05_03', lineIndex: 0, checkpoint: 'e4_05_01',
    params: { tech: 130, funds: 20, resources: 60 },
    flags: { token_discount: true },
    names: [{ era: 3, name: 'ミル', by: era3.partnerRole, kind: 'name', reunion: false }],
    partners: [{ era: 4, role: era4.partnerRole }], updatedAt: '2026-12-24T00:00:00.000Z'
  };
  const res = E.migrateSave(JSON.parse(JSON.stringify(save)));
  check('時代4の版2セーブが移行できる', res.ok === true);
  check('移行後も場面・資金・割引フラグが保持される',
    res.ok && res.state.sceneId === 'e4_05_03' && res.state.params.funds === 20 && E.hasTokenDiscount(res.state));
  check('読み込みでは資金補充は起きない（補充は遷移の瞬間だけ）', res.ok && res.state.params.funds === 20);
  check('SAVE_VERSION は2のまま', E.SAVE_VERSION === 2);
}

/* ---- 挿絵と sw.js の事前キャッシュ ---- */
{
  const imgs = era4.scenes.map((s) => s.img);
  check('時代4の全64場面に img が設定されている', imgs.length === 64 && imgs.every((i) => typeof i === 'string' && i));
  check('img は全て art/e4_ で始まる', imgs.every((i) => i.indexOf('art/e4_') === 0));
  check('挿絵ファイルが実在する（64枚）',
    imgs.every((i) => fs.existsSync(path.join(__dirname, '..', i))));
  check('sw.js の事前キャッシュに全64枚が含まれる',
    imgs.every((i) => swSrc.includes("'./" + i + "'")));
}

/* ---- 接続の配線（ソースレベルの確認） ---- */
check('sw.js の CACHE_VERSION が aibou-v49 に上がっている', swSrc.includes("CACHE_VERSION = 'aibou-v49'"));
check('sw.js の事前キャッシュに era4／trivia4 が含まれる',
  swSrc.includes("'./scenario/era4.json'") && swSrc.includes("'./scenario/trivia4.json'"));

console.log('\n結果: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
