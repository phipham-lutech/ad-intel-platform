// The integration specs insert and delete rows, so they must never run on the database the dev stack uses.
const DEV_DATABASE = "adintel";

for (const [name, url] of Object.entries(process.env)) {
  if (name.endsWith("TEST_DATABASE_URL") && url && new URL(url).pathname === `/${DEV_DATABASE}`) {
    throw new Error(
      `${name} points at the dev database "${DEV_DATABASE}": use a separate migrated one, e.g. adintel_test`,
    );
  }
}
