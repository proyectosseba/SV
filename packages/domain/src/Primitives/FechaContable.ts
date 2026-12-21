import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface FechaContableProps { value: Date; }

export class FechaContable extends ValueObject<FechaContableProps> {
  private constructor(props: FechaContableProps) { super(props); }
  get value(): Date { return this.props.value; }
  public static create(value: Date): Result<FechaContable> {
    if (isNaN(value.getTime())) return Result.fail<FechaContable>('Invalid date');
    return Result.ok<FechaContable>(new FechaContable({ value }));
  }
}
