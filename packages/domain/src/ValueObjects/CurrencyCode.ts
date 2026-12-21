import { ValueObject } from '../Core/ValueObject';
import { Result } from '@sv/shared';
import { TipoMoneda } from '../Enums/TipoMoneda';

interface CurrencyCodeProps { value: TipoMoneda; }

export class CurrencyCode extends ValueObject<CurrencyCodeProps> {
  private constructor(props: CurrencyCodeProps) { super(props); }
  get value(): TipoMoneda { return this.props.value; }
  
  public static create(value: TipoMoneda): Result<CurrencyCode> {
    return Result.ok<CurrencyCode>(new CurrencyCode({ value }));
  }
}
