import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface EjercicioContableProps { anio: number; }

export class EjercicioContable extends ValueObject<EjercicioContableProps> {
  private constructor(props: EjercicioContableProps) { super(props); }
  get anio(): number { return this.props.anio; }
  
  public static create(anio: number): Result<EjercicioContable> {
    if (anio < 1900 || anio > 2100) return Result.fail<EjercicioContable>('Año de ejercicio inválido');
    return Result.ok<EjercicioContable>(new EjercicioContable({ anio }));
  }
}
