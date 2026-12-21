import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface CodigoCuentaProps { value: string; }

export class CodigoCuenta extends ValueObject<CodigoCuentaProps> {
  private constructor(props: CodigoCuentaProps) { super(props); }
  get value(): string { return this.props.value; }
  
  public static create(value: string): Result<CodigoCuenta> {
    const cleanVal = value.trim();
    if (!cleanVal) return Result.fail<CodigoCuenta>('El código de cuenta no puede estar vacío');
    const isValid = /^[0-9A-Z\.\-]+$/.test(cleanVal);
    if (!isValid) return Result.fail<CodigoCuenta>('El código de cuenta contiene caracteres inválidos');
    return Result.ok<CodigoCuenta>(new CodigoCuenta({ value: cleanVal }));
  }
}
