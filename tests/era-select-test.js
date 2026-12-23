/* 『相棒』時代選択（読み終えた時代への読み直し）テスト（Node）
 * 実行： node tests/era-select-test.js （pilot フォルダで）
 * 開拓記録から読み終えた時代を最初から読み直せる仕組みを通す：
 * - 解放の判定は「一度でも読み終えたか」の別キー記録（aibou-progress-v1）で行い、
 *   現在位置では判定しない。セーブ（版2）には混ぜない
 * - 既存セーブ（到達済み）からは、到達済み時代を読み終えたものとして初期化できる
 * - 読み直しの開始条件：時代1は既定値、時代2・3は遷移時と同じ下限トップアップ
 * - 命名の再プレイ：前の時代3の名前は作り直され、選んだ名前が新しい記録になる
 * - 進行中セーブの置き換え：読み直し開始で進行位置は対象時代の頭へ移り、
 *   読み終えた記録・トリビア・全文ログ（別ストア）は残る
 * - 全文ログモーダルの固定ヘッダー（題＋閉じるボタンが先頭、本文だけスクロール）
 */
'use strict';
const fs = require('fs');
const path = require('path');
const E = require(path.join(__dirname, '..', 'engine.js'));
const era1 = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scenario', 'era1.json'), 'utf8'));
const era2 = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scenario', 'era2.json'), 'utf8'));
const era3 = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scenario', 'era3.json'), 'utf8'));
const gameSrc = fs.readFileSync(path.join(__dirname, '..', 'game.js'), 'utf8');
const htmlSrc = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const swSrc = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log('PASS  ' + name); }
  else { failed++; console.log('FAIL  ' + name); }
}
const roundTripProgress = (store) => E.sanitizeProgressStore(JSON.parse(JSON.stringify(store)));

/* ---- 1. 読み終え記録ストアの基本 ---- */
{
  const store = E.createProgressStore();
  check('初期状態ではどの時代も読み終えていない',
    !E.isEraFinished(store, 1) && !E.isEraFinished(store, 2) && !E.isEraFinished(store, 3) &&
    E.finishedEras(store).length === 0);
  E.markEraFinished(store, 2);
  E.markEraFinished(store, 1);
  E.markEraFinished(store, 1); // 重ねて呼んでも同じ（冪等）
  check('読み終えた時代だけが解放される', E.isEraFinished(store, 1) && E.isEraFinished(store, 2) && !E.isEraFinished(store, 3));
  check('finishedEras は時代順に返る', JSON.stringify(E.finishedEras(store)) === '[1,2]');
  check('記録は localStorage 往復（JSON化と清掃）後も残る',
    E.isEraFinished(roundTripProgress(store), 1) && E.isEraFinished(roundTripProgress(store), 2));
  check('壊れたストアは初期状態に復旧する',
    JSON.stringify(E.sanitizeProgressStore(null)) === JSON.stringify(E.createProgressStore()) &&
    JSON.stringify(E.sanitizeProgressStore('junk')) === JSON.stringify(E.createProgressStore()) &&
    JSON.stringify(E.sanitizeProgressStore([1])) === JSON.stringify(E.createProgressStore()));
  const dirty = { finished: { '1': true, '2': 'yes', 'x': true, '0': true, '1.5': true, '-3': true, '3': false } };
  const clean = E.sanitizeProgressStore(dirty);
  check('清掃：true の正しい時代番号だけが残る',
    E.isEraFinished(clean, 1) && !E.isEraFinished(clean, 2) && !E.isEraFinished(clean, 3) &&
    JSON.stringify(E.finishedEras(clean)) === '[1]');
}

