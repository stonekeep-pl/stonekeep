'use strict';
const express = require('express');
const { Reader } = require('./lib/models');
const { notifyOverdue } = require('./lib/overdue');

const app = express();
app.use(express.json());

app.post('/readers', async (req, res) => {
  const body = req.body;
  const reader = await Reader.create({ // EXPECT: identity -> storage; contact -> storage; location -> storage
    firstName: body.firstName,
    lastName: body.lastName,
    email: body.email,
    city: body.city,
  });
  await Reader.update({ phone: body.phone }, { where: { id: reader.id } }); // EXPECT: contact -> storage
  console.log(body); // EXPECT-REVIEW: log
  console.log('reader added: ' + reader.id); // EXPECT-NONE
  res.status(201).json({ id: reader.id });
});

app.get('/readers/:id', async (req, res) => {
  console.log('lookup ' + req.params.id); // EXPECT-NONE
  const reader = await Reader.findByPk(req.params.id);
  res.json(reader ? { id: reader.id, city: reader.city } : {});
});

app.get('/search', (req, res) => {
  console.log('search by mail ' + req.query.email); // EXPECT: contact -> log
  res.json([]);
});

app.post('/jobs/overdue', async (req, res) => {
  await notifyOverdue();
  res.sendStatus(202);
});

module.exports = app;
