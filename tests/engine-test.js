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
check('掛け合いの相手（澄子・大槻室長）の行がある', (whoCount['澄子'] || 0) >= 5 && (whoCount['大槻室長'] || 0) >= 5);

/* 7e. 史実の骨格チェック（修正済みの事実を守る） */
const fullText = allLines.map((l) => l.text || '').join('\n');
check('第9話の着陸は「人が初めて立った」表現', fullText.includes('人類が初めて、別の天体の地面に立った'));
check('誤った「機械を着けた」表現が残っていない', !fullText.includes('機械を着けた'));
check('ライカは帰ってこなかったことに触れている', fullText.includes('ライカは、帰ってこなかった'));
check('アポロ8号の後に9号・10号の試験が残る記述がある', fullText.includes('着陸船の試験飛行が2度'));
check('計画名の由来に触れる誤読表現がない', !fullText.includes('計画の名前になった'));

/* 7f. 時代1の舞台設定（2026-12-06 決定）：日本の大学の研究所、日本側の軸、平和利用の原則 */
const epText = (k) => (eps[k] || []).map((s) => s.lines.map((l) => l.text || '').join('\n')).join('\n');
check('第1話で所属（北辰大学・宇宙工学研究所・計算室）が明示される',
  epText('01').includes('北辰大学') && epText('01').includes('宇宙工学研究所') && epText('01').includes('計算室'));
check('前身の航空研究所の解体と公職追放に触れている', fullText.includes('解体され') && fullText.includes('公職追放'));
check('ペンシルロケット（1955年）が背景として出てくる', fullText.includes('ペンシルロケット') && fullText.includes('1955年'));
check('カッパ6型が1958年に高度60キロへ到達した記録がある', fullText.includes('カッパ6型') && fullText.includes('高度60キロ'));
check('カッパ8型が高度およそ200キロに届いた記録がある', fullText.includes('カッパ8型') && fullText.includes('高度およそ200キロ') && !fullText.includes('200キロを超えた'));
check('平和利用と研究公開の原則に触れている', fullText.includes('平和利用') && fullText.includes('研究の公開'));
check('1966年の国会での平和利用の質疑に触れている', fullText.includes('1966年') && fullText.includes('国会'));
check('1964年の研究所の改組をめぐる議論に触れている', fullText.includes('1964年') && fullText.includes('改組'));
check('第10話におおすみ（1970年2月11日・4番目）が自分たちの到達点として置かれている',
  epText('10').includes('おおすみ') && epText('10').includes('1970年2月11日') && epText('10').includes('4番目'));
check('実在人物（糸川英夫）は作中人物として登場しない', !fullText.includes('糸川'));

/* 7g. メタ発言の禁止（2026-12-06 本人指摘）：話や時代の区切りを登場人物に発言させない。
   区切りは「記録」の提示か画面の役目とし、人物の締めは手記の中の言葉で書く */
const metaPats = [/第[0-9０-９一二三四五六七八九十]+話/, /ここまで/, /時代[0-9０-９一二三四五六七八九十]/, /次の話/, /読んでほしい/];
const charLines = allLines.filter((l) => ['細谷', '澄子', '大槻室長'].includes(l.who));
const lineTexts = (l) => [l.text || '', l.ai ? l.ai.rich : '', l.ai ? l.ai.poor : ''];
check('登場人物の行に話番号・「はここまで」・時代番号などのメタ表現がない',
  charLines.every((l) => lineTexts(l).every((t) => !metaPats.some((p) => p.test(t)))));

/* 7h. 役職の見直し（2026-12-06 決定）：役職は大学の研究所に合わせる。
   上司は「課長」ではなく計算室長（話者名は大槻室長）、細谷と澄子は技術職員（技官）で計算手は仕事の呼び名 */
