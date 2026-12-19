export class Labels {
  #url;
  constructor(url) {
    this.#url = url;
    this.sent = 0;
  }

  async print(data) {
    this.sent += 1;
    console.debug('etykiet:', this.sent); // EXPECT-NONE
    const response = await fetch(this.#url, { method: 'POST', body: JSON.stringify({ ...data, format: 'A6' }) }); // EXPECT: identity -> http; location -> http
    const result = await response.json();
    return { id: result.id };
  }
}
