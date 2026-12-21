import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface SecuenciaProps { value: number; }

export class Secuencia extends ValueObject<SecuenciaProps> {
  private constructor(props: SecuenciaProps) { super(props); }
  get value(): number { return this.props.value; }
  
  public static create(value: number): Result<Secuencia> {
    if (value < 0) return Result.fail<Secuencia>('La secuencia no puede ser negativa');
    return Result.ok<Secuencia>(new Secuencia({ value }));
  }
}