/* ---- 2. 既存セーブからの初期化（到達済み＝読み終えたものとして取り込む） ---- */
{
  const fromEra1 = E.mergeProgressFromState(E.createProgressStore(), { era: 1 });
  check('時代1のセーブからは初期化される時代はない', E.finishedEras(fromEra1).length === 0);
  const fromEra2 = E.mergeProgressFromState(E.createProgressStore(), { era: 2 });
  check('時代2のセーブからは時代1が読み終えたことになる',
    E.isEraFinished(fromEra2, 1) && !E.isEraFinished(fromEra2, 2));
  const fromEra3 = E.mergeProgressFromState(E.createProgressStore(), { era: 3 });
  check('時代3のセーブからは時代1・2が読み終えたことになる',
    E.isEraFinished(fromEra3, 1) && E.isEraFinished(fromEra3, 2) && !E.isEraFinished(fromEra3, 3));
  const kept = E.createProgressStore();
  E.markEraFinished(kept, 3);
  E.mergeProgressFromState(kept, { era: 2 });
  check('初期化は既にある記録を消さない（時代3の記録＋時代1の取り込み）',
    E.isEraFinished(kept, 3) && E.isEraFinished(kept, 1));
  E.mergeProgressFromState(kept, { era: 2 });
  check('初期化は冪等（重ねても変わらない）',
    JSON.stringify(E.finishedEras(kept)) === '[1,3]');
  // 実セーブ形式（版2）との往復：移行してきた state からも初期化できる
  const v2save = {
    version: 2, era: 3, sceneId: 'e3_02_01', lineIndex: 0, checkpoint: 'e3_02_01',
    params: { tech: 50, funds: 28, resources: 20 }, flags: {},
    names: [], partners: [{ era: 1, role: era1.partnerRole }, { era: 2, role: era2.partnerRole }, { era: 3, role: era3.partnerRole }],
    updatedAt: '2026-12-20T00:00:00.000Z'
  };
  const res = E.migrateSave(JSON.parse(JSON.stringify(v2save)));
  check('既存の版2セーブ（時代3）が従来どおり読み込める', res.ok === true && res.state.era === 3);
  const init = E.mergeProgressFromState(E.createProgressStore(), res.state);
  check('読み込んだセーブから時代1・2の読み終えが初期化される',
    E.isEraFinished(init, 1) && E.isEraFinished(init, 2) && !E.isEraFinished(init, 3));
}

/* ---- 3. セーブ（版2）とは混ぜない ---- */
{
  check('セーブ版は2のまま（時代選択で版上げしない）', E.SAVE_VERSION === 2);
  const st = E.createState(era1.start);
  check('新規セーブに読み終え記録の項目が含まれない',
    !('finished' in st) && !('progress' in st) && !('progressStore' in st));
  const back = E.parseImport(E.serializeExport(st));
  check('移行コード往復後もセーブに読み終え記録が混入しない',
    back.ok === true && !('finished' in back.state) && !JSON.stringify(back.state).includes('progress'));
}

/* ---- 4. 読み直しの開始条件 ---- */
/* 全時代を終えた状態を作る（時代3の命名・割引フラグ・貯めた数字つき） */
function finishedState() {
  const st = E.createState(era1.start);
  E.addPartner(st, 1, era1.partnerRole); // 実プレイでは時代1の命名場面で登録される
  E.addName(st, 1, 'ケイサン', era1.partnerRole, 'nickname');
  E.advanceEra(st, era2.era, era2.start, era2.partnerRole);
  E.advanceEra(st, era3.era, era3.start, era3.partnerRole);
  E.addName(st, 3, 'ミル', era3.partnerRole, 'name');
  E.applyEffects(st, { flags: { token_discount: true, promise_line: true } });
  st.params = { tech: 80, funds: 5, resources: 33 };
  st.sceneId = 'e3_09_08'; st.lineIndex = 4; st.checkpoint = 'e3_09_01';
  return st;
}
{
  const st = finishedState();
  E.startEraReplay(st, 2, era2.start, era2.partnerRole);
  check('時代2の読み直し：位置が時代2の頭へ移る',
    st.era === 2 && st.sceneId === era2.start && st.checkpoint === era2.start && st.lineIndex === 0);
  check('時代2の読み直し：資金5は下限20まで補充される（遷移時と同じ）', st.params.funds === 20);
  check('時代2の読み直し：技術・資源は今の数字を引き継ぐ',
    st.params.tech === 80 && st.params.resources === 33);
  check('時代2の読み直し：進行中フラグは持ち越さない（割引も消える）',
    !E.hasTokenDiscount(st) && Object.keys(st.flags).length === 0);
  check('時代2の読み直し：時代1の愛称は残り、時代3の名前は作り直し対象になる',
    st.names.length === 1 && st.names[0].kind === 'nickname' && E.getAiName(st) === null);
  check('時代2の読み直し：相棒は時代1が残り、時代2が入り直す（時代3は外れる）',
    st.partners.length === 2 && st.partners.some((p) => p.era === 1) &&
    st.partners.some((p) => p.era === 2 && p.role === era2.partnerRole) &&
    !st.partners.some((p) => p.era === 3));
}
{
  const poor = finishedState();
  E.startEraReplay(poor, 3, era3.start, era3.partnerRole);
  check('時代3の読み直し：資金5は下限27まで補充される', poor.params.funds === 27);
  const rich = finishedState();
  rich.params.funds = 40;
  E.startEraReplay(rich, 3, era3.start, era3.partnerRole);
  check('時代3の読み直し：資金を貯めた分は補充されず優位が保たれる（40のまま）', rich.params.funds === 40);
  const st2 = finishedState();
  E.startEraReplay(st2, 2, era2.start, era2.partnerRole);
  st2.params.funds = 25;
  E.startEraReplay(st2, 2, era2.start, era2.partnerRole);
  check('時代2の読み直し：下限以上の資金はそのまま（25）', st2.params.funds === 25);
}
{
  const st = finishedState();
  E.startEraReplay(st, 1, era1.start, era1.partnerRole);
  check('時代1の読み直し：パラメータは既定値で組み直される',
    st.params.tech === 10 && st.params.funds === 30 && st.params.resources === 10);
  check('時代1の読み直し：名前・相棒の記録は時代1の分だけになる',
    st.names.length === 0 && st.partners.length === 1 && st.partners[0].era === 1);
  check('時代1の読み直し：位置は時代1の頭', st.era === 1 && st.sceneId === era1.start);
}