const scenarioJson = JSON.stringify(scenario);
check('シナリオ内に「課長」が残っていない（話者名・本文・命名候補メモの全て）', !scenarioJson.includes('課長'));
check('話者名が「大槻室長」になっている', (whoCount['大槻室長'] || 0) >= 5 && !whoCount['大槻課長']);
check('研究所名が「宇宙工学研究所」で統一されている', epText('01').includes('宇宙工学研究所') && !scenarioJson.includes('宇宙観測研究所'));
check('細谷が技官として採用された計算係と自己紹介している',
  epText('01').includes('技官として採用された計算係') && epText('01').includes('呼び名は計算手'));

/* 7i. 地理設定（2026-12-06 決定）：場所の解像度を上げる。
   計算室の場所（戦前から残る古い研究棟）、実験場（秋田の道川海岸→1962年に鹿児島の内之浦）、
   第10話のおおすみは細谷が内之浦へ出張して立ち会う */
check('第1話で計算室の場所（古い研究棟・窓の外の銀杏並木）が描かれている',
  epText('01').includes('古い研究棟') && epText('01').includes('銀杏並木'));
check('第2話で秋田の道川海岸の実験に触れている', epText('02').includes('道川海岸') && epText('02').includes('秋田'));
check('実験場が1962年に鹿児島の内之浦へ移ったことが分かる', fullText.includes('内之浦') && fullText.includes('1962年'));
check('第10話で細谷が内之浦へ出張しておおすみの打ち上げに立ち会う',
  epText('10').includes('内之浦') && epText('10').includes('出張'));
check('相棒の肩書き（partnerRole）が「宇宙工学研究所の技官」になっている',
  scenario.partnerRole === '宇宙工学研究所の技官');

/* 7j. 節約の主体（2026-12-06 本人指摘）：時代1の計算機に自発性を持たせない。
   印字の短縮・省略は、室長や計算係が機械時間の割り当てと印字の上限・省略を設定した結果として書く。
   「言葉が痩せる」は細谷の感想としてのみ置く */
check('第5話で印字の短縮が「人間（室長）が設定した」結果として明示される',
  epText('05').includes('室長が、機械時間の割り当てを絞り') && epText('05').includes('印字には上限と省略の設定を入れた'));
check('第5話で「設定を変えたのは人間」と細谷の手記が言い切っている',
  epText('05').includes('設定を変えたのは、ぼくたち人間だ'));
check('計算機自身が印字を削る主体として書かれていない',
  !fullText.includes('計算機はまず印字を削る') && !fullText.includes('計算機は印字を削る'));
check('第6話で設定を緩めたのも人間（室長）と対で明示される',
  epText('06').includes('室長は、戻った分だけ印字の制限を緩め') && epText('06').includes('機械時間の割り当ても増やした'));
check('ai 文面に自発・感情を匂わせる語が含まれない（設定の結果として読める文面のみ）',
  aiLines.every((l) => !/(タリナイ|トマラナイ|ミジカイガ|ウレシイ|嬉しい|悲しい|サビシイ|ガンバル|ネガイ|ネガウ)/.test(l.ai.rich + l.ai.poor)));

/* 7k. 計算の主体の書き分け（2026-12-06 本人方針＋Claudeファクトチェック反映）：
   細谷たちの計算は自分たちの観測ロケット（カッパ、ラムダ）と観測データの解析のため。
   海外の出来事は報せ・新聞・ラジオで届くものとして描き、日本の計算室が米ソの有人飛行や
   アポロの計算に関わったように読める表現を置かない */
check('アポロ8号の交信途絶は「40分あまり」と書かれている', fullText.includes('交信は40分あまり途絶える') && !fullText.includes('交信が途絶えた数分間'));
check('アポロ8号の交信途絶を計算室の全員で見守る描き方になっていない', !fullText.includes('計算室の誰も席を立たなかった'));
check('公職追放は研究所の廃止と原因を併記している', fullText.includes('公職追放や研究所の廃止で去った'));
check('ガガーリンの「さあ、行こう」は発射の瞬間の言葉とされている', fullText.includes('発射の瞬間には「さあ、行こう」') && !fullText.includes('打ち上げの直前には「さあ、行こう」'));
check('ソ連の有人飛行準備は秘密裏だったと書かれている（連日報道の表現がない）',
  fullText.includes('秘密の向こうで進んでいた') && !fullText.includes('ラジオは連日、ソ連が有人飛行の準備'));
