export function maskEmail(email) {
  const [user, domain] = String(email).split('@');
  return `${user.slice(0, 1)}***@${domain}`;
}

export function bookingCode(roomType, nights) {
  return `${roomType.slice(0, 2).toUpperCase()}${nights}${Date.now().toString(36)}`;
}
