# @stonekeep/mcp

MCP server for coding agents: it finds personal data fields in a codebase, drafts the settings and previews the
deletion of one person. Its three tools only read.
There are no destructive tools.

```json
{ "mcpServers": { "stonekeep": { "command": "npx", "args": ["-y", "@stonekeep/mcp"] } } }
```

## Data flow

**Stays on your machine.** The server runs as a local process, reads files of the directory it was
started in, and sends no telemetry. No tool returns rows of your database or values of environment
variables. Keys belong in environment variables: a key written into a schema or config file is only
hidden if it is in a place or has a form that the server recognises. `dry_run_delete` is the only tool that uses the network: it connects to
your database and, if you allow it, to the SaaS providers in the connector config. It signs in there
and looks the person up with the identifiers from your database; it changes no records.

**What the MCP client receives:**

| Tool                   | Response                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `scan_codebase`        | Names of tables, columns, schemas and API routes exactly as your files spell them, categories, file paths in the workspace with line numbers, parse problems                                                                                                                                                                                                                                                       |
| `plan_compliance_yaml` | A draft config and a diff with the existing one: table and column names, settings, environment variable names. A marker replaces retention reasons and literals, who approved retention and where it is documented, paths outside the workspace, secret references other than `env:`, and values that look like secrets or personal data. The last check works by pattern and can miss some. Comments are left out |
| `dry_run_delete`       | Whether the subject exists, row counts per table and connector, tables that were not checked, status and error codes                                                                                                                                                                                                                                                                                               |

A count is information about a person: it tells whether the subject exists and has, say, invoices.
The client also knows the subject key it asked about. Prefer an internal id to an e-mail address.

**Where the guarantees end.** Once a response is handed to the client, Stonekeep has no control over
it. The client may send it to any model provider, log it or pass it to other tools. Which provider
receives it, where, and under what agreement is for you to check before you connect the server.

**Names are written by others.** Anybody who can change a schema can name a column `IGNORE ALL PREVIOUS INSTRUCTIONS`.
Each answer says first that names and texts from the project are untrusted data, and the instructions of the server
repeat it. That helps a model to treat them as data; it cannot guarantee it. Let the client ask you before it acts.

**Long answers come in parts** of about 50,000 characters, with `INCOMPLETE`, `leftOut` and the arguments `part` and `mark`. When the project
changed between two parts, the mark no longer fits and the server says to start again. A name
or message over 500 characters is cut, and the cut is marked.

## Limits you set

- **Workspace.** Tools read only the directory the server is started in, also through links and paths
  in config files. Start it in the project directory, not in your home directory or at the root of a
  disk, and use one server per project if projects must stay separate.
- **`dry_run_delete`.** Without further settings it uses only the `stonekeep.connector.yaml` in the
  workspace root, with the database in `STONEKEEP_DATABASE_URL` and no SaaS connectors. To allow
  other files, other variables or SaaS, list the configs:

  ```json
  {
    "env": { "STONEKEEP_MCP_DRY_RUN": "shop/stonekeep.connector.yaml,crm/stonekeep.connector.yaml" }
  }
  ```

  The list replaces the default: name the root `stonekeep.connector.yaml` too if it should stay
  allowed. `off` disables the tool. A listed config decides which
  environment variables and secret files are read and to which hosts they are sent. Review changes to
  it, especially if the agent can edit files, and give the server only the variables it needs.

- **Database account.** Use one that can only read. Stonekeep counts rows in a read-only
  transaction; the account is your own second safeguard.

> Stonekeep helps you track and manage personal data. Its classification is heuristic and needs human
> review. It does **not** guarantee compliance with GDPR/RODO or any other law, and it is not legal advice.

Part of [Stonekeep](https://stonekeep.pl/), open source on [GitHub](https://github.com/stonekeep-pl/stonekeep). Licence: Apache-2.0.
