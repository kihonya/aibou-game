/* 『相棒』パイロット版（時代1 本番シナリオ）：エンジン簡易テスト（Node）
 * 実行： node tests/engine-test.js （pilot フォルダで）
 * pilot のエンジン（../engine.js、セーブ形式 版2）を使い、
 * リンク整合・全場面到達・話構成・パラメータ推移・資金連動の文体・命名（愛称 kind）・
 * セーブ版2移行と試作セーブの扱い・移行コード往復を通す。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const E = require(path.join(__dirname, '..', 'engine.js'));
const scenario = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scenario', 'era1.json'), 'utf8'));
const scenes = {};
scenario.scenes.forEach((s) => { scenes[s.id] = s; });

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log('PASS  ' + name); }
  else { failed++; console.log('FAIL  ' + name); }
}
const epOf = (id) => id.split('_')[1];

/* 1. 話の構成：10話 × 7場面、各話の頭がチェックポイント */
const eps = {};
scenario.scenes.forEach((s) => { (eps[epOf(s.id)] = eps[epOf(s.id)] || []).push(s); });
const epKeys = Object.keys(eps).sort();
check('話数は10話', epKeys.length === 10);
check('各話は6〜10場面（実際は7場面）', epKeys.every((k) => eps[k].length >= 6 && eps[k].length <= 10));
check('各話の頭場面がチェックポイント', epKeys.every((k) => eps[k][0].checkpoint === true));
check('場面IDに重複がない', new Set(scenario.scenes.map((s) => s.id)).size === scenario.scenes.length);
check('開始場面が第1話の頭', scenario.start === eps['01'][0].id && !!scenes[scenario.start]);

/* 2. 場面リンク整合性 */
let linksOk = true;
scenario.scenes.forEach((s) => {
  if (s.next && !scenes[s.next]) { linksOk = false; console.log('  missing next: ' + s.id + ' -> ' + s.next); }
  (s.choices || []).forEach((c) => { if (!scenes[c.next]) { linksOk = false; console.log('  missing choice next: ' + s.id); } });
});
check('場面リンクに切れがない', linksOk);

/* 3. 到達可能性：start から next / choices をたどって全場面へ届く */
const seen = new Set([scenario.start]);
const queue = [scenario.start];
while (queue.length) {
  const cur = scenes[queue.shift()];
  const outs = [];
  if (cur.next) outs.push(cur.next);
  (cur.choices || []).forEach((c) => outs.push(c.next));
  outs.forEach((n) => { if (!seen.has(n)) { seen.add(n); queue.push(n); } });
}
check('全場面が開始場面から到達可能', seen.size === scenario.scenes.length);

/* 4. 終端：type=end は1つだけ、最終話の末尾で next=null */
const ends = scenario.scenes.filter((s) => s.type === 'end');
check('終了場面は1つだけ', ends.length === 1);
check('終了場面は最終話の最後で next が null', ends.length === 1 && epOf(ends[0].id) === '10' && ends[0].next === null);

/* 5. プレイ遷移シミュレーション（常に choiceIdx 番目の選択肢を選ぶ） */
function playthrough(choiceIdx) {
  const st = E.createState(scenario.start);
  E.addPartner(st, scenario.era, scenario.partnerRole);
  let cur = scenes[st.sceneId];
  let guard = 0;
  const visited = [];
  const fundsAt = {};
  let neverNegative = true;
  while (cur && guard++ < 500) {
    visited.push(cur.id);
    fundsAt[cur.id] = st.params.funds;
    if (cur.type === 'naming') {
      E.addName(st, scenario.era, cur.candidates[0], scenario.partnerRole, cur.kind);
      cur = scenes[cur.next];
    } else if (cur.choices && cur.choices.length) {
      const ch = cur.choices[Math.min(choiceIdx, cur.choices.length - 1)];
      E.applyEffects(st, ch.effects);
      if (st.params.tech < 0 || st.params.funds < 0 || st.params.resources < 0) neverNegative = false;
      cur = scenes[ch.next];
    } else if (cur.next) {
      cur = scenes[cur.next];
    } else break;
  }
  return { st, visited, fundsAt, neverNegative };
}
const first = playthrough(0);
const last = playthrough(99);
check('最初の選択肢ルートで終了場面まで到達', first.visited[first.visited.length - 1] === ends[0].id);
check('最後の選択肢ルートで終了場面まで到達', last.visited[last.visited.length - 1] === ends[0].id);
check('両ルートとも全場面を通過', first.visited.length === scenario.scenes.length && last.visited.length === scenario.scenes.length);
check('パラメータはどのルートでも0未満にならない', first.neverNegative && last.neverNegative);
check('命名が記録に残る', first.st.names.length === 1 && first.st.names[0].name === 'ケイ' && first.st.names[0].era === 1);
check('時代1の命名は愛称（kind=nickname）として残る', first.st.names[0].kind === 'nickname');

