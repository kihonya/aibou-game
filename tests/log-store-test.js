/* 『相棒』全文ログ（自分の選んだ道）テスト（Node）
 * 実行： node tests/log-store-test.js （pilot フォルダで）
 * 時代クリア後に開拓記録から読み返す全文ログの仕組みを通す：
 * - 表示した行と選んだ選択肢が、歩いた順に記録される
 * - 中断・再開（場面の頭から表示し直す）でも二重記録されず、続きから貯まる
 * - 時代を読み終えた時点で確定し、時代遷移でも確定する
 * - 再プレイは完走した時点で最新の完走分に置き換わり、途中では完走済みを消さない
 * - ログの無い時代・壊れたストアの扱い
 * - セーブ（版2）には混ぜない：版は上げず、既存セーブは従来どおり読める
 */
'use strict';
const fs = require('fs');
const path = require('path');
const E = require(path.join(__dirname, '..', 'engine.js'));
const era1 = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scenario', 'era1.json'), 'utf8'));
const era2 = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scenario', 'era2.json'), 'utf8'));
const scenes = {};
[era1, era2].forEach((sc) => sc.scenes.forEach((s) => { scenes[s.id] = s; }));
const gameSrc = fs.readFileSync(path.join(__dirname, '..', 'game.js'), 'utf8');
const htmlSrc = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const swSrc = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log('PASS  ' + name); }
  else { failed++; console.log('FAIL  ' + name); }
}
/* localStorage の往復（JSON化して清掃し直す）を模す */
const roundTrip = (store) => E.sanitizeLogStore(JSON.parse(JSON.stringify(store)));

/* ---- 1. 行と選択肢が順序どおり記録される ---- */
{
  const store = E.createLogStore();
  E.logAppendLine(store, 1, 'e1_01_01:0', '細谷', '一行目');
  E.logAppendLine(store, 1, 'e1_01_01:1', '', '地の文');
  E.logAppendChoice(store, 1, 'e1_01_01:c0', '選んだ選択肢');
  E.logAppendLine(store, 1, 'e1_01_02:0', '澄子', '次の場面');
  const cur = store.current;
  check('進行中の記録が時代1として貯まる', !!cur && cur.era === 1 && cur.entries.length === 4);
  check('行は話者と本文の組で記録される',
    cur.entries[0].who === '細谷' && cur.entries[0].text === '一行目' && cur.entries[1].who === '');
  check('選択肢は choice として行と区別して記録される', cur.entries[2].choice === '選んだ選択肢');
  check('順序は歩いた順のまま', cur.entries[3].text === '次の場面');
  check('確定前は done に入らない', !E.hasEraLog(store, 1) && E.getEraLog(store, 1) === null);
}

/* ---- 2. 中断・再開：同じキーの再記録は二重にならず、続きから貯まる ---- */
{
  let store = E.createLogStore();
  E.logAppendLine(store, 1, 'e1_01_01:0', '細谷', '一行目');
  E.logAppendLine(store, 1, 'e1_01_01:1', '細谷', '二行目');
  E.logAppendLine(store, 1, 'e1_01_01:2', '細谷', '三行目');
  store = roundTrip(store); // 端末を閉じて開き直した状態
  // 再開時は場面の頭から表示し直す：0〜2行目は記録済みキーで弾かれ、3行目から続く
  E.logAppendLine(store, 1, 'e1_01_01:0', '細谷', '一行目');
  E.logAppendLine(store, 1, 'e1_01_01:1', '細谷', '二行目');
  E.logAppendLine(store, 1, 'e1_01_01:2', '細谷', '三行目');
  E.logAppendLine(store, 1, 'e1_01_01:3', '細谷', '四行目');
  check('再開で場面を頭から表示し直しても二重記録されない', store.current.entries.length === 4);
  check('続きの行が末尾に足される', store.current.entries[3].text === '四行目');
  E.logAppendChoice(store, 1, 'e1_01_01:c1', '選択肢');
  E.logAppendChoice(store, 1, 'e1_01_01:c1', '選択肢');
  check('同じ選択キーの二重記録もされない', store.current.entries.length === 5);
}

/* ---- 3. 確定：読み終えた時点で done へ移り、current は空になる ---- */
{
  const store = E.createLogStore();
  E.logAppendLine(store, 1, 'e1_01_01:0', '細谷', '一行目');
  E.logAppendChoice(store, 1, 'e1_01_01:c0', '選択肢');
  E.logFinalizeEra(store, 1, era1.title);
  const done = E.getEraLog(store, 1);
  check('確定すると done から読める', !!done && done.era === 1);
  check('確定した記録に時代の題が残る', done.title === era1.title);
  check('確定した記録に完走日時が残る', typeof done.finishedAt === 'string' && done.finishedAt.length > 0);
  check('確定した中身は歩いた順のまま', done.entries.length === 2 && done.entries[1].choice === '選択肢');
  check('確定後は進行中の記録が空になる', store.current === null);
  const before = JSON.stringify(store.done);
  E.logFinalizeEra(store, 1, era1.title); // 締めの処理が重なっても壊れない（冪等）
  E.logFinalizeEra(store, 2, era2.title); // 対象でない時代の確定は無視される
  check('確定の再実行でも記録は変わらない（冪等）', JSON.stringify(store.done) === before && store.current === null);
  check('確定は localStorage 往復後も残る', E.hasEraLog(roundTrip(store), 1));
}

