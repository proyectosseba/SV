import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface NumeroAsientoProps { value: string; }

export class NumeroAsiento extends ValueObject<NumeroAsientoProps> {
  private constructor(props: NumeroAsientoProps) { super(props); }
  get value(): string { return this.props.value; }
  
  public static create(value: string): Result<NumeroAsiento> {
    if (!value || value.trim().length === 0) return Result.fail<NumeroAsiento>('El número de asiento es obligatorio');
    return Result.ok<NumeroAsiento>(new NumeroAsiento({ value: value.trim() }));
  }
}