check('おおすみまでの年数は「十数年」と書かれている', epText('10').includes('十数年かかって') && !fullText.includes('13年かかって'));
check('1966年の国会質疑は平和利用・研究の公開・国際協力の原則として報じられる形になっている',
  epText('06').includes('1966年') && epText('06').includes('研究の公開、国際協力'));
check('内之浦は「1962年に開設された」実験場として書かれている', fullText.includes('1962年に開設された鹿児島の内之浦'));
check('「スプートニク・ショック」が翌日の見出しとして書かれていない', !fullText.includes('スプートニク・ショック'));
check('日本の計算室がアポロ等の計算に関わったように読める表現が残っていない',
  !fullText.includes('ぼくたちの紙の束も、その一部だ') &&
  !fullText.includes('有人飛行の軌道計算へと重心を移し始めた') &&
  !fullText.includes('着陸船と司令船の軌道') &&
  !fullText.includes('あの計算室の紙の束から、月まで来た') &&
  !fullText.includes('次は、月計画の予算') &&
  !fullText.includes('管制と計算室に、着陸成功の報が広がった'));
check('計算機の記録一覧は自分たちの実績（カッパの弾道・観測、おおすみ）になっている',
  fullText.includes('カッパ　ダンドウ　ケイサン') && fullText.includes('カッパ　カンソク　ケイサン') && fullText.includes('オオスミ　キドウ　ケイサン') && !fullText.includes('ツイセキ　ケイサン') && !fullText.includes('ユウジン　ヒコウ　ケイサン') && !fullText.includes('ツキメン　チャクリク'));

/* 7l. Claude修正提案の反映（2026-12-06 本人が A案・B案・案X の全採用を決定）：
   第1話の前提は「外国の衛星の追跡計算が業務」から「自分たちのカッパの弾道計算」へ、
   第3話後半の計算機導入の動機は「月の目標」から「自分たちの衛星計画」へ付け替えた。
   第6〜9話には日本側の軸としてラムダ L-4S の失敗の系列（1966年9月・12月、1967年4月、
   1969年9月の4度の失敗→1970年2月11日のおおすみ）を入れ、山場を自分たちの失敗と再挑戦に置く */
check('第1話の仕事は外国の衛星の追跡計算ではなく、カッパの弾道計算になっている',
  !fullText.includes('衛星の追跡計算をうちでもやる') && epText('01').includes('カッパの、上がる高さと落ちる先') &&
  scenes['e1_01_03'].choices[0].label === '徹夜で弾道計算を詰める');
check('第1話の賭けの結果は道川の試射で届く（外国の衛星の通過ではない）',
  epText('01').includes('道川の試射の結果が届いた') && !fullText.includes('衛星は予測した時刻に空を通った'));
check('第3話後半の計算機導入の動機は「月の目標」ではなく自分たちの衛星計画になっている',
  !fullText.includes('月という目標が決まり') && epText('03').includes('自分たちの星という話が出て') && epText('03').includes('いつか自分たちの衛星を'));
check('ロケットの計算は「弾道計算」、衛星の計算は「軌道計算」と使い分けている',
  epText('04').includes('弾道計算の中心になった') && epText('04').includes('ダンドウ　ケイサン') && !fullText.includes('大事な軌道計算の結果'));
check('第6話の題は自分たちの予算の話と分かる「背広と月」になっている',
  epText('06').includes('第6話「背広と月」') && !fullText.includes('第6話「月への予算」'));
check('第6話で自分たちの衛星ロケットの失敗（1966年秋と暮れの2度）に触れている',
  epText('06').includes('前の年の秋と暮れ、ぼくたちの衛星ロケットは2度、軌道に届かずに落ちていた'));
check('第7話は L-4S の失敗の系列の上に立つ（去年の秋と暮れの2度の失敗、2度続けての失敗と3度目の準備）',
  epText('07').includes('去年の秋と暮れに') && epText('07').includes('2度続けて軌道に届かず') && epText('07').includes('3度目の準備が進んでいた'));
