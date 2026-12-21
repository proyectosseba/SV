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
