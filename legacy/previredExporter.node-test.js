const test = require('node:test');
const assert = require('node:assert/strict');
const previred = require('./previredExporter.js');

test('Exportador Previred genera exactamente 105 campos delimitados por punto y coma con códigos AFP y Salud válidos', () => {
    const { content, rowCount, fieldCount } = previred.buildPreviredFile([
        {
            periodo: '2027-01',
            trabajador: {
                RUT_TRABAJADOR: '18.642.310-0',
                NOMBRES: 'Matías Ignacio',
                APELLIDO_PATERNO: 'Fuentes',
                APELLIDO_MATERNO: 'Paredes',
                SEXO: 'M',
                AFP: 'Modelo',
                SALUD: 'FONASA',
                TIPO_CONTRATO: 'INDEFINIDO',
                CARGAS_FAMILIARES: 0
            },
            liquidacion: {
                rut_trabajador: '18.642.310-0',
                dias_trabajados: 30,
                total_imponible: 812500,
                desc_afp: 85963,
                desc_salud: 56875,
                desc_cesantia: 4875,
                asignacion_familiar: 0,
                parametrosUsados: JSON.stringify({ nombreAfpAplicada: 'Modelo', tipoTrabajador: 'ACTIVO' })
            }
        }
    ], { periodo: '2027-01' });

    assert.equal(rowCount, 1);
    assert.equal(fieldCount, 105);
    const cols = content.trimEnd().split(';');
    assert.equal(cols.length, 105);

    assert.equal(cols[0], '18642310');
    assert.equal(cols[1], '0');
    assert.equal(cols[2], 'FUENTES');
    assert.equal(cols[3], 'PAREDES');
    assert.equal(cols[4], 'MATIAS IGNACIO');
    assert.equal(cols[5], 'M');
    assert.equal(cols[8], '012027');
    assert.equal(cols[9], '012027');
    assert.equal(cols[10], 'AFP');
    assert.equal(cols[12], '30');
    assert.equal(cols[26], '34'); // Modelo = 34
    assert.equal(cols[27], '812500');
    assert.equal(cols[28], '85963');
    assert.equal(cols[51], '07'); // FONASA = 07
    assert.equal(cols[56], '56875');
    assert.equal(cols[88], '812500');
    assert.equal(cols[89], '4875');
    assert.equal(cols[90], '19500'); // 2.4% empleador indefinido
});

test('Exportador Previred separa cotización legal y adicional en Isapre y respeta pensionados que no cotizan AFP', () => {
    const row = previred.buildPreviredRow({
        periodo: '2027-02',
        trabajador: {
            RUT_TRABAJADOR: '12.345.678-K',
            NOMBRES: 'Ana María',
            APELLIDO_PATERNO: 'López',
            APELLIDO_MATERNO: 'Díaz',
            SEXO: 'F',
            AFP: 'Habitat',
            SALUD: 'Colmena',
            TIPO_TRABAJADOR: 'PENSIONADO_NO_COTIZA'
        },
        liquidacion: {
            rut_trabajador: '12.345.678-K',
            dias_trabajados: 30,
            total_imponible: 1000000,
            desc_afp: 0,
            desc_salud: 95000,
            salud_legal_rebajable: 70000,
            adicional_isapre: 25000,
            desc_cesantia: 0
        }
    });

    assert.equal(row.length, 105);
    assert.equal(row[0], '12345678');
    assert.equal(row[1], 'K');
    assert.equal(row[5], 'F');
    assert.equal(row[10], 'SIP');
    assert.equal(row[11], '2'); // Pensionado no cotiza
    assert.equal(row[26], '00');
    assert.equal(row[51], '04'); // Colmena = 04
    assert.equal(row[56], '70000');
    assert.equal(row[57], '25000');
    assert.equal(row[90], '0'); // Pensionado no cotiza AFC
});
