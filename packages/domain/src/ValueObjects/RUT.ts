import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';

interface RUTProps { value: string; }

export class RUT extends ValueObject<RUTProps> {
  private constructor(props: RUTProps) { super(props); }
  get value(): string { return this.props.value; }
  
  public static create(rut: string): Result<RUT> {
    const cleanRut = rut.replace(/[^0-9kK]/g, '').toUpperCase();
    if (cleanRut.length < 8 || cleanRut.length > 9) return Result.fail<RUT>('RUT invalido: Longitud incorrecta');
    
    const body = cleanRut.slice(0, -1);
    const dv = cleanRut.slice(-1);
    
    let sum = 0;
    let multiplier = 2;
    for (let i = body.length - 1; i >= 0; i--) {
      sum += parseInt(body[i], 10) * multiplier;
      multiplier = multiplier < 7 ? multiplier + 1 : 2;
    }
    
    const expectedDv = 11 - (sum % 11);
    const calculatedDv = expectedDv === 11 ? '0' : expectedDv === 10 ? 'K' : expectedDv.toString();
    
    if (dv !== calculatedDv) return Result.fail<RUT>('RUT invalido: Digito verificador incorrecto');
    
    return Result.ok<RUT>(new RUT({ value: cleanRut }));
  }
}
