interface User { email: string }
declare const user: User;
export function f() {
  console.log(user.email);
}
