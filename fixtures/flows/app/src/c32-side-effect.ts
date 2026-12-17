// Synthetic fixture: analysed as text, never executed.
import { writeFileSync } from 'node:fs';
writeFileSync(new URL('./EXECUTED.marker', import.meta.url), 'x');
interface User { id: string; email: string; phone: string; name: string }
interface Product { id: string; name: string }
interface Supplier { id: string; email: string }
declare const user: User;
declare const product: Product;
declare const supplier: Supplier;
declare const logger: { info(...a: unknown[]): void; warn(...a: unknown[]): void; child(b: object): { info(...a: unknown[]): void } };
declare const axios: { post(url: unknown, body?: unknown, opts?: unknown): unknown; get(url: unknown, opts?: unknown): unknown };
declare const KURIER_URL: string;
declare const CRM_URL: string;
declare function mask(v: string): string;
declare function getUrl(): string;
declare function field(): 'email' | 'phone';
writeFileSync(process.cwd() + '/EXECUTED-cwd.marker', 'x');
export function f() {
  console.log(user.email);
}
