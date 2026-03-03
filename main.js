/**
 * Webアプリのメインエントリーポイント
 */
function doGet() {
  // CONFIG.DB_SHEET_ID が設定されているか確認
  if (CONFIG.DB_SHEET_ID) {
    // 設定済みならメイン画面を表示
    return HtmlService.createTemplateFromFile('ui').evaluate()
      .setTitle('AppScriptTax');
  } else {
    // 未設定ならセットアップ画面を表示
    return HtmlService.createTemplateFromFile('index').evaluate()
      .setTitle('AppScriptTax Setup');
  }
}

/**
 * フロントエンドから呼び出されるセットアップ関数
 * @returns {string} 成功メッセージ（スプレッドシートのURLを含む）
 */
function runSetup() {
  return setupDatabase();
}

/**
 * UIの初期表示に必要なデータを取得します。
 * @returns {object} 勘定科目と取引のリスト
 */
function getInitialData() {
  try {
    Logger.log('[getInitialData] START');
    // スプレッドシートの存在確認を先に行う
    const ss = getDbSpreadsheet();
    if (!ss) {
      throw new Error('データベースが見つかりません。セットアップをやり直してください。');
    }
    Logger.log('[getInitialData] Getting accounts...');
    const accounts = getDataAsObjects('ACCOUNTS');
    Logger.log(`[getInitialData] Got ${accounts.length} accounts.`);

    Logger.log('[getInitialData] Getting transactions...');
    const transactions = getDataAsObjects('TRANSACTIONS');
    Logger.log(`[getInitialData] Got ${transactions.length} transactions.`);

    Logger.log('[getInitialData] Getting partners...');
    const partners = getPartners();
    Logger.log(`[getInitialData] Got ${partners.length} partners.`);

    Logger.log('[getInitialData] Getting last entry date...');
    const lastDate = PropertiesService.getScriptProperties().getProperty('LAST_ENTRY_DATE');
    Logger.log(`[getInitialData] Got last entry date: ${lastDate}`);

    Logger.log('[getInitialData] END: Returning initial data.');
    return {
      accounts: accounts,
      transactions: transactions,
      partners: partners,
      lastDate: lastDate
    };
  } catch (e) {
    Logger.log('Error in getInitialData: ' + e.message);
    // エラーをスローしてフロントエンドの onFailure でキャッチさせる
    throw new Error('初期データの取得に失敗しました: ' + e.message);
  }
}

/**
 * 税額計算を実行します。
 * @param {object} input 入力データ（{ sales, expenses, deduction }）
 * @returns {object} 計算結果
 */
function calculateTaxes(input) {
  // ここに実際の税金計算ロジックを実装します
  const { sales, expenses, deduction } = input;
  const income = sales - expenses;
  const taxableIncome = Math.max(0, income - deduction);

  // ダミーの計算ロジック
  const incomeTax = taxableIncome * 0.15;
  const residentTax = taxableIncome * 0.10;
  const businessTax = Math.max(0, income - 2900000) * 0.05;

  const totalTax = incomeTax + residentTax + businessTax;

  // 1秒待って実際のAPIっぽさを出す
  Utilities.sleep(1000);

  const results = {
    taxableIncome: Math.floor(taxableIncome),
    incomeTax: Math.floor(incomeTax),
    residentTax: Math.floor(residentTax),
    businessTax: Math.floor(businessTax),
    totalTax: Math.floor(totalTax)
  };

  // 入力値と計算結果の両方を返す
  return { input, results };
}

/**
 * 計算結果をスプレッドシートに保存します。
 * @param {object} calcData 保存する計算データ（入力値と結果を含む）
 * @returns {string} 成功メッセージ
 */
function saveCalculation(calcData) {
  Utilities.sleep(1000);
  return saveCalculationHistory(calcData);
}

/**
 * フロントエンドから渡された取引データを登録します。
 * @param {object} transactionObject
 * @returns {object} 登録された取引データ
 */
function addTransaction(transactionObject) {
  let { date, drAccount, crAccount, amount, drAmount, crAmount, description, partner, paymentRecord, withholdingTax } = transactionObject;

  // 貸方金額が未入力または0の場合は借方金額と同額にする
  if (!crAmount) {
    crAmount = drAmount;
  }

  // amountは借方金額を保持（下位互換性のため）
  amount = drAmount;

  // サーバー側でIDを付与し、fileUrlの空文字を追加
  const id = 'TX' + Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyyMMdd-HHmmss-SSS');
  const fileUrl = '';

  const rowData = [
    id,
    new Date(date),
    drAccount,
    crAccount,
    drAmount,
    crAmount,
    description,
    partner,
    fileUrl,
    paymentRecord ? 1 : 0,
    withholdingTax ? 1 : 0
  ];

  appendRowData('TRANSACTIONS', rowData);

  // 登録したデータをオブジェクトとして返す
  const newTransaction = {
    id,
    date: new Date(date).toISOString(), // フロントエンドで扱いやすいようにISO文字列で返す
    dr_account: drAccount,
    cr_account: crAccount,
    dr_amount: drAmount,
    cr_amount: crAmount,
    description,
    partner,
    file_url: fileUrl,
    payment_record: paymentRecord ? 1 : 0,
    withholding_tax: withholdingTax ? 1 : 0
  };

  return newTransaction;
}

