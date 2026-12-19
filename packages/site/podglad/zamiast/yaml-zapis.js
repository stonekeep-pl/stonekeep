// Stands in for the half of `yaml` that writes YAML. The page only reads it. The one place where reading
// needs it is a key that is itself a list or a map; such a key names no field, so any text will do.
const klucz = () => '[?]';
export const createStringifyContext = () => ({});
export {
  klucz as stringify,
  klucz as stringifyCollection,
  klucz as stringifyDocument,
  klucz as stringifyNumber,
  klucz as stringifyPair,
  klucz as stringifyString,
};
