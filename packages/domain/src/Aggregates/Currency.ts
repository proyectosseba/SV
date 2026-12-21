import { AggregateRoot } from '../Core/AggregateRoot';
import { DomainId } from '../Primitives/DomainId';
import { Result, UUID as SharedUUID } from '@sv/shared';
import { AuditMetadata } from '../ValueObjects/AuditMetadata';
import { CurrencyCode } from '../ValueObjects/CurrencyCode';

export class CurrencyId extends DomainId {
  private constructor(value: string) { super({ value }); }
  public static create(value?: string): Result<CurrencyId> {
    if (value) return Result.ok<CurrencyId>(new CurrencyId(value));
    return Result.ok<CurrencyId>(new CurrencyId(SharedUUID.create().getValue()));
  }
}

interface CurrencyProps {
  code: CurrencyCode;
  name: string;
  symbol: string;
  decimalPlaces: number;
  isBaseCurrency: boolean;
  isActive: boolean;
}

export class Currency extends AggregateRoot<CurrencyId> {
  private _props: CurrencyProps;

  private constructor(id: CurrencyId, props: CurrencyProps, audit: AuditMetadata) {
    super(id);
    this._props = props;
    this._audit = audit;
  }

  get props(): CurrencyProps { return this._props; }

  public static create(id: CurrencyId, props: CurrencyProps, audit: AuditMetadata): Result<Currency> {
    return Result.ok<Currency>(new Currency(id, props, audit));
  }
}