/* 6. 資金不足＝トークン不足：第5話の ai 行は両ルートとも資金15未満で poor になる */
const ep5AiScenes = eps['05'].filter((s) => s.lines.some((l) => l.ai));
check('第5話に ai バリアント行がある（2場面）', ep5AiScenes.length === 2);
check('第5話突入時は両ルートとも資金が不足ライン未満',
  ep5AiScenes.every((s) => first.fundsAt[s.id] < E.FUNDS_LOW && last.fundsAt[s.id] < E.FUNDS_LOW));
ep5AiScenes.forEach((s) => {
  const line = s.lines.find((l) => l.ai);
  const lowSt = E.createState(scenario.start); lowSt.params.funds = 5;
  const richSt = E.createState(scenario.start); richSt.params.funds = 100;
  check(s.id + ' 資金不足で省エネ文体', E.pickAiLine(line, lowSt) === line.ai.poor);
  check(s.id + ' 資金潤沢で饒舌文体', E.pickAiLine(line, richSt) === line.ai.rich);
  check(s.id + ' 省エネ文体は潤沢文体より短い', line.ai.poor.length < line.ai.rich.length);
});
/* 第9話の ai 行はルートで文体が変わりうる（資金回復の取り方で rich/poor 両様） */
const ep9Ai = eps['09'].find((s) => s.lines.some((l) => l.ai));
check('第9話の ai 場面は高資金ルートで rich・低資金ルートで poor になりうる',
  first.fundsAt[ep9Ai.id] >= E.FUNDS_LOW && last.fundsAt[ep9Ai.id] < E.FUNDS_LOW);

/* 7. 命名場面の形：最終話、候補3つ＋由来メモ、kind=nickname（愛称） */
const naming = scenario.scenes.find((s) => s.type === 'naming');
check('命名場面が最終話にある', !!naming && epOf(naming.id) === '10');
check('命名候補は3つ', !!naming && naming.candidates.length === 3);
check('候補全てに由来メモがある', !!naming && naming.candidates.every((c) => naming.candidateNotes && naming.candidateNotes[c]));
check('時代1の命名場面に kind=nickname が付いている', !!naming && naming.kind === 'nickname');

/* 7b. 第7話（アポロ1号）の選択肢場面は hideEffects で数字を出さない */
check('e1_07_04 に hideEffects が付いている', scenes['e1_07_04'].hideEffects === true);
check('hideEffects は e1_07_04 だけ', scenario.scenes.filter((s) => s.hideEffects).length === 1);

/* 7c. 時代1の計算機は「しゃべらない」：出力は印字された紙としてのみ出す（2026-12-06 文章の作法） */
const allLines = [];
scenario.scenes.forEach((s) => s.lines.forEach((l) => allLines.push(l)));
check('話者「計算機」のセリフ行が存在しない', allLines.every((l) => l.who !== '計算機'));
const printLines = allLines.filter((l) => l.who === '計算機の印字');
check('計算機の出力は全て「計算機の印字」として出る', printLines.length >= 8);
check('印字の本文は片仮名の電文調（ひらがな・英字の人格的発話がない）',
  printLines.every((l) => {
    const t = l.text || ((l.ai || {}).rich + (l.ai || {}).poor);
    return !/[ぁ-んa-zA-Z]/.test(t);
  }));
const aiLines = [];
scenario.scenes.forEach((s) => s.lines.forEach((l) => { if (l.ai) aiLines.push(l); }));
check('ai バリアント行が5場面分ある', aiLines.length === 5);
check('ai 行の話者は全て「計算機の印字」', aiLines.every((l) => l.who === '計算機の印字'));
check('ai 文は全て電文調で始まる', aiLines.every((l) => /^(ホウコク|ケイサン)/.test(l.ai.rich) && /^(ホウコク|ケイサン)/.test(l.ai.poor)));
check('ai 文に感情・冗談の表現が混ざっていない',
  aiLines.every((l) => !/(素晴らしい|嬉しい|ウレシイ|気持ち|任せてください|冴えています)/.test(l.ai.rich + l.ai.poor)));

/* 7d. 文章の作法：語りの主体は相棒人間（細谷）の手記。「記録」は骨格のみで主体にしない */
const whoCount = {};
allLines.forEach((l) => { whoCount[l.who] = (whoCount[l.who] || 0) + 1; });
const topWho = Object.keys(whoCount).sort((a, b) => whoCount[b] - whoCount[a])[0];
check('最も多い話者は手記の筆者（細谷）', topWho === '細谷');
check('「記録」の行は全体の3割未満（主体ではない）', (whoCount['記録'] || 0) < allLines.length * 0.3);
check('掛け合いの相手（澄子・大槻課長）の行がある', (whoCount['澄子'] || 0) >= 5 && (whoCount['大槻課長'] || 0) >= 5);

