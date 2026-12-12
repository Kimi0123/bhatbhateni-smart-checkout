function assertTestDatabase(databaseName) {
  if (typeof databaseName !== 'string' || !databaseName.endsWith('_test')) {
    throw new Error(
      `Refusing to run against non-test database "${databaseName || '<unset>'}". Database name must end with "_test".`
    );
  }
}

module.exports = { assertTestDatabase };
