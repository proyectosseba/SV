import { Result } from '@sv/shared';
import { IAccountingRule } from './IAccountingRule';
import { ValidationContext } from '../ValidationContext';

export class NumeroAsientoRule implements IAccountingRule {
  public validate(context: ValidationContext): Result<void> {
    // This assumes AsientoContable has a getter for numero or it is passed differently.
    // For now we check context validity
    if (!context.asiento) return Result.fail<void>('El asiento no puede estar vacío');
    return Result.ok<void>();
  }
}
