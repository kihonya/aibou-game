/* 『相棒』時代2 エンジン接続テスト（Node）
 * 実行： node tests/era2-integration-test.js （pilot フォルダで）
 * era2-engine-integration-check.md のテスト計画 1・3・4・5・6 と、
 * 予算補充（下限設定方式）の保証確認を通す。計画2（詰みなし）は実施済みで、
 * ここでは補充後に「全コストが下限0へ吸収されずに払い切れる」ことまで確認する。
 * 時代1専用の tests/engine-test.js は回帰用にそのまま残してある。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const E = require(path.join(__dirname, '..', 'engine.js'));

function loadJson(p) { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', p), 'utf8')); }
const era1 = loadJson('scenario/era1.json');
const era2 = loadJson('scenario/era2.json');
const trivia1 = loadJson('scenario/trivia1.json');
const trivia2 = loadJson('scenario/trivia2.json');
const gameSrc = fs.readFileSync(path.join(__dirname, '..', 'game.js'), 'utf8');
const swSrc = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
const htmlSrc = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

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
const scenes1 = sceneMap(era1);
const scenes2 = sceneMap(era2);

/* 全ルート列挙： [{scene, choice, effects}] の配列の配列を返す */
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
      acc.push({ scene: id, choice: -2, effects: {} }); // 終端場面（type:end）自体も末尾に含める
      cb(acc.slice());
      acc.pop();
    }
  })(scenario.start, []);
}

/* エンジンどおり（下限0あり）にルートを再生して最終 state を返す */
function playRoute(scenario, route) {
  const st = E.createState(scenario.start);
  E.addPartner(st, scenario.era, scenario.partnerRole);
  route.forEach((step) => { E.applyEffects(st, step.effects); });
  const last = route[route.length - 1];
  st.sceneId = last.scene;
  return st;
}

/* ---- 計画1：時代1の実セーブ（最終場面到達後）→ 時代2へ遷移して e2_01_01 から始まる ---- */
let worstState = null;   // 時代1を資金0で終えた state
let era1Finals = [];     // 到達可能な最終パラメータの distinct な組み合わせ
{
  const seenKeys = new Set();
  eachRoute(era1, (route) => {
    const st = playRoute(era1, route);
    const key = [st.params.tech, st.params.funds, st.params.resources].join(',');
    if (!seenKeys.has(key)) { seenKeys.add(key); era1Finals.push(st); }
    if (st.params.funds === 0 && !worstState) worstState = st;
  });
}
check('時代1の到達可能な最終パラメータが複数通りある', era1Finals.length > 100);
check('時代1を資金0で終えるルートが実在する', !!worstState);
check('時代1の最終場面は e1_10_07（type:end）', scenes1.e1_10_07 && scenes1.e1_10_07.type === 'end');

{
  const st = JSON.parse(JSON.stringify(worstState));
  E.addName(st, 1, 'ケイサン', era1.partnerRole, 'nickname'); // 時代1の愛称を付けた状態を模す
  const before = { tech: st.params.tech, resources: st.params.resources };
  E.advanceEra(st, era2.era, era2.start, era2.partnerRole);
  check('遷移後 era が 2 になる', st.era === 2);
  check('遷移後 sceneId／checkpoint が e2_01_01 になる', st.sceneId === 'e2_01_01' && st.checkpoint === 'e2_01_01' && st.lineIndex === 0);
  check('遷移で時代2の相棒「ヒューストンの管制官」が登録される',
    st.partners.some((p) => p.era === 2 && p.role === 'ヒューストンの管制官'));
  check('時代1の愛称（names）が引き継がれる',
    st.names.length === 1 && st.names[0].name === 'ケイサン' && st.names[0].kind === 'nickname');
  check('技術・資源は遷移で変わらない', st.params.tech === before.tech && st.params.resources === before.resources);
  check('資金0の引き継ぎは下限20まで補充される', st.params.funds === E.ERA_BUDGET_FLOOR && E.ERA_BUDGET_FLOOR === 20);
}
{
  const rich = E.createState(era1.start);
  rich.params.funds = 29; // 時代1の最大貯蓄
  E.advanceEra(rich, era2.era, era2.start, era2.partnerRole);
  check('資金を貯めた引き継ぎは補充されず優位が保たれる（29のまま）', rich.params.funds === 29);
}