/* ---- 5. 命名の再プレイ：選んだ名前が新しい記録になる ---- */
{
  const st = finishedState();
  E.startEraReplay(st, 3, era3.start, era3.partnerRole);
  check('時代3の読み直し開始直後は、前の名前を引き継がない', E.getAiName(st) === null);
  check('命名前は話者「支援」のまま', E.resolveSpeaker(st, '支援', true) === '支援');
  E.addName(st, 3, 'アサ', era3.partnerRole, 'name'); // decideName と同じ操作
  check('読み直しで選んだ名前が記録になる', E.getAiName(st) === 'アサ');
  check('命名後の話者は新しい名前で表示される', E.resolveSpeaker(st, '支援', true) === 'アサ');
  check('時代3の名前の記録は1件だけ（前の完走分に置き換わる考え方）',
    st.names.filter((n) => n.era === 3 && n.kind === 'name').length === 1);
}

/* ---- 6. 進行中セーブの置き換えと、別ストアの記録の保護 ---- */
{
  const progress = E.createProgressStore();
  [1, 2, 3].forEach((e) => E.markEraFinished(progress, e));
  const trivia = E.createTriviaStore();
  E.unlockTrivia(trivia, 'trivia1');
  const logs = E.createLogStore();
  E.logAppendLine(logs, 1, 'e1_01_01:0', '細谷', '一周目の行');
  E.logFinalizeEra(logs, 1, era1.title);
  const progressBefore = JSON.stringify(progress);

  const st = E.createState(era2.start); // 時代2の途中が進行中
  st.sceneId = 'e2_05_03'; st.lineIndex = 3; st.checkpoint = 'e2_05_01';
  E.startEraReplay(st, 1, era1.start, era1.partnerRole); // game.js の startEraReplay と同じ開始操作
  check('読み直し開始で進行位置は対象時代の頭に置き換わる',
    st.era === 1 && st.sceneId === era1.start && st.lineIndex === 0 && st.checkpoint === era1.start);
  check('読み終えた記録は読み直し開始でも消えない', JSON.stringify(progress) === progressBefore);
  check('トリビアの解放は残る', E.isTriviaUnlocked(trivia, 'trivia1'));
  // game.js は開始時に進行中の全文ログだけを破棄する（確定済みは残す）
  E.logAppendLine(logs, 2, 'e2_05_03:0', 'トム', '途中の行');
  E.logResetCurrent(logs);
  check('全文ログは確定済みが残り、進行中だけが破棄される',
    E.hasEraLog(logs, 1) && logs.current === null);
}

