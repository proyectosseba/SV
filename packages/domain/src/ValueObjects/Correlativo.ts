import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface CorrelativoProps { value: number; }

export class Correlativo extends ValueObject<CorrelativoProps> {
  private constructor(props: CorrelativoProps) { super(props); }
  get value(): number { return this.props.value; }
  
  public static create(value: number): Result<Correlativo> {
    if (value <= 0) return Result.fail<Correlativo>('El correlativo debe ser mayor a 0');
    return Result.ok<Correlativo>(new Correlativo({ value }));
  }
}
