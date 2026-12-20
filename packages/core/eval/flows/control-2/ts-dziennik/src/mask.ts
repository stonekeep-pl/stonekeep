export function maskPhone(phone: string): string {
  return phone.slice(0, 3) + '***' + phone.slice(-2);
}

export function maskEmail(email: string): string {
  return email.replace(/^[^@]+/, '***');
}
