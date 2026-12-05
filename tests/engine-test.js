/* 『相棒』試作：エンジン簡易テスト（Node）
 * 実行： node tests/engine-test.js
 * 場面遷移・パラメータ増減・資金連動の文体・命名と再会・セーブ版チェック・移行コードを通す。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const E = require('../engine.js');
const scenario = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scenario', 'era1.json'), 'utf8'));
const scenes = {};
scenario.scenes.forEach((s) => { scenes[s.id] = s; });

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log('PASS  ' + name); }
  else { failed++; console.log('FAIL  ' + name); }
}

/* 1. 場面リンク整合性：全ての next / choices.next が実在する */
let linksOk = true;
scenario.scenes.forEach((s) => {
  if (s.next && !scenes[s.next]) { linksOk = false; console.log('  missing next: ' + s.id + ' -> ' + s.next); }
  (s.choices || []).forEach((c) => { if (!scenes[c.next]) { linksOk = false; console.log('  missing choice next: ' + s.id); } });
});
check('場面リンクに切れがない', linksOk);
check('場面数は6〜10の範囲', scenario.scenes.length >= 6 && scenario.scenes.length <= 10);

/* 2. プレイ遷移シミュレーション：常に最初の選択肢を選んで最後まで進む */
let st = E.createState(scenario.start);
E.addPartner(st, scenario.era, scenario.partnerRole);
let cur = scenes[st.sceneId];
let guard = 0;
const visited = [];
while (cur && guard++ < 100) {
  visited.push(cur.id);
  if (cur.type === 'naming') {
    E.addName(st, scenario.era, cur.candidates[0], scenario.partnerRole);
    cur = scenes[cur.next];
  } else if (cur.choices && cur.choices.length) {
    E.applyEffects(st, cur.choices[0].effects);
    cur = scenes[cur.choices[0].next];
  } else if (cur.next) {
    cur = scenes[cur.next];
  } else break;
}
check('開始から終了場面まで到達できる', visited[visited.length - 1] === 'e1_s10');
check('全場面を通過した', visited.length === scenario.scenes.length);

/* 3. パラメータ増減：開始資金30→計算(-5)→計算機増設(-20)＝5、技術は10+10+15＝35 */
check('全周回の資金推移 30-5-20+30=35', st.params.funds === 35);
let st2 = E.createState(scenario.start);
E.applyEffects(st2, scenes.e1_s02.choices[0].effects);
E.applyEffects(st2, scenes.e1_s04.choices[0].effects);
check('資金 30-5-20=5', st2.params.funds === 5);
check('技術 10+10+15=35', st2.params.tech === 35);
check('パラメータは0未満にならない', (E.applyEffects(st2, { funds: -999 }), st2.params.funds === 0));

/* 4. 資金不足＝トークン不足の文体変化 */
const aiLine = scenes.e1_s05.lines.find((l) => l.ai);
const lowState = E.createState(scenario.start); lowState.params.funds = 5;
const richState = E.createState(scenario.start); richState.params.funds = 100;
check('資金不足で省エネ文体になる', E.pickAiLine(aiLine, lowState) === aiLine.ai.poor);
check('資金潤沢で饒舌な文体になる', E.pickAiLine(aiLine, richState) === aiLine.ai.rich);
check('省エネ文体は潤沢文体より短い', aiLine.ai.poor.length < aiLine.ai.rich.length);

/* 5. 命名と再会イベント判定（表記ゆれ吸収） */
let st3 = E.createState(scenario.start);
E.addName(st3, 1, 'ケイ', '技術者');
check('付けた名前が記録に残る', st3.names.length === 1 && st3.names[0].name === 'ケイ');
check('同じ名前（カタカナ）は再会と判定', !!E.checkReunion(st3.names, 'ケイ'));
check('ひらがな表記でも再会と判定', !!E.checkReunion(st3.names, 'けい'));
check('空白入りでも再会と判定', !!E.checkReunion(st3.names, ' ケ イ '));
check('違う名前は再会でない', !E.checkReunion(st3.names, 'テラ'));
const rec = E.addName(st3, 3, 'けい', '開発責任者');
check('再会した名前に reunion 印が付く', rec.reunion === true);

/* 6. セーブ：版チェックと欠落項目の初期値補完 */
const partial = { version: 1, sceneId: 'e1_s05', params: { tech: 42 } };
const mig = E.migrateSave(partial);
check('部分セーブを読み込める', mig.ok === true);
check('欠けた資金は初期値で埋まる', mig.state.params.funds === E.createState('x').params.funds);
check('既存の技術値は再計算されず保持', mig.state.params.tech === 42);
check('欠けた names は空配列で埋まる', Array.isArray(mig.state.names) && mig.state.names.length === 0);
check('版が新しすぎるセーブは拒否', E.migrateSave({ version: 99, sceneId: 'e1_s01' }).ok === false);
check('版番号なしは拒否', E.migrateSave({ sceneId: 'e1_s01' }).ok === false);
check('非オブジェクトは拒否', E.migrateSave('abc').ok === false);

/* 7. セーブ移行コード：往復と破損チェック */
const code = E.serializeExport(st);
const back = E.parseImport(code);
check('移行コードで書き出し→読み込みが往復する', back.ok === true && back.state.params.tech === st.params.tech && back.state.names.length === st.names.length);
check('接頭辞のないコードは拒否', E.parseImport('XXXX-not-a-code').ok === false);
check('壊れたコードは拒否', E.parseImport(E.EXPORT_PREFIX + '!!!not-base64!!!').ok === false);

/* 8. チェックポイント：全時代を通して checkpoint 場面が存在する */
check('チェックポイント場面がある', scenario.scenes.some((s) => s.checkpoint));

console.log('\n結果： ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
