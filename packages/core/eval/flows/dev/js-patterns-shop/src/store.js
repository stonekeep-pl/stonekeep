let last;
export function remember(order) {
  last = { ref: order.ref, contact: { mail: order.email } };
}
export const lastRef = () => last?.ref;
export const lastContact = () => last?.contact.mail;