/**
 * 複合仕訳（複数の借方・貸方）を登録します。
 * 借方合計と貸方合計をバランスさせながら、スプレッドシートの1行ずつの形式に変換して保存します。
 * @param {object} complexData { date, description, partner, paymentRecord, withholdingTax, debits: [{account, amount}], credits: [{account, amount}] }
 * @returns {Array<object>} 登録された取引データのリスト
 */
function addComplexTransaction(complexData) {
  const { date, description, partner, paymentRecord, withholdingTax, debits, credits } = complexData;
  const timestamp = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyyMMdd-HHmmss-SSS');
  const groupId = 'TX' + timestamp;

  // 借方と貸方の明細をコピーして残高調整用に使用
  let dRemaining = debits.map(d => ({ ...d }));
  let cRemaining = credits.map(c => ({ ...c }));

  const results = [];
  let index = 0;

  // 借方と貸方の残高を付け合わせる（マッチングロジック）
  while (dRemaining.length > 0 && cRemaining.length > 0) {
    const d = dRemaining[0];
    const c = cRemaining[0];

    const amount = Math.min(d.amount, c.amount);
    const id = `${groupId}-${index++}`;
    const fileUrl = '';

    const rowData = [
      id,
      new Date(date),
      d.account,
      c.account,
      amount,
      amount,
      description,
      partner,
      fileUrl,
      paymentRecord ? 1 : 0,
      withholdingTax ? 1 : 0
    ];

    appendRowData('TRANSACTIONS', rowData);

    // 最後に入力した日付をスクリプトプロパティに保存（ループ内だが同じ日付なので上書きで問題なし）
    PropertiesService.getScriptProperties().setProperty('LAST_ENTRY_DATE', date);

    results.push({
      id,
      date: new Date(date).toISOString(),
      dr_account: d.account,
      cr_account: c.account,
      dr_amount: amount,
      cr_amount: amount,
      description,
      partner,
      file_url: fileUrl,
      payment_record: paymentRecord ? 1 : 0,
      withholding_tax: withholdingTax ? 1 : 0
    });

    // 残高を減らす
    d.amount -= amount;
    c.amount -= amount;

    // 金額が0になった明細を削除
    if (d.amount <= 0) dRemaining.shift();
    if (c.amount <= 0) cRemaining.shift();
  }

  return results;
}


/**
 * 全ての取引を集計して、売上と経費の合計を返します。
 * @returns {{sales: number, expenses: number}}
 */
function getTotalsFromTransactions() {
  const transactions = getDataAsObjects('TRANSACTIONS');
  const accounts = getDataAsObjects('ACCOUNTS').reduce((acc, current) => {
    acc[current.id] = current.category;
    return acc;
  }, {});

  let sales = 0;
  let expenses = 0;

  transactions.forEach(tx => {
    // 貸方（cr_account）が '収益' カテゴリならcr_amountを売上
    // Note: 以前は '売上' カテゴリをチェックしていましたが、
    // BS実装時に '収益' に統一したため、ここでも '収益' をチェックします。
    const crCategory = accounts[tx.cr_account];
    if (crCategory === '収益' || crCategory === '売上') {
      sales += Number(tx.cr_amount) || 0;
    }

    // 借方（dr_account）が '費用' カテゴリならdr_amountを経費
    const drCategory = accounts[tx.dr_account];
    if (drCategory === '費用' || drCategory === '経費') {
      expenses += Number(tx.dr_amount) || 0;
    }
  });

  return { sales, expenses };
}

/**
 * 既存の取引データを更新します。
 * @param {object} txObject 更新データ
 * @returns {object} 更新後の取引データ
 */
function updateTransaction(txObject) {
  const { id, date, drAccount, crAccount, drAmount, crAmount, description, partner, paymentRecord, withholdingTax } = txObject;

  // スプレッドシート側の更新用データを作成
  // ヘッダー名に合わせてキーを設定する
  const updateData = {
    'date': new Date(date),
    'dr_account': drAccount,
    'cr_account': crAccount,
    'dr_amount': drAmount,
    'cr_amount': crAmount,
    'description': description,
    'partner': partner,
    'payment_record': paymentRecord ? 1 : 0,
    'withholding_tax': withholdingTax ? 1 : 0
  };

  // Database.js の updateRowById を呼び出し（idカラムは0番目）
  const success = updateRowById('TRANSACTIONS', id, 0, updateData);

  if (!success) {
    throw new Error('指定されたIDの取引が見つかりませんでした。');
  }

  // フロントに返すための整形データ
  return {
    id: id,
    date: new Date(date).toISOString(),
    dr_account: drAccount,
    cr_account: crAccount,
    dr_amount: drAmount,
    cr_amount: crAmount,
    description: description,
    partner: partner,
    file_url: '', // 必要に応じて
    payment_record: paymentRecord ? 1 : 0,
    withholding_tax: withholdingTax ? 1 : 0
  };
}




