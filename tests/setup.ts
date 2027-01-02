// Runs in every test worker before the test file is imported: point the
// integration tests at the throwaway database prepared by tests/global-setup.ts
// so the developer's real app database is never touched.
if (process.env['SANDBOX_HARNESS_MYSQL_USER'] && process.env['SANDBOX_HARNESS_MYSQL_PASSWORD']) {
  process.env['SANDBOX_HARNESS_MYSQL_DATABASE'] = 'sandbox_harness_test'
}
