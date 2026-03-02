/**
 * スプレッドシートの初期セットアップを行うスクリプトです。
 * データベース用のスプレッドシート側で実行するか、
 * スタンドアロンGAS側から CONFIG.DB_SHEET_ID を使用して実行してください。
 */

function setupDatabase() {
  const ss = getDbSpreadsheet();

  // 1. T_Transactions シートのセットアップ (ヘッダーのみ)
  setupSheet(ss, 'TRANSACTIONS', CONFIG.SHEET_HEADERS.TRANSACTIONS, []);

  // 2. M_Accounts シートのセットアップ (ヘッダーのみ)
  const defaultAccounts = [
    ['ACC-001', '売上高', '', '収益', '課税10%', 0],
    ['ACC-002', '消耗品費', '', '費用', '課税10%', 0],
    ['ACC-003', '通信費', '', '費用', '課税10%', 0],
    ['ACC-004', '旅費交通費', '', '費用', '非課税', 0],
    ['ACC-005', '現金', '', '資産', '対象外', 0],
    ['ACC-006', '普通預金', '', '資産', '対象外', 0]
  ];
  setupSheet(ss, 'ACCOUNTS', CONFIG.SHEET_HEADERS.ACCOUNTS, defaultAccounts);

  // 3. Config シートのセットアップ
  setupSheet(ss, 'CONFIG', CONFIG.SHEET_HEADERS.CONFIG, [
    ['TARGET_YEAR', '2024', '申告対象年度'],
    ['APP_NAME', 'AppScriptTax', 'アプリケーション名']
  ]);

  const url = ss.getUrl();
  return `データベースのセットアップが完了しました。\nスプレッドシート名: "${ss.getName()}"\nURL: ${url}`;
}

/**
 * 指定した名前のシートを作成し、データを流し込みます。
 * 既存のシートがある場合は一旦クリアします。
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss
 * @param {string} sheetKey
 * @param {Array<string>} headers
 * @param {Array<Array>} data
 */
function setupSheet(ss, sheetKey, headers, data) {
  const name = CONFIG.SHEET_NAMES[sheetKey];
  let sheet = ss.getSheetByName(name);
  if (sheet) {
    sheet.clear();
  } else {
    sheet = ss.insertSheet(name);
  }

  // ヘッダーとデータを結合
  const allData = [headers, ...data];

  sheet.getRange(1, 1, allData.length, headers.length).setValues(allData);
  sheet.setFrozenRows(1);
  sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
}