check('第7話の選択肢は NASA の事故調査への協力ではなく、自分たちの現場の行動になっている',
  scenes['e1_07_04'].choices[0].label === '自分たちの失敗の記録を、隠さず全部残す' &&
  scenes['e1_07_04'].choices[1].label === '点検と検算の手順書を作り直し、次の打ち上げに備える' &&
  !scenarioJson.includes('原因究明に全面協力') && !scenarioJson.includes('再発防止の手順書を作り、現場に残す'));
check('第7話の選択肢のフラグ名は従来通り（apollo1_record／apollo1_manual）',
  scenes['e1_07_04'].choices[0].effects.flags.apollo1_record === true &&
  scenes['e1_07_04'].choices[1].effects.flags.apollo1_manual === true);
check('第9話の選択は秋の4度目の打ち上げ（L-4S 4号機）に向けた自分たちの仕事になっている',
  epText('09').includes('秋には内之浦で、4度目の打ち上げがある') &&
  scenes['e1_09_05'].choices[0].label === '3度の失敗の記録を総ざらいして残す' &&
  scenes['e1_09_05'].choices[1].label === '次の打ち上げの計算に人を回す');
check('第9話時点で自分たちはまだ星を回せていないことが明示される',
  epText('09').includes('まだ星をひとつも回せていない') && epText('08').includes('まだ一度も星を回せていない'));
check('第10話のおおすみは「4度の失敗の末の、5度目の打ち上げ」として置かれている',
  epText('10').includes('4度の失敗の末の、5度目の打ち上げだった') && epText('10').includes('ぼくたちの到達点は、月ではなかった'));
check('第7話の印字は事故の記録保存ではなく、いつもの計算の終わりの一行になっている',
  epText('07').includes('ケイサン、カンリョウ。') && !epText('07').includes('キロク、ホゾン'));

/* 8. 字数：各話 1,100〜1,600字（ai 行は rich/poor 両方を数える。2026-12-06 舞台設定・地理設定の織り込みで厚めに。2026-12-17 最終チェック1周目の反映で、第10話のおおすみ場面の増強などに合わせ上限を1,600字に） */
const counts = {};
scenario.scenes.forEach((s) => {
  let c = 0;
  s.lines.forEach((l) => { if (l.text) c += l.text.length; if (l.ai) c += l.ai.rich.length + l.ai.poor.length; });
  counts[epOf(s.id)] = (counts[epOf(s.id)] || 0) + c;
});
epKeys.forEach((k) => console.log('  第' + k + '話: ' + counts[k] + '字'));
check('各話の字数が1,100〜1,600字の範囲', epKeys.every((k) => counts[k] >= 1100 && counts[k] <= 1600));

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

/* 10. 挿絵：全70場面が img を持ち、値は art/<場面ID>.jpg、指すファイルが実在する */
const IMG_SCENES = [];
for (let ep = 1; ep <= 10; ep++) {
  for (let n = 1; n <= 7; n++) IMG_SCENES.push('e1_' + String(ep).padStart(2, '0') + '_' + String(n).padStart(2, '0'));
}
const imgScenes = scenario.scenes.filter((s) => s.img);
check('img を持つ場面は全70場面', imgScenes.length === IMG_SCENES.length && scenario.scenes.length === IMG_SCENES.length);
check('全場面の img の値は art/<場面ID>.jpg と一致する',
  IMG_SCENES.every((id) => scenes[id] && scenes[id].img === 'art/' + id + '.jpg'));
check('img の指すファイルが実在する',
  imgScenes.every((s) => fs.existsSync(path.join(__dirname, '..', s.img))));

/* 11. 幕間トリビア第1回（2026-12-17 決定）：時代クリアで解放、開拓記録から読み返し、
   既読はセーブと別キーで持つためセーブ形式は無変更（版2のまま） */
