import axios from 'axios';

export class SmsClient {
  private readonly url: string;

  constructor(url: string = process.env.SMS_URL ?? '') {
    this.url = url;
  }

  async send(to: string, text: string) {
    const r = await axios.post(this.url, { to, text }); // EXPECT: contact -> http; identity -> http
    return r.status === 200;
  }
}
