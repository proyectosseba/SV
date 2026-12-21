import { Result } from '../patterns/Result';

export type Currency = 'CLP' | 'USD' | 'EUR';

export class Money {
  private readonly amountInCents: number;
  private readonly currency: Currency;

  private constructor(amountInCents: number, currency: Currency) {
    this.amountInCents = amountInCents;
    this.currency = currency;
  }

  public static create(amountInCents: number, currency: Currency = 'CLP'): Result<Money> {
    if (!Number.isInteger(amountInCents)) {
      return Result.fail<Money>("Amount must be an integer representing cents/micros.");
    }
    return Result.ok<Money>(new Money(amountInCents, currency));
  }

  public getAmount(): number {
    return this.amountInCents;
  }

  public getCurrency(): Currency {
    return this.currency;
  }

  public add(other: Money): Result<Money> {
    if (this.currency !== other.currency) {
      return Result.fail<Money>("Cannot add different currencies.");
    }
    return Result.ok<Money>(new Money(this.amountInCents + other.amountInCents, this.currency));
  }

  public subtract(other: Money): Result<Money> {
    if (this.currency !== other.currency) {
      return Result.fail<Money>("Cannot subtract different currencies.");
    }
    return Result.ok<Money>(new Money(this.amountInCents - other.amountInCents, this.currency));
  }
}
