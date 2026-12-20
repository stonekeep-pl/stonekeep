const logger = require('pino')();
exports.onError = function onError(err, req, res, next) {
  logger.error({ path: req.path, message: 'błąd' }); // EXPECT-NONE
  logger.error({ body: req.body }); // EXPECT-REVIEW: log
  res.status(500).end();
};
