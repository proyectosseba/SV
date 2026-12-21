import { ValueObject } from '../Core/ValueObject';
import { Result, UUID as SharedUUID } from '@sv/shared';

export interface DomainIdProps { value: string; }

export abstract class DomainId extends ValueObject<DomainIdProps> {
  protected constructor(props: DomainIdProps) { super(props); }
  get value(): string { return this.props.value; }
}
