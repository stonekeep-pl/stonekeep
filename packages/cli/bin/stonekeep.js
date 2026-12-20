#!/usr/bin/env node
// An old Node.js has to be able to read this file: no static import, no top-level await.
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 20 || major === 21 || (major === 20 && minor < 19) || (major === 22 && minor < 13)) {
  process.stderr.write(
    `Stonekeep potrzebuje Node.js 20.19, 22.13 albo nowszego, a tu działa ${process.versions.node}: zainstaluj nową wersję z https://nodejs.org i uruchom to samo polecenie jeszcze raz.\n`,
  );
  process.exitCode = 2;
} else {
  import('../dist/index.js')
    .then(({ main }) => main(process.argv.slice(2)))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      // 1 means that something was found, and an unexpected error has found nothing
      process.stderr.write(
        `error: Nieoczekiwany błąd programu. Wynik nie powstał.\n${(error && error.stack) || error}\n`,
      );
      process.exitCode = 2;
    });
}
