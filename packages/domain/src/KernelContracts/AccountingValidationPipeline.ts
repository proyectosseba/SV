import { IAccountingRule } from './IAccountingRule';
import { AsientoContable } from '../Aggregates/AsientoContable';
import { AccountingContext } from './AccountingContext';
import { Result } from '@sv/shared';

export class AccountingValidationPipeline {
  private rules: IAccountingRule[] = [];

  public addRule(rule: IAccountingRule): void {
    this.rules.push(rule);
  }

  public async execute(asiento: AsientoContable, context: AccountingContext): Promise<Result<void>> {
    for (const rule of this.rules) {
      const result = await rule.validate(asiento, context);
      if (result.isFailure) {
        return Result.fail<void>(result.error as string);
      }
    }
    return Result.ok<void>();
  }
}
