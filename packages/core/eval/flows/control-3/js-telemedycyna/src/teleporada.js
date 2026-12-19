import { fetch } from 'undici';
import { logger } from './logger.js';

const VIDEO_URL = process.env.VIDEO_URL;

export async function utworzPokoj(wizyta) {
  const odp = await fetch(VIDEO_URL + '/pokoj', { // EXPECT: identity -> http; contact -> http
    method: 'POST',
    body: JSON.stringify({ gospodarz: `${wizyta.firstName} ${wizyta.lastName}`, zaproszenie: wizyta.email, ref: wizyta.numer }),
  });
  const { link } = await odp.json();
  logger.info({ link, ref: wizyta.numer }); // EXPECT-NONE
  return link;
}