/* 7e. 史実の骨格チェック（修正済みの事実を守る） */
const fullText = allLines.map((l) => l.text || '').join('\n');
check('第9話の着陸は「人が初めて立った」表現', fullText.includes('人類が初めて、別の天体の地面に立った'));
check('誤った「機械を着けた」表現が残っていない', !fullText.includes('機械を着けた'));
check('ライカは帰ってこなかったことに触れている', fullText.includes('ライカは、帰ってこなかった'));
check('アポロ8号の後に9号・10号の試験が残る記述がある', fullText.includes('着陸船の試験飛行が2度'));
check('計画名の由来に触れる誤読表現がない', !fullText.includes('計画の名前になった'));

/* 8. 字数：各話 1,000〜1,300字（ai 行は rich/poor 両方を数える。2026-12-06 作法で厚めに） */
const counts = {};
scenario.scenes.forEach((s) => {
  let c = 0;
  s.lines.forEach((l) => { if (l.text) c += l.text.length; if (l.ai) c += l.ai.rich.length + l.ai.poor.length; });
  counts[epOf(s.id)] = (counts[epOf(s.id)] || 0) + c;
});
epKeys.forEach((k) => console.log('  第' + k + '話: ' + counts[k] + '字'));
check('各話の字数が1,000〜1,300字の範囲', epKeys.every((k) => counts[k] >= 1000 && counts[k] <= 1300));

/* 9. セーブ：版2チェック・初期値補完・移行コード往復 */
check('エンジンのセーブ版は2', E.SAVE_VERSION === 2);
const mig = E.migrateSave({ version: 2, sceneId: 'e1_05_02', params: { tech: 42 } });
check('版2の部分セーブを読み込める', mig.ok === true);
check('既存の現在値は再計算されず保持', mig.state.params.tech === 42);
check('欠けた場面IDは先頭場面で埋める', E.migrateSave({ version: 2 }).state.sceneId === 'e1_01_01');
check('版が新しすぎるセーブは拒否', E.migrateSave({ version: 99, sceneId: 'e1_01_01' }).ok === false);
/* 版1（試作）のセーブは引き継がない：legacy として返し、呼び出し側が退避＋初期化する */
const legacy = E.migrateSave({ version: 1, sceneId: 'e1_s10', params: { tech: 42 }, names: [{ era: 1, name: 'ケイ', by: '試作' }] });
check('版1（試作）のセーブは legacy として拒否', legacy.ok === false && legacy.legacy === true);
const legacyCode = E.serializeExport(Object.assign(E.createState('e1_s01'), { version: 1 }));
const legacyBack = E.parseImport(legacyCode);
check('版1の移行コードも legacy として拒否', legacyBack.ok === false && legacyBack.legacy === true);
/* 名前レコードの型検査：文字列でない名前は取り込まない、kind は保持する */
const san = E.migrateSave({ version: 2, sceneId: 'e1_01_01', names: [
  { era: 1, name: 'ケイ', by: '計算手あがりの若手技術者', kind: 'nickname' },
  { era: 1, name: 123, by: 'x' },
  'not-an-object'
], partners: [{ era: 1, role: '計算手あがりの若手技術者' }, { era: 1, role: 42 }] });
check('名前レコードは型検査を通ったものだけ残る', san.ok === true && san.state.names.length === 1 && san.state.names[0].kind === 'nickname');
check('相棒レコードも型検査を通ったものだけ残る', san.ok === true && san.state.partners.length === 1);
const code = E.serializeExport(first.st);
const back = E.parseImport(code);
check('移行コードが往復する', back.ok === true && back.state.names.length === 1 && back.state.params.tech === first.st.params.tech);
check('移行コード往復で愛称 kind が保持される', back.ok === true && back.state.names[0].kind === 'nickname');
check('壊れたコードは拒否', E.parseImport(E.EXPORT_PREFIX + '!!!not-base64!!!').ok === false);
/* 表記ゆれ寄せ：半角カナ・英字大小も再会判定で一致する */
check('半角カナの名前も再会判定で一致', !!E.checkReunion([{ era: 1, name: 'ケイ' }], 'ｹｲ'));
check('英字の大小違いも再会判定で一致', !!E.checkReunion([{ era: 3, name: 'Nova' }], 'NOVA'));

console.log('\n結果： ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
