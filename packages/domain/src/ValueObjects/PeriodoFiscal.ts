import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface PeriodoFiscalProps { anio: number; mes: number; }

export class PeriodoFiscal extends ValueObject<PeriodoFiscalProps> {
  private constructor(props: PeriodoFiscalProps) { super(props); }
  get anio(): number { return this.props.anio; }
  get mes(): number { return this.props.mes; }
  
  public static create(anio: number, mes: number): Result<PeriodoFiscal> {
    if (anio < 1900 || anio > 2100) return Result.fail<PeriodoFiscal>('Año inválido');
    if (mes < 1 || mes > 12) return Result.fail<PeriodoFiscal>('Mes inválido');
    return Result.ok<PeriodoFiscal>(new PeriodoFiscal({ anio, mes }));
  }
}
