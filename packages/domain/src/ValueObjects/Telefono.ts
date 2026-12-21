import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface TelefonoProps { value: string; }

export class Telefono extends ValueObject<TelefonoProps> {
  private constructor(props: TelefonoProps) { super(props); }
  get value(): string { return this.props.value; }
  
  public static create(value: string): Result<Telefono> {
    if (!value || value.trim().length === 0) return Result.fail<Telefono>('Telefono no puede estar vacio');
    return Result.ok<Telefono>(new Telefono({ value: value.trim() }));
  }
}
