const test = require('node:test');
const assert = require('node:assert/strict');
const { getDiasAntiguedad, periodoActual, fechaVencimientoDelMes } = require('./rollupLogic');

const referenceDate = new Date('2026-12-21T18:00:00Z');

test('calculates alert age from the supplied date and keeps future dates negative', () => {
    assert.equal(getDiasAntiguedad('2026-12-16T10:00:00Z', referenceDate), 5);
    assert.equal(getDiasAntiguedad('2026-12-25T10:00:00Z', referenceDate), -4);
    assert.equal(getDiasAntiguedad('not-a-date', referenceDate), null);
});

test('uses the supplied month when generating periods and due dates', () => {
    assert.equal(periodoActual(referenceDate), '2026-12');
    assert.equal(fechaVencimientoDelMes(referenceDate, 12), '2026-12-12T23:59:59.000Z');
});
