import { Result } from '@sv/shared';
import { IAccountingRule } from './IAccountingRule';
import { ValidationContext } from '../ValidationContext';

export class CuentaExisteRule implements IAccountingRule {
  public validate(context: ValidationContext): Result<void> {
    for (const mov of context.asiento.movimientos) {
      if (!context.cuentas.has(mov.props.cuentaId.value)) {
        return Result.fail<void>(`La cuenta contable ${mov.props.cuentaId.value} no existe en el plan de cuentas`);
      }
    }
    return Result.ok<void>();
  }
}
