/**
 * データベース操作ユーティリティ
 */

/**
 * データベース用スプレッドシートオブジェクトを取得します。
 * IDが未設定の場合は新規に作成します。
 */
function getDbSpreadsheet() {
  const scriptProperties = PropertiesService.getScriptProperties();
  let id = scriptProperties.getProperty('DB_SHEET_ID');

  if (id) {
    try {
      Logger.log(`スプレッドシート (ID: ${id}) を開きます。`);
      return SpreadsheetApp.openById(id);
    } catch (e) {
      Logger.log(`ID: ${id} のスプレッドシートを開けませんでした。データベースを再作成します。理由: ${e.toString()}`);
    }
  }

  // IDが存在しないか、または上記try-catchが失敗した場合にここに来る
  Logger.log('スプレッドシートが未設定または無効のため、新規に作成します。');
  const ss = SpreadsheetApp.create('AppScriptTax_Database');
  id = ss.getId();
  scriptProperties.setProperty('DB_SHEET_ID', id);
  Logger.log(`✅ 新規スプレッドシートを作成し、ID (${id}) をプロパティに保存しました。`);
  Logger.log(`URL: ${ss.getUrl()}`);
  return ss;
}

/**
 * 指定した名前のシートを取得します。存在しない場合は自動作成します。
 * @param {string} sheetKey - CONFIG.SHEET_NAMES のキー (例: 'TRANSACTIONS')
 */
function getOrCreateSheet(sheetKey) {
  const ss = getDbSpreadsheet();
  // 修正箇所: CONFIG.SHEET_NAMES[sheetKey] で正しく名前を取得
  const name = CONFIG.SHEET_NAMES[sheetKey];

  if (!name) {
    throw new Error(`Invalid sheetKey: ${sheetKey}`);
  }

  let sheet = ss.getSheetByName(name);

  if (!sheet) {
    Logger.log(`Sheet "${name}" not found. Creating a new one...`);
    sheet = ss.insertSheet(name);

    const headers = CONFIG.SHEET_HEADERS[sheetKey];
    if (headers) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.setFrozenRows(1);
      sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    }
  }
  return sheet;
}

/**
 * データをオブジェクト形式の配列として取得します。
 * 日付形式のゆらぎ（時刻の混入など）を自動補正します。
 */
function getDataAsObjects(sheetKey) {
  Logger.log(`[getDataAsObjects] START: sheetKey="${sheetKey}"`);
  const sheet = getOrCreateSheet(sheetKey);

  if (sheet.getLastRow() === 0) {
    return [];
  }

  const data = sheet.getDataRange().getValues();
  if (data.length <= 1) {
    return [];
  }

  const headers = data[0].map(h => String(h).trim());
  const rows = data.slice(1);

  const objects = rows.map(row => {
    const obj = {};
    headers.forEach((header, index) => {
      if (header) {
        let value = row[index];

        // --- ここから日付補正ロジック ---
        // ヘッダー名に "date" が含まれる、または値が日付オブジェクトの場合
        if (header.toLowerCase().includes('date') || value instanceof Date) {
          value = formatToYmd(value);
        }
        // --- ここまで ---

        obj[header] = value;
      }
    });
    return obj;
  });

  Logger.log(`[getDataAsObjects] END: Returning ${objects.length} objects.`);
  return objects;
}

/**
 * どんな形式の日付でも YYYY/MM/DD 形式の文字列に変換するヘルパー関数
 */
function formatToYmd(val) {
  if (!val) return "";

  // 1. Dateオブジェクト（時刻付きなど）の場合
  if (val instanceof Date) {
    const y = val.getFullYear();
    const m = ("0" + (val.getMonth() + 1)).slice(-2);
    const d = ("0" + val.getDate()).slice(-2);
    return `${y}/${m}/${d}`;
  }

  // 2. 文字列の場合 ("2025/01/13 9:00:00" や "2025-01-13" など)
  if (typeof val === 'string' && val.length > 0) {
    // スペースで分割して日付部分だけ取り出し、ハイフンがあればスラッシュに変換
    const datePart = val.trim().split(' ')[0].replace(/-/g, '/');
    return datePart;
  }

  return val;
}

/**
 * 指定したシートに1行データを追加します。
 */
function appendRowData(sheetKey, rowData) {
  const sheet = getOrCreateSheet(sheetKey);
  sheet.appendRow(rowData);
}

/**
 * IDに基づいて行を更新します。
 */
function updateRowById(sheetKey, id, idColumnIndex, updateData) {
  const sheet = getOrCreateSheet(sheetKey);
  const data = sheet.getDataRange().getValues();
  const headers = data[0];

  for (let i = 1; i < data.length; i++) {
    if (data[i][idColumnIndex] == id) {
      const rowNum = i + 1;
      for (const key in updateData) {
        const colIndex = headers.indexOf(key);
        if (colIndex !== -1) {
          sheet.getRange(rowNum, colIndex + 1).setValue(updateData[key]);
        }
      }
      return true;
    }
  }
  return false;
}

/**
 * 取引明細を登録する
 */
function addTransaction(date, drAccount, crAccount, amount, description, fileUrl = '') {
  const id = 'TX' + Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyyMMdd-HHmmss');

  const rowData = [
    id,
    date,
    drAccount,
    crAccount,
    amount,
    description,
    fileUrl
  ];

  appendRowData('TRANSACTIONS', rowData);
  Logger.log(`取引を登録しました: ${id}`);
}

/**
 * サンプル取引の登録実行
 */
function runSampleRegistration() {
  addTransaction(
    new Date(),
    '消耗品費',
    '現金',
    1000,
    'サンプル文具購入'
  );
}

/**
 * 税額計算の結果を履歴として保存します。
 * @param {object} calcData 計算結果のデータ
 * @returns {string} 成功メッセージ
 */
function saveCalculationHistory(calcData) {
  const id = 'CALC' + Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyyMMdd-HHmmss-SSS');
  const date = new Date();

  const rowData = [
    id,
    date,
    calcData.input.sales,
    calcData.input.expenses,
    calcData.input.deduction,
    calcData.results.taxableIncome,
    calcData.results.incomeTax,
    calcData.results.residentTax,
    calcData.results.businessTax,
    calcData.results.totalTax
  ];

  appendRowData('CALCULATION_HISTORY', rowData);
  Logger.log(`計算履歴を保存しました: ${id}`);

  return '計算結果を履歴に保存しました。';
}

