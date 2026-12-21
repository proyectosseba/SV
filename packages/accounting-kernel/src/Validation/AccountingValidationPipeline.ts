import { Result } from '@sv/shared';
import { IAccountingRule } from './Rules/IAccountingRule';
import { ValidationContext } from './ValidationContext';

export class AccountingValidationPipeline {
  private readonly _rules: IAccountingRule[];

  constructor(rules: IAccountingRule[]) {
    this._rules = rules;
  }

  public validate(context: ValidationContext): Result<void> {
    for (const rule of this._rules) {
      const result = rule.validate(context);
      if (result.isFailure) {
        return Result.fail<void>(result.error as string);
      }
    }
    return Result.ok<void>();
  }
}