const triviaPath = path.join(__dirname, '..', 'scenario', 'trivia1.json');
check('幕間トリビア第1回のファイルが存在する', fs.existsSync(triviaPath));
const trivia1 = JSON.parse(fs.readFileSync(triviaPath, 'utf8'));
check('トリビアの id は trivia1、時代1の後に置かれる', trivia1.id === 'trivia1' && trivia1.afterEra === 1 && trivia1.no === 1);
check('トリビアの題は「計算手とコンピューター」', trivia1.title === '計算手とコンピューター');
check('トリビアの解放場面は時代1の終了場面（e1_10_07）と一致する',
  trivia1.afterScene === ends[0].id && scenes[trivia1.afterScene].type === 'end');
const triviaChars = trivia1.lines.reduce((a, l) => a + (l.text || '').length, 0);
console.log('  トリビア本文: ' + triviaChars + '字');
check('トリビア本文は500〜800字', triviaChars >= 500 && triviaChars <= 800);
const triviaText = trivia1.lines.map((l) => l.text || '').join('\n');
check('裏取り済みの事実が入っている（1613年・1880年・リービット・キャサリン・ジョンソン・ENIAC）',
  triviaText.includes('1613') && triviaText.includes('1880') &&
  triviaText.includes('リービット') && triviaText.includes('キャサリン・ジョンソン') && triviaText.includes('ENIAC'));
check('細谷と澄子の呼び名「計算手」に触れている', triviaText.includes('細谷') && triviaText.includes('澄子') && triviaText.includes('計算手'));
check('オチ（名前が人から機械へ、そして相棒へ受け継がれる）が入っている',
  triviaText.includes('受け継がれ') && triviaText.includes('相棒'));
/* 時代1の計算機はしゃべらない：トリビアの語りは未来のAIの「注釈」で、計算機の発話にしない */
check('トリビアに話者「計算機」「計算機の印字」の行がない',
  trivia1.lines.every((l) => l.who !== '計算機' && l.who !== '計算機の印字'));
check('トリビアの話者は全て「注釈」（未来のAIが記録へ注釈を付ける枠）',
  trivia1.lines.every((l) => l.who === '注釈'));
check('冒頭で注釈の枠（後の時代から読み返す相棒のAI）が明示される',
  trivia1.lines[0].text.includes('注釈') && trivia1.lines[0].text.includes('相棒のAI'));
check('トリビアに ai バリアント行はない（手記でも印字でもない）',
  trivia1.lines.every((l) => !l.ai && typeof l.text === 'string'));
/* 表示条件と読み返し：既読ストアの純粋関数で検証する */
const tStore = E.createTriviaStore();
check('初期状態ではトリビアは未解放（時代を読み終える前は出ない）', !E.isTriviaUnlocked(tStore, 'trivia1'));
check('初期状態では未提示・未読', !E.isTriviaPresented(tStore, 'trivia1') && !E.isTriviaRead(tStore, 'trivia1'));
E.unlockTrivia(tStore, 'trivia1');
check('最終場面を読み終えると解放される', E.isTriviaUnlocked(tStore, 'trivia1'));
E.markTriviaPresented(tStore, 'trivia1');
check('案内を出すと提示済みになる（案内は一度だけ）', E.isTriviaPresented(tStore, 'trivia1'));
E.markTriviaRead(tStore, 'trivia1');
check('読んでも解放は消えない（開拓記録から何度でも読み返せる）',
  E.isTriviaRead(tStore, 'trivia1') && E.isTriviaUnlocked(tStore, 'trivia1'));
const tSan = E.sanitizeTriviaStore({ unlocked: { trivia1: true, bogus: 'yes' }, presented: null, read: { trivia1: 1 } });
check('既読ストアの清掃：true の項目だけ残り、それ以外は初期値に戻る',
  tSan.unlocked.trivia1 === true && !('bogus' in tSan.unlocked) && !('trivia1' in tSan.read));
check('既読ストアが壊れていても初期状態で復旧する',
  JSON.stringify(E.sanitizeTriviaStore(null)) === JSON.stringify(E.createTriviaStore()) &&
  JSON.stringify(E.sanitizeTriviaStore('junk')) === JSON.stringify(E.createTriviaStore()));
