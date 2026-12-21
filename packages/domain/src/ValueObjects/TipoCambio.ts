import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface TipoCambioProps { value: number; }

export class TipoCambio extends ValueObject<TipoCambioProps> {
  private constructor(props: TipoCambioProps) { super(props); }
  get value(): number { return this.props.value; }
  
  public static create(value: number): Result<TipoCambio> {
    if (value <= 0) return Result.fail<TipoCambio>('El tipo de cambio debe ser mayor a 0');
    return Result.ok<TipoCambio>(new TipoCambio({ value }));
  }
}
