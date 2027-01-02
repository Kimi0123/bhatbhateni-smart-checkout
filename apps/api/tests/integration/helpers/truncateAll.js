const INTEGRATION_TABLES = [
  'scan_events',
  'cart_items',
  'shopping_sessions',
  'stock_movements',
  'inventory',
  'product_codes',
  'products',
  'categories',
  'refresh_tokens',
  'users'
];

export async function truncateAllTables(sequelize) {
  const quoted = INTEGRATION_TABLES.map((name) => `"${name}"`).join(', ');
  await sequelize.query(`TRUNCATE TABLE ${quoted} RESTART IDENTITY;`);
}
