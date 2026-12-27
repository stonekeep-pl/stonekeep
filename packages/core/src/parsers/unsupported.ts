/**
 * Schema definitions in a form Stonekeep does not read. Finding them matters as much as reading the
 * others: a project with one `.sql` file and forty Django migrations would otherwise look checked.
 *
 * Read, and so not listed here: SQL, Prisma, TypeORM, JSON Schema, OpenAPI, the migrations of Laravel
 * and of Doctrine (`php-migrations.ts`) and entities of Doctrine mapped with attributes or annotations
 * (`doctrine.ts`) or in XML (`doctrine-xml.ts`), and tables of Drizzle in files that import
 * `drizzle-orm` themselves (`drizzle.ts`; the form below names the others), schemas of Mongoose in files that name
 * `mongoose` (`mongoose.ts`; the forms below name the others and the classes of NestJS), `$jsonSchema` validators of
 * MongoDB and property files of dbt. A mapping of Doctrine in YAML is not read.
 *
 * Paths decide which files are opened at all, so ordinary code costs nothing.
 */
interface Form {
  name: string;
  path: RegExp;
  text: RegExp;
}

const FORMS: readonly Form[] = [
  {
    name: 'Django',
    path: /(?:^|\/)(?:migrations\/[^/]+|models|models\/[^/]+)\.py$/,
    text: /\bmigrations\.(?:CreateModel|AddField)\b|\bmodels\.Model\b/,
  },
  {
    name: 'SQLAlchemy or Alembic',
    path: /\.py$/,
    text: /\b__tablename__\s*=|\bop\.(?:create_table|add_column)\s*\(|\bmapped_column\s*\(/,
  },
  {
    name: 'Rails',
    path: /(?:^|\/)(?:db\/schema|db\/migrate\/[^/]+)\.rb$/,
    text: /\b(?:create_table|add_column|change_table)\b/,
  },
  { name: 'Doctrine MongoDB ODM', path: /\.php$/, text: /\bDoctrine\\ODM\\\w+\\Mapping\b/ },
  { name: 'Doctrine MongoDB ODM', path: /\.xml$/, text: /<doctrine-mongo-mapping[\s>]/ },
  {
    name: 'Doctrine YAML mapping',
    path: /\.(?:orm|dcm)\.ya?ml$/,
    text: /^\s+type:\s*(?:entity|mappedSuperclass|embeddable)\b/m,
  },
  {
    name: 'Hibernate (JPA)',
    path: /\.(?:java|kt)$/,
    text: /@Entity\b[\s\S]*\bclass\b/,
  },
  { name: 'Liquibase', path: /\.(?:xml|ya?ml|json)$/, text: /\bdatabaseChangeLog\b/ },
  {
    name: 'Entity Framework',
    path: /\.cs$/,
    text: /\bmigrationBuilder\.(?:CreateTable|AddColumn)\b|:\s*DbContext\b/,
  },
  {
    name: 'Drizzle',
    path: /\.[cm]?[jt]sx?$/,
    text: /\b(?:pg|mysql|sqlite|singlestore)Table\s*\(/,
  },
  // classes with `@Schema()` and `@Prop()`; `new Schema({...})` is read (`mongoose.ts`)
  { name: 'Mongoose (NestJS)', path: /\.[cm]?ts$/, text: /['"]@nestjs\/mongoose['"]/ },
  {
    name: 'Mongoose',
    path: /\.[cm]?[jt]s$/,
    text: /\bnew\s+(?:mongoose\.)?Schema\s*(?:<[^()]*>)?\s*\(\s*\{/,
  },
  {
    name: 'Sequelize',
    path: /\.[cm]?[jt]s$/,
    text: /\bsequelize\.define\s*\(|\bDataTypes\.(?:STRING|INTEGER|TEXT|DATE)\b/,
  },
  {
    name: 'Knex',
    path: /(?:^|\/)migrations?\/[^/]+\.[cm]?[jt]s$/,
    text: /\bschema\s*\.\s*(?:createTable|alterTable|table)\s*\(/,
  },
  { name: 'MikroORM', path: /\.[cm]?ts$/, text: /@mikro-orm\// },
  { name: 'GraphQL', path: /\.(?:graphql|gql)$/, text: /\b(?:type|input)\s+\w+[^{]*\{/ },
  { name: 'Protocol Buffers', path: /\.proto$/, text: /\bmessage\s+\w+\s*\{/ },
];

/** Scripts are opened only where schemas usually lie; a whole frontend is not read for this. */
const SCRIPT = /\.(?:[cm]?js|[jt]sx)$/;
const SCHEMA_PLACE =
  /(?:^|\/)(?:models?|entit(?:y|ies)|schemas?|migrations?|db|database)(?:\/|[^/]*$)/i;

/** Could the file hold a schema in an unsupported form? Decided by its path alone. */
export function mayBeUnsupported(path: string): boolean {
  if (SCRIPT.test(path) && !SCHEMA_PLACE.test(path)) return false;
  return FORMS.some((f) => f.path.test(path));
}

/** Name of the tool whose schema this is, or undefined for any other file. */
export function unsupportedForm(path: string, text: string): string | undefined {
  return FORMS.find((f) => f.path.test(path) && f.text.test(text))?.name;
}