/**
 * 接続テスト用関数
 * エディタの実行ボタンからこれを選択して、接続を確認してください。
 */
function testConnection() {
  try {
    const ss = getDbSpreadsheet();
    Logger.log('✅ 接続成功: ' + ss.getName());

    // シートの存在確認
    const sheets = [
      CONFIG.SHEET_NAMES.TRANSACTIONS,
      CONFIG.SHEET_NAMES.ACCOUNTS,
      CONFIG.SHEET_NAMES.PARTNERS,
      CONFIG.SHEET_NAMES.CONFIG,
      CONFIG.SHEET_NAMES.CALCULATION_HISTORY
    ];

    sheets.forEach(name => {
      const s = ss.getSheetByName(name);
      if (s) {
        Logger.log(`✅ シート確認OK: ${name}`);
      } else {
        Logger.log(`⚠️ シート未作成: ${name}`);
      }
    });

  } catch (e) {
    Logger.log('❌ 接続失敗: ' + e.message);
  }
}

/**
 * UIから呼び出されるデータベースリセット関数
 */
function resetDatabase() {
  Logger.log('データベースのリセット処理を開始します。');
  const message = setupDatabase();
  Logger.log('データベースのリセット処理が完了しました。');
  return message;
}

/**
 * 取引先リストをシートから取得します。
 */
function getPartners() {
  try {
    const rawPartners = getDataAsObjects('PARTNERS');
    // Ensure we only return items with valid ids
    return rawPartners.filter(p => p.id && p.name);
  } catch (e) {
    Logger.log('Error getting partners from sheet: ' + e);
    return [];
  }
}

/**
 * 取引先をシートに追加します。
 */
function savePartner(name) {
  const partners = getPartners();
  // 既存の最大のIDを取得してインクリメント
  let maxId = 0;
  partners.forEach(p => {
    if (p.id && String(p.id).startsWith('P-')) {
      const num = parseInt(String(p.id).replace('P-', ''), 10);
      if (!isNaN(num) && num > maxId) {
        maxId = num;
      }
    }
  });

  const newId = 'P-' + String(maxId + 1).padStart(4, '0');

  // シートに保存
  appendRowData('PARTNERS', [newId, name]);
  Logger.log(`取引先を追加しました: ${name} (${newId})`);

  return { id: newId, name: name };
}

/**
 * 指定された取引先の支払い調書データを集計します。
 */
function getPaymentRecordTotals(partnerId) {
  const transactions = getDataAsObjects('TRANSACTIONS');
  const accounts = getDataAsObjects('ACCOUNTS');

  // 「売掛金」に該当するID（複数ある場合はすべて）を特定
  const arAccountIds = accounts
    .filter(acc => acc.account_name === '売掛金')
    .map(acc => acc.id);

  let billedAmount = 0; // 請求金額（売掛金の借方合計）
  let paidAmount = 0;   // 支払金額（売掛金の貸方合計）
  let withholdingAmount = 0; // 源泉徴収金額

  transactions.forEach(tx => {
    // partnerが一致し、かつ支払い調書フラグが立っているものが対象
    if (tx.partner === partnerId && String(tx.payment_record) === '1') {

      // 借方が「売掛金」IDなら請求額に加算
      if (arAccountIds.includes(tx.dr_account) || tx.dr_account === '売掛金') {
        billedAmount += Number(tx.dr_amount) || 0;
      }

      // 貸方が「売掛金」IDなら支払額（回収額）に加算
      if (arAccountIds.includes(tx.cr_account) || tx.cr_account === '売掛金') {
        paidAmount += Number(tx.cr_amount) || 0;
      }

      // 源泉徴収フラグがある場合は源泉徴収額に加算
      if (String(tx.withholding_tax) === '1') {
        withholdingAmount += Number(tx.dr_amount) || 0;
      }
    }
  });

  const unpaidAmount = billedAmount - paidAmount;

  return {
    billedAmount,
    paidAmount,
    withholdingAmount,
    unpaidAmount
  };
}

/**
 * ユーティリティ: 取引先マスタシートのヘッダーが正しいか確認し、修正する
 */
