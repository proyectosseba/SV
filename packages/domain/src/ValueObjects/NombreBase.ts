import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

export interface NombreProps { value: string; }

export abstract class NombreBase extends ValueObject<NombreProps> {
  protected constructor(props: NombreProps) { super(props); }
  get value(): string { return this.props.value; }
  
  protected static validate(value: string, maxLength: number): Result<string> {
    if (!value || value.trim().length === 0) return Result.fail<string>('El nombre no puede estar vacio');
    if (value.length > maxLength) return Result.fail<string>(`El nombre excede los ${maxLength} caracteres permitidos`);
    return Result.ok<string>(value.trim());
  }
}
