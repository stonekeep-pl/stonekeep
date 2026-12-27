/** Which files the analysis of data paths reads. `stonekeep pr` asks the same question with the same words. */

import { isComponentFile } from '../../changes/component.js';

/** Drupal keeps PHP in files of its own kinds. */
export const PHP_FILE = /\.(?:php\d?|phtml|inc|module|install|theme|profile|engine)$/i;
/** Read only for the addresses that its markup is built with. */
export const TWIG_FILE = /\.twig$/i;
export const JS_FILE = /\.(?:[cm]?js|jsx)$/i;
export const TS_FILE = /\.(?:[cm]?ts|tsx)$/i;
/** Python 3. A stub (`.pyi`) holds types only and a notebook is no source text: neither is read. */
export const PY_FILE = /\.pyw?$/i;
/** Types only: nothing in it runs. */
export const DECLARATIONS = /\.d\.(?:[^/]+\.)?[cm]?ts$/i;
const TEST_FILE =
  /(?:^|\/)(?:__tests__|__mocks__|tests?|spec|e2e)\/|\.(?:test|spec|cy|stories)\.[cm]?[jt]sx?$|Test\.php$|(?:^|\/)(?:test_[^/]*|[^/]*_test|conftest)\.py$/;
const LIBRARY_FILE = /[.-]min\.[cm]?js$/i;
/** Never scanned for schemas, but their scripts are code of the project like any other. */
export const CI_DIR = /^\.git(?:hub|lab)$/;

/** TypeScript, JavaScript, PHP or Python. Says nothing about whether this one file is read. */
export const isAnalysedCode = (path: string): boolean =>
  [PHP_FILE, JS_FILE, TS_FILE, PY_FILE].some((x) => x.test(path)) && !DECLARATIONS.test(path);

/** Also a declaration file and a component: only the text of these can tell whether there is code to read. */
export const isCodeFile = (path: string): boolean =>
  [PHP_FILE, JS_FILE, TS_FILE, PY_FILE].some((x) => x.test(path)) || isComponentFile(path);

/** Code that is left out because of its name. */
export const skippedKind = (path: string): 'test' | 'library' | undefined =>
  TEST_FILE.test(path) ? 'test' : LIBRARY_FILE.test(path) ? 'library' : undefined;

/** A bundle: nobody writes lines like this. */
export const isBundle = (text: string): boolean =>
  text.length > 20_000 && text.length / (text.split('\n').length || 1) > 500;