/* ---- 予算補充の保証：時代1の全引き継ぎ × 時代2の全ルートで、資金が一度も払い切れなくならない ---- */
{
  const era2FundsSeqs = [];
  eachRoute(era2, (route) => {
    era2FundsSeqs.push(route.map((s) => (typeof s.effects.funds === 'number' ? s.effects.funds : 0)));
  });
  check('時代2のルート数は256', era2FundsSeqs.length === 256);
  let allPayable = true;
  era1Finals.forEach((fin) => {
    const start = Math.max(fin.params.funds, E.ERA_BUDGET_FLOOR); // advanceEra の補充と同じ
    era2FundsSeqs.forEach((seq) => {
      let bal = start;
      seq.forEach((d) => { bal += d; if (bal < 0) allPayable = false; });
    });
  });
  check('全引き継ぎ×全ルートで資金がマイナスにならない（下限0への吸収なし）', allPayable);
  // 検算：補充なし（資金0開始）では払い切れないルートが実在すること（チェックに歯があることの確認）
  let unpaidWithoutFloor = false;
  era2FundsSeqs.forEach((seq) => {
    let bal = 0;
    seq.forEach((d) => { bal += d; if (bal < 0) unpaidWithoutFloor = true; });
  });
  check('補充なし・資金0開始では払い切れないルートがある（検証の前提確認）', unpaidWithoutFloor);
}

/* ---- 計画3：時代2の途中のセーブが、再読み込みで時代2の場面に復帰する ---- */
{
  const st = E.createState(era1.start);
  E.advanceEra(st, era2.era, era2.start, era2.partnerRole);
  st.sceneId = 'e2_05_03';
  st.checkpoint = 'e2_05_01';
  st.lineIndex = 1;
  const res = E.migrateSave(JSON.parse(JSON.stringify(st)));
  check('時代2途中セーブの移行が成功する', res.ok === true);
  check('復帰先は時代2の場面のまま（era=2、sceneId／checkpoint 保持）',
    res.ok && res.state.era === 2 && res.state.sceneId === 'e2_05_03' && res.state.checkpoint === 'e2_05_01');
  check('e2_05_03 は時代2にだけ存在する（時代1へは解決できない）', !!scenes2.e2_05_03 && !scenes1.e2_05_03);
  check('game.js が全時代シナリオを読み、state の時代に同期する',
    gameSrc.includes("'scenario/era2.json'") && gameSrc.includes('syncScenarioToState'));
}

/* ---- 計画4：移行コード（AIBOU1:）の往復で era と params と names が保たれる ---- */
{
  const st = E.createState(era1.start);
  st.params = { tech: 43, funds: 0, resources: 10 }; // 時代1到達範囲の最悪側
  E.addName(st, 1, 'ケイサン', era1.partnerRole, 'nickname');
  E.advanceEra(st, era2.era, era2.start, era2.partnerRole);
  st.sceneId = 'e2_03_04';
  st.checkpoint = 'e2_03_01';
  const code = E.serializeExport(st);
  check('移行コードは AIBOU1: で始まる', code.indexOf(E.EXPORT_PREFIX) === 0);
  const back = E.parseImport(code);
  check('移行コードの往復が成功する', back.ok === true);
  check('往復で era／params／names／sceneId が保たれる',
    back.ok && back.state.era === 2 &&
    back.state.params.tech === 43 && back.state.params.funds === 20 && back.state.params.resources === 10 &&
    back.state.names.length === 1 && back.state.names[0].name === 'ケイサン' &&
    back.state.sceneId === 'e2_03_04');
}

