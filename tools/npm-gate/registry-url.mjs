/**
 * Where the registry keeps one package: a scoped name has its slash written as `%2f`
 * (`@stonekeep/core` -> `@stonekeep%2fcore`). Every slash, not only the first.
 */
export function packageUrl(registry, name) {
  return `${registry}/${name.replaceAll('/', '%2f')}`;
}