/* セーブ無事：トリビアはセーブ形式に混ぜない。版は2のまま、往復しても項目が増えない */
check('セーブ版は2のまま（トリビアで版上げしない）', E.SAVE_VERSION === 2);
const freshState = E.createState(scenario.start);
check('新規セーブにトリビア項目が含まれない', !('trivia' in freshState) && !JSON.stringify(freshState).includes('trivia'));
const roundTrip = E.parseImport(E.serializeExport(first.st));
check('移行コード往復後もセーブにトリビア項目が混入しない',
  roundTrip.ok === true && !('trivia' in roundTrip.state) && !JSON.stringify(roundTrip.state).includes('trivia'));
/* 配線の回帰ガード：画面側と SW の設定 */
const gameJs = fs.readFileSync(path.join(__dirname, '..', 'game.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const swJs = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
check('game.js はトリビアをセーブと別キー（aibou-trivia-v1）で持つ', gameJs.includes("TRIVIA_KEY = 'aibou-trivia-v1'"));
check('game.js は scenario/trivia1.json を読み込む（ネットワーク優先の置き方）', gameJs.includes("'scenario/trivia1.json'"));
check('index.html にトリビア用モーダルと幕間の案内がある',
  indexHtml.includes('id="modal-trivia"') && indexHtml.includes('id="interlude"'));
check('sw.js の CACHE_VERSION は aibou-v25', swJs.includes("CACHE_VERSION = 'aibou-v25'"));
check('sw.js の CORE_FILES に scenario/trivia1.json が入っている', swJs.includes("'./scenario/trivia1.json'"));
/* M9（最終チェック保留項目）：最終場面の本文からゲーム機能の案内を外し、画面の仕組み側で出す */
const endText = ends[0].lines.map((l) => l.text || '').join('\n');
check('最終場面の本文に UI の案内（「開拓記録」で確かめられる／「セーブ移行」で持っていける）が残っていない',
  !endText.includes('で確かめられる') && !endText.includes('で記録を持っていける') && !endText.includes('「セーブ移行」'));
check('最終場面は手記・記録の言葉で締まる（「記録の中に残り続ける」）',
  endText.includes('この記録の中に残り続ける'));
check('index.html にシステム案内ブロック（sysnote）と案内文がある',
  indexHtml.includes('id="sysnote"') && indexHtml.includes('システムからのご案内') &&
  indexHtml.includes('画面下の「開拓記録」で確かめられます') && indexHtml.includes('「セーブ移行」で記録を持っていけます'));
check('game.js は最終場面の締めでシステム案内を出す（showSysNote）',
  gameJs.includes('showSysNote') && gameJs.includes("el.sysnote.style.display = 'flex'"));
check('開拓記録シートの冒頭にも同じ案内が置かれている',
  gameJs.includes('この記録で確かめられます') && gameJs.includes('画面下の「セーブ移行」から記録を持っていけます'));
/* 公開準備：「遊び方」ボタンとモーダル（既存の仕組みには触らない追加のみ） */
check('index.html に「遊び方」ボタンとモーダルがある',
  indexHtml.includes('id="btn-howto"') && indexHtml.includes('>遊び方</button>') &&
  indexHtml.includes('id="modal-howto"'));
check('遊び方モーダルに要点（失敗なし／3つの数字／端末内セーブ／ホーム画面追加／連載と幕間トリビア）が書かれている',
  indexHtml.includes('失敗やゲームオーバーはありません') && indexHtml.includes('省エネ運転') &&
  indexHtml.includes('この端末の中にだけ保存され') && indexHtml.includes('ホーム画面に追加') &&
  indexHtml.includes('幕間トリビア'));
check('game.js は「遊び方」ボタンでモーダルを開く',
  gameJs.includes("el['btn-howto'].addEventListener") && gameJs.includes("el['modal-howto'].classList.add('open')"));

console.log('\n結果： ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
