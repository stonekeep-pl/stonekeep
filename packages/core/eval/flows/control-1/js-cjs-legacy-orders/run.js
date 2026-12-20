'use strict';
const express = require('express');
const { przetworz, wyslij } = require('./orders');
const logger = require('./lib/logger');

const app = express();
app.use(express.json());

app.post('/zamowienia', (req, res) => {
  const zamowienie = req.body;
  przetworz(zamowienie);
  wyslij(zamowienie).then((tel) => logger.info('wyslano na ' + tel)); // EXPECT: contact -> log
  res.sendStatus(202);
});

app.listen(8080, () => {
  logger.info('serwer gotowy na porcie 8080'); // EXPECT-NONE
});