/* ---- 4. 再プレイ：途中では完走済みを消さず、完走した時点で置き換わる ---- */
{
  const store = E.createLogStore();
  E.logAppendLine(store, 1, 'e1_01_01:0', '細谷', '一周目の行');
  E.logFinalizeEra(store, 1, era1.title);
  // 再プレイ開始：新しい current が貯まり始めても done は一周目のまま
  E.logAppendLine(store, 1, 'e1_01_01:0', '細谷', '二周目の行');
  E.logAppendLine(store, 1, 'e1_01_01:1', '細谷', '二周目の続き');
  check('再プレイの途中では完走済みの記録は一周目のまま',
    E.getEraLog(store, 1).entries[0].text === '一周目の行');
  E.logFinalizeEra(store, 1, era1.title);
  check('再プレイを完走すると最新の完走分に置き換わる',
    E.getEraLog(store, 1).entries.length === 2 && E.getEraLog(store, 1).entries[0].text === '二周目の行');
  // 進行中の破棄（最初から・セーブ読み込み）でも確定済みは残る
  E.logAppendLine(store, 1, 'e1_01_01:0', '細谷', '三周目の行');
  E.logResetCurrent(store);
  check('進行中の破棄では確定済みの記録は消えない',
    store.current === null && E.getEraLog(store, 1).entries[0].text === '二周目の行');
}

/* ---- 5. 時代遷移での確定（advanceEra と対の使い方） ---- */
{
  const store = E.createLogStore();
  E.logAppendLine(store, 1, 'e1_10_07:0', '記録', '時代1の締め');
  const st = E.createState(era1.start);
  E.logFinalizeEra(store, st.era, era1.title); // advanceToNextEra が遷移前に行う確定と同じ
  E.advanceEra(st, era2.era, era2.start, era2.partnerRole);
  check('遷移前に確定した時代1のログが残る', E.hasEraLog(store, 1));
  E.logAppendLine(store, 2, 'e2_01_01:0', 'トム', '時代2の一行目');
  check('時代2の記録は時代1と分かれて貯まる',
    store.current.era === 2 && E.getEraLog(store, 1).entries.length === 1);
  E.logFinalizeEra(store, 2, era2.title);
  check('時代2も確定でき、時代1と併存する', E.hasEraLog(store, 1) && E.hasEraLog(store, 2));
}

/* ---- 6. 時代1の実データで一周記録する：歩いた道だけが残る ---- */
{
  const store = E.createLogStore();
  const st = E.createState(era1.start);
  E.addPartner(st, era1.era, era1.partnerRole);
  let cur = scenes[st.sceneId];
  let guard = 0;
  const expectedTexts = [];
  while (cur && guard++ < 500) {
    cur.lines.forEach((line, i) => {
      const text = E.pickAiLine(line, st);
      E.logAppendLine(store, era1.era, cur.id + ':' + i, line.who || '', text);
      expectedTexts.push(text);
    });
    if (cur.type === 'naming') {
      E.logAppendChoice(store, era1.era, cur.id + ':name', '「' + cur.candidates[0] + '」と名付けた');
      E.addName(st, era1.era, cur.candidates[0], era1.partnerRole, cur.kind);
      cur = scenes[cur.next];
    } else if (cur.choices && cur.choices.length) {
      const ch = cur.choices[0];
      E.logAppendChoice(store, era1.era, cur.id + ':c0', ch.label);
      E.applyEffects(st, ch.effects);
      cur = scenes[ch.next];
    } else if (cur.next) {
      cur = scenes[cur.next];
    } else break;
  }
  E.logFinalizeEra(store, era1.era, era1.title);
  const done = E.getEraLog(store, 1);
  const loggedTexts = done.entries.filter((e) => typeof e.text === 'string').map((e) => e.text);
  check('時代1を一周すると全文ログが確定する', !!done);
  check('記録された行は、表示された行と順序・内容が一致する',
    JSON.stringify(loggedTexts) === JSON.stringify(expectedTexts));
  const choiceEntries = done.entries.filter((e) => typeof e.choice === 'string');
  const choiceScenes = era1.scenes.filter((s) => s.choices && s.choices.length);
  check('選択肢の記録は、選択場面の数と命名の分だけある',
    choiceEntries.length === choiceScenes.length + 1);
  check('選ばなかった選択肢は記録に含まれない',
    choiceScenes.every((s) => !done.entries.some((e) => e.choice === s.choices[1].label)));
  check('命名の決定が記録に残る', choiceEntries.some((e) => e.choice === '「ケイ」と名付けた'));
}

