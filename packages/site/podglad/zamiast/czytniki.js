// Stands in for the readers of core/src/parsers that the page does not carry: migrations of Laravel and
// of Doctrine (with the PHP parser behind them), entities of Doctrine in PHP and in XML, and schemas of
// Drizzle. They are a quarter of the size of the page, and the program reads them: `stonekeep scan`.
//
// How such a file is told is taken from the program itself, so the page and the program mean the same
// files. What the page does with one is different: it names it, with `TYLKO_PROGRAM`, as a file this page
// does not read. It is never passed over: a project made of such files alone is not "no schema".
export { isEntityPath, looksLikeDoctrine } from '../../../core/src/parsers/doctrine.ts';
export { isDoctrineXmlPath, looksLikeDoctrineXml } from '../../../core/src/parsers/doctrine-xml.ts';
export { looksLikeDrizzle } from '../../../core/src/parsers/drizzle.ts';
export { isPhpMigrationPath, looksLikePhpMigration } from './znaki-migracji.js';

export const TYLKO_PROGRAM = 'read by the program only';

const nazwij = (pliki, skipped) => {
  for (const p of pliki) skipped({ file: p.path, kind: 'form', what: TYLKO_PROGRAM });
  return [];
};
export const afterLaravelDumps = (_sql, php) => php;
export const readPhpMigrations = (pliki, _report, skipped) => nazwij(pliki, skipped);
export const parseDoctrine = (pliki, _report, skipped) => nazwij(pliki, skipped);
export const parseDrizzle = (pliki, _report, skipped) => nazwij(pliki, skipped);
export const phpClassHeads = () => [];
export const withoutEntityDoubles = (pola) => pola;
// Schemas of Mongoose, validators of MongoDB and files of dbt: the program reads them, the page has no room even
// for their marks. The scanner leaves these readers out of the page (STONEKEEP_PAGE in buduj.mjs), so nothing
// calls what stands below; a file of Mongoose is named as a form that is not read here, as before.
export const looksLikeMongoose = () => false;
export const isMongoScriptPath = () => false;
export const looksLikeMongoValidator = () => false;
export const parseMongoose = () => [];
export const parseMongoValidators = () => [];
export const mayBeDbt = () => false;
export const parseDbt = () => [];
