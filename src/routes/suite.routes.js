const controller = require('../controllers/suite.controller');

const router = require('./crud.routes')(controller);
// Prices for particular nights (Calendar → Prices); crud.routes already requires sign-in
router.put('/:id/date-prices', controller.setDatePrices);

module.exports = router;
