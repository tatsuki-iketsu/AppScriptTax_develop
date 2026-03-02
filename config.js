/**
 * Project Configuration
 * プロパティサービスを利用して、動的に設定を取得します。
 */
const CONFIG = {
  /**
   * スクリプトプロパティからスプレッドシートIDを取得します。
   */
  get DB_SHEET_ID() {
    return PropertiesService.getScriptProperties().getProperty('DB_SHEET_ID');
  },

  /**
   * 使用するシート名の定義
   */
  get SHEET_NAMES() {
    const props = PropertiesService.getScriptProperties().getProperties();
    return {
      TRANSACTIONS: props['SHEET_TRANSACTIONS'] || 'T_Transactions',
      ACCOUNTS: props['SHEET_ACCOUNTS'] || 'M_Accounts',
      PARTNERS: props['SHEET_PARTNER'] || 'M_Partners',
      CONFIG: props['SHEET_CONFIG'] || 'Config',
      CALCULATION_HISTORY: props['SHEET_CALCULATION_HISTORY'] || 'T_CalculationHistory'
    };
  },

  /**
   * 各シートのヘッダー定義（自動作成用）
   */
  get SHEET_HEADERS() {
    return {
      TRANSACTIONS: ['id', 'date', 'dr_account', 'cr_account', 'dr_amount', 'cr_amount', 'description', 'partner', 'file_url', 'payment_record', 'withholding_tax'],
      ACCOUNTS: ['id', 'account_name', 'detail', 'category', 'tax_type', 'opening_balance'],
      PARTNERS: ['id', 'name'],
      CONFIG: ['key', 'value', 'description'],
      CALCULATION_HISTORY: ['id', 'date', 'sales', 'expenses', 'deduction', 'taxableIncome', 'incomeTax', 'residentTax', 'businessTax', 'totalTax']
    };
  },

  TIMEZONE: 'JST'
};