import os

root = r'c:\Users\sebas\OneDrive\Desktop\Mis proyectos\SV\packages\accounting-kernel\tests\unit'
os.makedirs(root, exist_ok=True)

def write_file(rel_path, content):
    full_path = os.path.join(root, rel_path)
    os.makedirs(os.path.dirname(full_path), exist_ok=True)
    with open(full_path, 'w', encoding='utf-8') as f:
        f.write(content.strip() + '\n')

write_file('DebeIgualHaberRule.spec.ts', r"""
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
""")

write_file('ValidationPipeline.spec.ts', r"""
import { AccountingValidationPipeline } from '../../src/Validation/AccountingValidationPipeline';
import { IAccountingRule } from '../../src/Validation/Rules/IAccountingRule';
import { ValidationContext } from '../../src/Validation/ValidationContext';
import { Result } from '@sv/shared';

describe('AccountingValidationPipeline', () => {
  it('should pass if all rules pass', () => {
    const rule1: IAccountingRule = { validate: () => Result.ok<void>() };
    const rule2: IAccountingRule = { validate: () => Result.ok<void>() };
    const pipeline = new AccountingValidationPipeline([rule1, rule2]);

    const result = pipeline.validate({} as ValidationContext);
    expect(result.isSuccess).toBe(true);
  });

  it('should fail immediately if one rule fails', () => {
    let rule2Called = false;
    const rule1: IAccountingRule = { validate: () => Result.fail<void>('Rule 1 failed') };
    const rule2: IAccountingRule = { validate: () => { rule2Called = true; return Result.ok<void>(); } };
    const pipeline = new AccountingValidationPipeline([rule1, rule2]);

    const result = pipeline.validate({} as ValidationContext);
    expect(result.isFailure).toBe(true);
    expect(result.error).toBe('Rule 1 failed');
    expect(rule2Called).toBe(false); // Short circuit
  });
});
""")

print("Tests created successfully.")
