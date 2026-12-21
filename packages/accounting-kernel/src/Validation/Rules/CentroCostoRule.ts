import { Result } from '@sv/shared';
import { IAccountingRule } from './IAccountingRule';
import { ValidationContext } from '../ValidationContext';

export class CentroCostoRule implements IAccountingRule {
  public validate(context: ValidationContext): Result<void> {
    for (const mov of context.asiento.movimientos) {
      const cuenta = context.cuentas.get(mov.props.cuentaId.value);
      if (cuenta && cuenta.props.centroCostoObligatorio && !mov.props.centroCostoId) {
        return Result.fail<void>(`La cuenta ${cuenta.props.codigo.value} requiere Centro de Costo de forma obligatoria`);
      }
    }
    return Result.ok<void>();
  }
}
