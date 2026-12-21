import { Result } from '@sv/shared';
import { IAccountingRule } from './IAccountingRule';
import { ValidationContext } from '../ValidationContext';
import { PeriodoEstado } from '@sv/domain';

export class PeriodoAbiertoRule implements IAccountingRule {
  public validate(context: ValidationContext): Result<void> {
    if (context.periodo.props.estado !== PeriodoEstado.OPEN && context.periodo.props.estado !== PeriodoEstado.REOPENED) {
      return Result.fail<void>('El periodo contable no se encuentra abierto');
    }
    return Result.ok<void>();
  }
}
