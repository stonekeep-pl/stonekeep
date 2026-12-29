const logger = require('pino')({ level: 'info' });
const OpenAI = require('openai');
const openai = new OpenAI();

async function notify(person) {
  const hello = 'Cześć ' + person.firstName + '!';
  const completion = await openai.chat.completions.create({ // EXPECT: identity -> ai
    model: 'gpt-4o-mini',
    messages: [{ role: 'system', content: 'Popraw tekst' }, { role: 'user', content: hello }],
  });
  logger.info({ tokens: completion.usage.total_tokens }, 'odpowiedź'); // EXPECT-NONE
  const channels = [person.email, person.phone].filter(Boolean);
  logger.info('kanały: %s', channels.join(',')); // EXPECT: contact -> log
  logger.info('kanały: %d', channels.length); // EXPECT-NONE
}

function describe({ firstName, ...rest }) {
  return `${firstName} / ${rest.phone}`;
}
module.exports = { notify, describe };