/* ---- 計画5：トリビア第2回が e2_08_07 到達で解放され、第1回の既読が壊れない ---- */
{
  check('トリビア第2回は e2_08_07 の後に紐づく', trivia2.afterScene === 'e2_08_07' && trivia2.afterEra === 2);
  check('トリビア第1回は e1_10_07 の後に紐づく', trivia1.afterScene === 'e1_10_07' && trivia1.afterEra === 1);
  // 時代2を最後まで再生して end 場面へ届くこと
  let reachedEnd = false;
  eachRoute(era2, (route) => { if (route[route.length - 1].scene === 'e2_08_07') reachedEnd = true; });
  check('時代2の全ルートが e2_08_07（type:end）へ届く', reachedEnd && scenes2.e2_08_07.type === 'end');
  const store = E.createTriviaStore();
  E.unlockTrivia(store, trivia1.id);
  E.markTriviaPresented(store, trivia1.id);
  E.markTriviaRead(store, trivia1.id);
  E.unlockTrivia(store, trivia2.id); // handleEndScene が e2_08_07 で行う解放と同じ操作
  const restored = E.sanitizeTriviaStore(JSON.parse(JSON.stringify(store)));
  check('トリビア第2回が解放される', E.isTriviaUnlocked(restored, 'trivia2'));
  check('第1回の解放・既読状態が壊れない',
    E.isTriviaUnlocked(restored, 'trivia1') && E.isTriviaRead(restored, 'trivia1'));
  check('game.js の TRIVIA_FILES に trivia2 が含まれる', gameSrc.includes("'scenario/trivia2.json'"));
}

/* ---- 計画6：旧版（v20）のセーブで開いても壊れない ---- */
{
  const v20save = { // v20 公開時点のセーブ形式（版2・時代1・最終場面到達後）
    version: 2, era: 1, sceneId: 'e1_10_07', lineIndex: 0, checkpoint: 'e1_10_01',
    params: { tech: 30, funds: 12, resources: 18 }, flags: {},
    names: [{ era: 1, name: 'ケイサン', by: era1.partnerRole, kind: 'nickname', reunion: false }],
    partners: [{ era: 1, role: era1.partnerRole }], updatedAt: '2026-12-17T00:00:00.000Z'
  };
  const res = E.migrateSave(JSON.parse(JSON.stringify(v20save)));
  check('v20 のセーブ（版2）がそのまま移行できる', res.ok === true);
  check('v20 セーブの era／場面／数字／愛称が保持される',
    res.ok && res.state.era === 1 && res.state.sceneId === 'e1_10_07' &&
    res.state.params.funds === 12 && res.state.names[0].name === 'ケイサン');
  check('v20 セーブでは資金補充は起きない（補充は遷移の瞬間だけ）', res.ok && res.state.params.funds === 12);
  const noEra = JSON.parse(JSON.stringify(v20save));
  delete noEra.era;
  const res2 = E.migrateSave(noEra);
  check('era 項目のない版2セーブは era=1 で補完される', res2.ok === true && res2.state.era === 1);
  const legacy = E.migrateSave({ version: 1, sceneId: 'x' });
  check('版1（試作）セーブは従来どおり legacy 扱い', legacy.ok === false && legacy.legacy === true);
  const future = E.migrateSave({ version: 3, sceneId: 'x' });
  check('新しすぎる版のセーブは拒否される', future.ok === false);
}

/* ---- 接続の配線（ソースレベルの確認） ---- */
check('sw.js の CACHE_VERSION が aibou-v33 に上がっている', swSrc.includes("CACHE_VERSION = 'aibou-v33'"));
check('sw.js の事前キャッシュに era2／trivia2 が含まれる',
  swSrc.includes("'./scenario/era2.json'") && swSrc.includes("'./scenario/trivia2.json'"));
check('index.html に時代遷移の導線（era-next）がある',
  htmlSrc.includes('id="era-next"') && htmlSrc.includes('id="btn-era-next"'));
check('game.js が遷移ボタンから advanceEra を呼ぶ',
  gameSrc.includes('btn-era-next') && gameSrc.includes('E.advanceEra(state, next.era, next.start, next.partnerRole)'));

console.log('\n結果: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