function fixPartnerHeaders() {
  const sheet = getOrCreateSheet('PARTNERS');
  const headers = CONFIG.SHEET_HEADERS.PARTNERS;

  // 1行目にヘッダーを強制設定する
  if (headers && headers.length > 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    Logger.log('PARTNERS sheet headers have been updated to: ' + headers.join(', '));
    return '取引先マスタシートのヘッダーを修正しました: ' + headers.join(', ');
  }
  return '修正するヘッダー情報が見つかりません。';
}

/**
 * 貸借対照表（BS）用データを取得・集計します。
 * @returns {object} BSデータ { assets, liabilities, equity, netIncome, totalAssets, totalLiabilitiesAndEquity }
 */
function getBalanceSheetData() {
  const accounts = getDataAsObjects('ACCOUNTS');
  const transactions = getDataAsObjects('TRANSACTIONS');

  const accountBalances = {};
  accounts.forEach(acc => {
    // 表示用の名前を作成 (名前 + 詳細)
    const displayName = acc.account_name + (acc.detail ? ` ${acc.detail}` : '');

    accountBalances[acc.id] = {
      id: acc.id,
      name: displayName,
      category: acc.category,
      balance: Number(acc.opening_balance) || 0
    };
  });

  transactions.forEach(tx => {
    const drAcc = accountBalances[tx.dr_account];
    const crAcc = accountBalances[tx.cr_account];

    if (drAcc) {
      if (drAcc.category === '資産' || drAcc.category === '費用') {
        drAcc.balance += Number(tx.dr_amount) || 0;
      } else {
        drAcc.balance -= Number(tx.dr_amount) || 0;
      }
    }

    if (crAcc) {
      if (crAcc.category === '資産' || crAcc.category === '費用') {
        crAcc.balance -= Number(tx.cr_amount) || 0;
      } else {
        crAcc.balance += Number(tx.cr_amount) || 0;
      }
    }
  });

  const assets = [];
  const liabilities = [];
  const equity = [];
  let totalRevenue = 0;
  let totalExpense = 0;

  Object.values(accountBalances).forEach(acc => {
    if (acc.category === '資産') {
      assets.push({ name: acc.name, balance: acc.balance });
    } else if (acc.category === '負債') {
      liabilities.push({ name: acc.name, balance: acc.balance });
    } else if (acc.category === '純資産') {
      equity.push({ name: acc.name, balance: acc.balance });
    } else if (acc.category === '収益') {
      totalRevenue += acc.balance;
    } else if (acc.category === '費用') {
      totalExpense += acc.balance;
    }
  });

  const netIncome = totalRevenue - totalExpense;
  const totalAssets = assets.reduce((sum, a) => sum + a.balance, 0);
  const totalLiabilities = liabilities.reduce((sum, l) => sum + l.balance, 0);
  const totalEquity = equity.reduce((sum, e) => sum + e.balance, 0);
  const totalLiabilitiesAndEquity = totalLiabilities + totalEquity + netIncome;

  return {
    assets,
    liabilities,
    equity,
    netIncome,
    totalAssets,
    totalLiabilitiesAndEquity
  };
}

/**
 * 開始残高を一括更新します。
 * @param {Array<object>} balances - [{accountId, balance}, ...]
 */
function updateOpeningBalances(balances) {
  const sheet = getOrCreateSheet('ACCOUNTS');
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const idIdx = headers.indexOf('id');
  const obIdx = headers.indexOf('opening_balance');

  if (idIdx === -1 || obIdx === -1) {
    throw new Error('ACCOUNTSシートのヘッダーが正しくありません。');
  }

  balances.forEach(b => {
    for (let i = 1; i < data.length; i++) {
      if (data[i][idIdx] === b.accountId) {
        sheet.getRange(i + 1, obIdx + 1).setValue(b.balance);
        break;
      }
    }
  });

  return '開始残高を更新しました。';
}

/**
 * 新しい勘定科目を登録します。
 * @param {object} account - 勘定科目の情報 {name: string, category: string, detail: string}
 * @returns {object} 追加された勘定科目の情報
 */
function addAccount(account) {
  if (!account || !account.name || !account.category) {
    throw new Error('勘定科目の名前と分類は必須です。');
  }

  // IDの生成: ACC-YYYYMMDD-HHMMSS
  const id = 'ACC-' + Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyyMMdd-HHmmss');

  const rowData = [
    id,
    account.name,   // account_name
    account.detail || '', // detail
    account.category,   // category
    '',             // tax_type
    0               // opening_balance
  ];

  appendRowData('ACCOUNTS', rowData);
  Logger.log(`勘定科目を登録しました: ${account.name} ${account.detail || ''} (ID: ${id})`);

  return { ...account, id: id };
}




/**
 * BS集計ロジックのテスト用
 */
function testBalanceSheetAggregation() {
  const data = getBalanceSheetData();
  Logger.log('BS Data: ' + JSON.stringify(data, null, 2));
}
