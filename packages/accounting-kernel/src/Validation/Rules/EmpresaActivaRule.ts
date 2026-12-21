import { Result } from '@sv/shared';
import { IAccountingRule } from './IAccountingRule';
import { ValidationContext } from '../ValidationContext';
import { EstadoEmpresa } from '@sv/domain';

export class EmpresaActivaRule implements IAccountingRule {
  public validate(context: ValidationContext): Result<void> {
    if (context.empresa.estado !== EstadoEmpresa.ACTIVA) {
      return Result.fail<void>('La empresa se encuentra suspendida o inactiva');
    }
    return Result.ok<void>();
  }
}
