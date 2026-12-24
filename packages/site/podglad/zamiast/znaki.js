// Stands in for core/src/parsers/marks.ts, which looks for a schema in a file over the size limit. The page
// refuses such a file by its size before it is read (nazwy.js). One that came here all the same would be
// named as not read, never as "no schema".
export const schemaMarks = () => ({ add: () => true, end: () => true });
