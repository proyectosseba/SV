import { Result } from '@sv/shared';
import { IAccountingRule } from './IAccountingRule';
import { ValidationContext } from '../ValidationContext';

export class CuentaImputableRule implements IAccountingRule {
  public validate(context: ValidationContext): Result<void> {
    for (const mov of context.asiento.movimientos) {
      const cuenta = context.cuentas.get(mov.props.cuentaId.value);
      if (cuenta && !cuenta.props.esImputable) {
        return Result.fail<void>(`La cuenta ${cuenta.props.codigo.value} es padre o no es imputable`);
      }
    }
    return Result.ok<void>();
  }
}