/* ---- 7. 読み終えの記録が付く流れ（時代1の実データで最終場面まで） ---- */
{
  const scenes = {};
  era1.scenes.forEach((s) => { scenes[s.id] = s; });
  const progress = E.createProgressStore();
  const st = E.createState(era1.start);
  let cur = scenes[st.sceneId];
  let guard = 0;
  while (cur && guard++ < 500) {
    if (cur.type === 'naming') {
      E.addName(st, era1.era, cur.candidates[0], era1.partnerRole, cur.kind);
      cur = scenes[cur.next];
    } else if (cur.choices && cur.choices.length) {
      E.applyEffects(st, cur.choices[0].effects);
      cur = scenes[cur.choices[0].next];
    } else if (cur.next) {
      cur = scenes[cur.next];
    } else break;
  }
  check('時代1を一周すると end 場面へ届く', !!cur && cur.type === 'end');
  check('一周の途中では、まだ読み終えたことにならない', !E.isEraFinished(progress, 1));
  E.markEraFinished(progress, 1); // handleEndScene が最終場面で行う記録と同じ操作
  check('最終場面で記録が付き、時代1が読み直せるようになる', E.isEraFinished(progress, 1));
  check('時代2は未到達のまま（現在位置ではなく記録で判定する）',
    !E.isEraFinished(progress, 2));
}

/* ---- 8. 配線の回帰ガード：画面側・モーダル・SW ---- */
check('game.js は読み終え記録をセーブと別キー（aibou-progress-v1）で持つ',
  gameSrc.includes("PROGRESS_KEY = 'aibou-progress-v1'"));
check('game.js は最終場面で読み終えを記録する', gameSrc.includes('E.markEraFinished(progressStore, eraOfScene(sc.id))'));
check('game.js は時代遷移でも読み終えを記録する', gameSrc.includes('E.markEraFinished(progressStore, state.era)'));
check('game.js は既存セーブから読み終えを初期化する', gameSrc.includes('E.mergeProgressFromState(progressStore, state)'));
check('game.js は開拓記録に「時代を選ぶ」を出す', gameSrc.includes('時代を選ぶ') && gameSrc.includes('data-replay'));
check('game.js は読み直しの確認モーダルを開く', gameSrc.includes('function openEraConfirm(era)'));
check('確認モーダルの文面に、置き換えと記録が残る旨が入っている',
  gameSrc.includes('は、読み直しに置き換わります') && gameSrc.includes('読み終えた時代の記録・幕間トリビア・全文ログは、そのまま残ります'));
check('game.js は読み直しを開始する（startEraReplay）',
  gameSrc.includes('E.startEraReplay(state, era, target.start, target.partnerRole)'));
check('index.html に読み直しの確認モーダルがある',
  htmlSrc.includes('id="modal-era-confirm"') && htmlSrc.includes('id="era-confirm-text"') &&
  htmlSrc.includes('id="btn-era-confirm-yes"'));
/* 全文ログモーダルの固定ヘッダー：題と閉じるボタンが本文より先（固定側）にあり、本文だけがスクロール側 */
function modalBlock(id) {
  const start = htmlSrc.indexOf('id="' + id + '"');
  if (start < 0) return '';
  const rest = htmlSrc.slice(start);
  const next = rest.indexOf('<div class="modal"', 10);
  return next < 0 ? rest : rest.slice(0, next);
}
{
  const fl = modalBlock('modal-fulllog');
  check('全文ログモーダルは固定ヘッダー（sheet-head）を持ち、閉じるボタンが本文より先にある',
    fl.includes('sheet-head') && fl.includes('data-close') &&
    fl.indexOf('sheet-head') < fl.indexOf('id="fulllog-body"'));
  check('全文ログの本文はスクロール側（sheet-body）にある', fl.includes('sheet-body') && fl.includes('id="fulllog-body"'));
  const tr = modalBlock('modal-trivia');
  check('トリビアモーダルも同じ固定ヘッダーの作りになっている',
    tr.includes('sheet-head') && tr.indexOf('sheet-head') < tr.indexOf('id="trivia-body"'));
  check('index.html のシートは固定ヘッダー方式（flex＋本文スクロール）の CSS になっている',
    htmlSrc.includes('.sheet-head') && htmlSrc.includes('.sheet-body{overflow-y:auto'));
}
check('sw.js の CACHE_VERSION は aibou-v44', swSrc.includes("CACHE_VERSION = 'aibou-v44'"));

console.log('\n結果: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
