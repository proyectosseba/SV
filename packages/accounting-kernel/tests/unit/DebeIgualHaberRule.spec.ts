import { DebeIgualHaberRule } from '../../src/Validation/Rules/DebeIgualHaberRule';
import { ValidationContext } from '../../src/Validation/ValidationContext';

describe('DebeIgualHaberRule', () => {
  it('should return Ok when Debe equals Haber', () => {
    const rule = new DebeIgualHaberRule();
    
    const mockContext = {
      asiento: {
        movimientos: [
          { props: { debe: { amount: { getAmount: () => 100 } }, haber: { amount: { getAmount: () => 0 } } } },
          { props: { debe: { amount: { getAmount: () => 0 } }, haber: { amount: { getAmount: () => 100 } } } }
        ]
      }
    } as unknown as ValidationContext;

    const result = rule.validate(mockContext);
    expect(result.isSuccess).toBe(true);
  });

  it('should return Fail when Debe !== Haber', () => {
    const rule = new DebeIgualHaberRule();
    
    const mockContext = {
      asiento: {
        movimientos: [
          { props: { debe: { amount: { getAmount: () => 100 } }, haber: { amount: { getAmount: () => 0 } } } },
          { props: { debe: { amount: { getAmount: () => 0 } }, haber: { amount: { getAmount: () => 50 } } } }
        ]
      }
    } as unknown as ValidationContext;

    const result = rule.validate(mockContext);
    expect(result.isFailure).toBe(true);
    expect(result.error).toContain('descuadrado');
  });
});
