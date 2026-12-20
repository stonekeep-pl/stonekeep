import { useState } from 'react';
import posthog from 'posthog-js';
import mixpanel from 'mixpanel-browser';

export function Checkout({ cart }) {
  const [email, setEmail] = useState('');
  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.target);
    const phone = form.get('phone');
    posthog.capture('checkout', { items: cart.length }); // EXPECT-NONE
    await fetch('/api/order', { method: 'POST', body: JSON.stringify({ items: cart.length }) }); // EXPECT-NONE
  }
  return <form onSubmit={submit}><input name="phone" value={email} onChange={(e) => setEmail(e.target.value)} /></form>;
}
