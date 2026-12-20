/**
 * She is customer 2 and a currency has 2 decimals. When is an equal number only a number? When nothing in
 * the name of the column speaks of somebody or of a link, the table has nothing to do with people, and the
 * number is small. Such a column is named in the result and asks nothing. Everything else stays a question.
 */
import { normalizeName } from '../normalize.js';
import { namesSomebody } from './key-names.js';

/** Up to three digits. Four and more are in a table of settings because somebody put them there. */
export const isSmall = (value: string): boolean => /^\d{1,3}$/.test(value);

/** The form of a key: `salon_id`, `id_salon`, `nr_umowy`, `klientid`, `uid`. Not `paid` or `valid`. */
const KEY = /(?:^|_)(?:id|uuid|uid|key|klucz|fk|nr|no|num|numer|number|ref)(?:_|$)|id$/;
const NO_KEY = /(?:^|_)(?:paid|unpaid|valid|invalid|void|grid|solid|hybrid)$/;
/** Whose, for whom, about whom. */
const LINK =
  /^(?:ref\w*|rel(?:ated|acja|ation)?|dotycz\w*|powiazan\w*|polaczon\w*|nalez\w*|przypisan\w*|przydzielon\w*|assigned|belongs|link(?:ed)?|target|cel|dla|do|od|for|from|to|by|przez|kto|kogo|komu|kim|czyj\w*|who|whom|whose|parent|rodzic|podmiot|party|partner\w*|kontrah\w*)$/;
/** People in short: `kl`, `cust`, `prac`. */
const SHORT =
  /^(?:kl|kli|klt|cli|cust|usr\w*|os|per|pers|prac|emp|empl|wlasc|uzyt\w*|czl|pac|acc|acct|kto\w*)$/;
/** Who did it (`wystawil`, `dodala`) and who somebody is (`opiekun`, `kierownik`, `seller`, `assignee`). */
const DOER =
  /(?:[^a]il|yl|[bdgjklnpstwz]al)a?$|(?:er|or|ee|ent|ant|ist|man|user|nik|arz|rz|ca|ciel|iec|yk|ik|un|ista)$/;

/** Could a column called so hold the number of a person? Unsure is yes. */
export function couldRefer(column: string, person: string): boolean {
  const name = normalizeName(column);
  const words = name.split('_').filter((w) => w !== '');
  return (
    // `x`, `abc`: nobody can tell
    name.replace(/_/g, '').length <= 3 ||
    (KEY.test(name) && !NO_KEY.test(name)) ||
    namesSomebody(column, person) ||
    words.some(
      (w) => namesSomebody(`${w}_id`, person) || LINK.test(w) || SHORT.test(w) || DOER.test(w),
    )
  );
}
