const express = require('express');
const members = require('./routes/members');
const { onError } = require('./lib/errors');
const app = express();
app.use(express.json());
app.use('/members', members);
app.use(onError);
app.listen(3000, () => console.log('działa na porcie 3000')); // EXPECT-NONE
