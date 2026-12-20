const { Analytics } = require('@segment/analytics-node');

module.exports = new Analytics({ writeKey: process.env.SEGMENT_WRITE_KEY || 'local' });
