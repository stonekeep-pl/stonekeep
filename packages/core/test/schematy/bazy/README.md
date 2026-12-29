# Schemas of other databases: the two sets

Eight kinds of files that describe a database and that Stonekeep reads without a server. For each kind there
are two sets of invented files with the expected fields written by hand in `../../schema-bazy.test.ts`:

- `dev/`: the development set. The readers were written and corrected against it.
- `held/`: the held-out set. It was written before the readers, together with `dev/` (commit `baff6b9`), and
  was not run and its failures were not looked at while the readers were written.

`STONEKEEP_BAZY_PART=dev` runs the development sets alone. `STONEKEEP_MEASURE_BAZY=<file>` writes what was
measured into a file and asserts nothing.

## What was measured

"Found" is fields found of fields expected. "Wrong" is fields listed that the truth does not have. "Named" is
places that cannot be read from the text and that the result names with file and line, of those expected.
"Comments" is comments of columns carried over, of those expected.

Before any change (the readers of 0.10, development sets, 2026-12-26):

| kind         | found    | wrong | note                                                    |
| ------------ | -------- | ----- | ------------------------------------------------------- |
| tsql         | 37 of 37 | 0     | comments 0 of 2 (MS_Description)                        |
| sqlite       | 42 of 47 | 0     | a table whose name is written as a text was not read    |
| snowflake    | 38 of 38 | 0     | comments 5 of 5                                         |
| bigquery     | 24 of 57 | 31    | parts of STRUCT taken for columns, paths in backticks   |
| dbt          | 0 of 34  | 0     | not read                                                |
| mongoose     | 0 of 54  | 0     | not read, the file was named as a form that is not read |
| jsonschema   | 0 of 34  | 0     | not read                                                |
| prisma-mongo | 17 of 31 | 8     | composite types listed under their own names            |

The held-out sets were not measured before the change: nobody was to see them.

After the readers were written (commit `cfb1854`), development sets:

| kind         | found    | wrong | named  | comments |
| ------------ | -------- | ----- | ------ | -------- |
| tsql         | 37 of 37 | 0     | 0 of 0 | 2 of 2   |
| sqlite       | 47 of 47 | 0     | 0 of 0 | 0 of 0   |
| snowflake    | 38 of 38 | 0     | 0 of 0 | 5 of 5   |
| bigquery     | 57 of 57 | 0     | 0 of 0 | 2 of 2   |
| dbt          | 34 of 34 | 0     | 2 of 2 | 3 of 3   |
| mongoose     | 54 of 54 | 0     | 5 of 5 | 0 of 0   |
| jsonschema   | 34 of 34 | 0     | 2 of 2 | 2 of 2   |
| prisma-mongo | 31 of 31 | 0     | 0 of 0 | 1 of 1   |

Held-out sets, the first and only run (the same commit, 2026-12-27). Nothing was changed after it:

| kind         | found    | wrong | named  | comments | note                                    |
| ------------ | -------- | ----- | ------ | -------- | --------------------------------------- |
| tsql         | 42 of 42 | 0     | 0 of 0 | 3 of 3   |                                         |
| sqlite       | 55 of 55 | 0     | 0 of 0 | 0 of 0   |                                         |
| snowflake    | 41 of 41 | 0     | 0 of 0 | 4 of 4   | one statement named without need, below |
| bigquery     | 38 of 38 | 0     | 0 of 0 | 3 of 3   |                                         |
| dbt          | 41 of 41 | 0     | 1 of 1 | 6 of 6   |                                         |
| mongoose     | 57 of 57 | 0     | 3 of 3 | 0 of 0   |                                         |
| jsonschema   | 38 of 38 | 0     | 1 of 1 | 4 of 4   |                                         |
| prisma-mongo | 40 of 40 | 0     | 0 of 0 | 1 of 1   |                                         |

The one thing the held-out run showed: `ALTER TABLE ... MODIFY COLUMN EMAIL SET MASKING POLICY ...`
(`held/snowflake/hurtownia/szkola.sql:55`) is named as a change that was not understood. No column is lost or
changed by it, the note is one too many. It was left as it is, so that the numbers above stay those of a run on
files the readers had never met.

## What these numbers are not

Both sets were written by the same author as the readers, on the same day, from the same idea of what such
files look like. The held-out set shows that the readers were not fitted to single files; it does not show how
they do on the schemas of real projects. No real project was read here, and no server took part: SQL Server,
Snowflake and BigQuery never checked that the scripts are valid.
