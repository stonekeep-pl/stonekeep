import OpenAI from 'openai';

export class Screener {
  constructor(model = 'gpt-4o-mini') {
    this.model = model;
    this.client = new OpenAI();
  }

  async ask(prompt) {
    const r = await this.client.chat.completions.create({ // EXPECT: identity -> ai; location -> ai
      model: this.model,
      messages: [{ role: 'user', content: prompt }],
    });
    return r.choices[0].message.content;
  }

  async digest(stats) {
    const r = await this.client.responses.create({ // EXPECT-NONE
      model: this.model,
      input: `Rekrutacja: ${stats.total} kandydatow, srednia ocena ${stats.avg}`,
    });
    return r.output_text;
  }
}