/* ---- 7. ログ無し時代・壊れたストアの扱い ---- */
{
  const store = E.createLogStore();
  check('初期状態ではどの時代のログも無い', !E.hasEraLog(store, 1) && !E.hasEraLog(store, 2));
  check('壊れたストアは初期状態に復旧する',
    JSON.stringify(E.sanitizeLogStore(null)) === JSON.stringify(E.createLogStore()) &&
    JSON.stringify(E.sanitizeLogStore('junk')) === JSON.stringify(E.createLogStore()) &&
    JSON.stringify(E.sanitizeLogStore([1, 2])) === JSON.stringify(E.createLogStore()));
  const dirty = {
    done: {
      '1': { era: 1, title: '題', finishedAt: 'x', entries: [
        { who: '細谷', text: '残る行' },
        { choice: '残る選択' },
        { who: 42, text: 99 },
        'not-an-object',
        { text: '話者なしでも残る' }
      ] },
      'x': { era: 'x', entries: [{ text: '時代が不正なので捨てる' }] },
      '2': { era: 2, entries: [] }
    },
    current: { era: 'bad', entries: [] }
  };
  const clean = E.sanitizeLogStore(dirty);
  check('清掃：正しい時代の正しい項目だけ残る',
    E.hasEraLog(clean, 1) && !E.hasEraLog(clean, 2) && clean.current === null);
  check('清掃：行と選択肢は残り、型の違う項目は落ちる',
    E.getEraLog(clean, 1).entries.length === 3 &&
    E.getEraLog(clean, 1).entries[2].who === '' && E.getEraLog(clean, 1).entries[2].text === '話者なしでも残る');
}

/* ---- 8. セーブ（版2）とは混ぜない：版は上げず、既存セーブは従来どおり ---- */
{
  check('セーブ版は2のまま（全文ログで版上げしない）', E.SAVE_VERSION === 2);
  const st = E.createState(era1.start);
  check('新規セーブにログ項目が含まれない', !('log' in st) && !('logs' in st) && !('logStore' in st));
  const back = E.parseImport(E.serializeExport(st));
  check('移行コード往復後もセーブにログ項目が混入しない',
    back.ok === true && !JSON.stringify(back.state).includes('logStore') && !('done' in back.state));
  const v2save = { // 公開済み版（v22）のセーブ形式そのまま
    version: 2, era: 2, sceneId: 'e2_05_03', lineIndex: 1, checkpoint: 'e2_05_01',
    params: { tech: 30, funds: 25, resources: 18 }, flags: {},
    names: [{ era: 1, name: 'ケイ', by: era1.partnerRole, kind: 'nickname', reunion: false }],
    partners: [{ era: 1, role: era1.partnerRole }, { era: 2, role: era2.partnerRole }],
    updatedAt: '2026-12-19T00:00:00.000Z'
  };
  const res = E.migrateSave(JSON.parse(JSON.stringify(v2save)));
  check('既存の版2セーブが従来どおり読み込める', res.ok === true && res.state.era === 2 && res.state.sceneId === 'e2_05_03');
}

/* ---- 9. 配線の回帰ガード：画面側と SW の設定 ---- */
check('game.js は全文ログをセーブと別キー（aibou-log-v1）で持つ', gameSrc.includes("LOG_KEY = 'aibou-log-v1'"));
check('game.js は表示した行を全文ログへ記録する', gameSrc.includes('E.logAppendLine(logStore, eraOfScene(sc.id), key'));
check('game.js は選んだ選択肢を全文ログへ記録する', gameSrc.includes('E.logAppendChoice(logStore, eraOfScene(sc.id)'));
check('game.js は最終場面で全文ログを確定させる', gameSrc.includes('E.logFinalizeEra(logStore, eraOfScene(sc.id), scenario.title)'));
check('game.js は時代遷移でも前の時代の全文ログを確定させる',
  gameSrc.includes('E.logFinalizeEra(logStore, state.era, scenario.title)'));
check('game.js は開拓記録から全文ログを開く（showFullLog）',
  gameSrc.includes('function showFullLog(era)') && gameSrc.includes("data-fulllog"));
check('game.js はログ無し時代の旨を開拓記録に出す',
  gameSrc.includes('の全文ログはありません') && gameSrc.includes('の全文ログはまだありません'));
check('index.html に全文ログ用モーダルがある',
  htmlSrc.includes('id="modal-fulllog"') && htmlSrc.includes('id="fulllog-title"') && htmlSrc.includes('id="fulllog-body"'));
check('sw.js の CACHE_VERSION は aibou-v51', swSrc.includes("CACHE_VERSION = 'aibou-v51'"));

console.log('\n結果: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
