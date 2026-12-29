export function redactAddress(value) {
  if (!value) return '';
  return `${value.substring(0, 3)}…`;
}
export const anonymise = (o) => ({ ...o, lastName: undefined, street: undefined });
