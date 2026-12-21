import { ValueObject } from '../Core/ValueObject';
import { Result, UUID as SharedUUID } from '@sv/shared';

interface CorrelationIdProps { value: string; }

export class CorrelationId extends ValueObject<CorrelationIdProps> {
  private constructor(props: CorrelationIdProps) { super(props); }
  get value(): string { return this.props.value; }
  public static create(value?: string): Result<CorrelationId> {
    const id = value || SharedUUID.create().getValue();
    return Result.ok<CorrelationId>(new CorrelationId({ value: id }));
  }
}
