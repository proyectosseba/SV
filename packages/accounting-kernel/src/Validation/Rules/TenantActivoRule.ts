import { Result } from '@sv/shared';
import { IAccountingRule } from './IAccountingRule';
import { ValidationContext } from '../ValidationContext';

export class TenantActivoRule implements IAccountingRule {
  public validate(context: ValidationContext): Result<void> {
    if (!context.tenant.activo) {
      return Result.fail<void>('El tenant no permite operar, se encuentra inactivo');
    }
    return Result.ok<void>();
  }
}
