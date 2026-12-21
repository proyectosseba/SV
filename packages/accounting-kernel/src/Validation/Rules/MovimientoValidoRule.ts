import { Result } from '@sv/shared';
import { IAccountingRule } from './IAccountingRule';
import { ValidationContext } from '../ValidationContext';

export class MovimientoValidoRule implements IAccountingRule {
  public validate(context: ValidationContext): Result<void> {
    for (const mov of context.asiento.movimientos) {
      const d = mov.props.debe.amount.getAmount();
      const h = mov.props.haber.amount.getAmount();
      
      if (d < 0 || h < 0) return Result.fail<void>('El monto del movimiento no puede ser negativo');
      if (d === 0 && h === 0) return Result.fail<void>('El movimiento debe tener un valor en el Debe o en el Haber');
      if (d > 0 && h > 0) return Result.fail<void>('Un mismo movimiento no puede tener valor en el Debe y el Haber simultáneamente');
      if (!mov.props.glosa.value || mov.props.glosa.value.trim().length === 0) return Result.fail<void>('La glosa del movimiento es obligatoria');
    }
    return Result.ok<void>();
  }
}
